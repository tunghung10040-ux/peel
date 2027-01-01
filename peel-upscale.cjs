// Chạy sau peel-v1.cjs: node peel-upscale.cjs
const fs = require("fs");
const out = {};
const read = (f) => (out[f] ??= fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n"));
function sub(f, a, b) {
  if (!read(f).includes(a)) throw new Error(`Không tìm thấy trong ${f}: ${a}`);
  out[f] = out[f].replace(a, () => b);
}
const rs = "src-tauri/src/commands.rs", net = "src-tauri/src/peel_online.rs", html = "src/index.html";
if (read(rs).includes("upscale_run")) { console.log("Đã vá rồi."); process.exit(0); }

// Cập nhật xong thì tự mở lại app
sub(net, "static READY:", "static RESTART: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);\nstatic READY:");
sub(net, "Ok(()) if quit => app.exit(0),", "Ok(()) if quit => {\n                RESTART.store(true, std::sync::atomic::Ordering::SeqCst);\n                app.exit(0);\n            }");
sub(net, 'let _ = std::process::Command::new(installer).arg("/S").spawn();', `let mut setup = std::process::Command::new(installer);
            setup.arg("/S");
            if RESTART.load(std::sync::atomic::Ordering::SeqCst) {
                setup.arg("/R");
            }
            let _ = setup.spawn();`);

out[rs] = read(rs) + `
// Peel: tab Upscale. Kết quả giữ trong RAM tới khi người dùng bấm Download
static SIZED: Mutex<Option<RgbaImage>> = Mutex::new(None);

#[derive(serde::Serialize)]
pub struct SizedImage {
    width: u32,
    height: u32,
    preview: String,
}

fn sized_info(image: &RgbaImage) -> Result<SizedImage, String> {
    let (width, height) = image.dimensions();
    let full = DynamicImage::ImageRgba8(image.clone());
    let small = if width.max(height) > 1920 { full.resize(1920, 1920, FilterType::Triangle) } else { full };
    Ok(SizedImage { width, height, preview: to_data_url(&small)? })
}

#[tauri::command]
pub async fn upscale_open(app: AppHandle, path: String) -> Result<SizedImage, String> {
    *SIZED.lock().map_err(|e| e.to_string())? = None;
    sized_info(&open_image(&app, &path)?.to_rgba8())
}

/// target = số pixel của cạnh dài
#[tauri::command]
pub async fn upscale_run(app: AppHandle, path: String, target: u32) -> Result<SizedImage, String> {
    let image = open_image(&app, &path)?.to_rgba8();
    let handle = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || -> Result<RgbaImage, String> {
        let long = image.width().max(image.height());
        let mut work = image;
        if target > long {
            let wanted = if target > long * 2 { 4 } else { 2 };
            // Ảnh quá lớn cho AI thì thử mức thấp hơn, cuối cùng mới phóng thường
            let scale = [wanted, 2].into_iter().find(|s| upscale::validate(work.width(), work.height(), *s).is_ok());
            if let Some(scale) = scale {
                let state = handle.state::<UpscaleState>();
                work = upscale::upscale(state.inner(), &work, scale, |done, total| {
                    let _ = handle.emit("upscale-progress", UpscaleProgress { done, total });
                })?;
            }
        }
        Ok(DynamicImage::ImageRgba8(work).resize(target, target, FilterType::Lanczos3).to_rgba8())
    })
    .await
    .map_err(|e| format!("background task failed: {e}"))??;
    let info = sized_info(&result)?;
    *SIZED.lock().map_err(|e| e.to_string())? = Some(result);
    Ok(info)
}

#[tauri::command]
pub async fn upscale_save(path: String) -> Result<(), String> {
    let guard = SIZED.lock().map_err(|e| e.to_string())?;
    guard.as_ref().ok_or("nothing to save")?.save(path).map_err(|e| e.to_string())
}
`;
sub("src-tauri/src/lib.rs", "commands::set_crop,", "commands::set_crop,\n            commands::upscale_open,\n            commands::upscale_run,\n            commands::upscale_save,");

sub(html, 'data-i18n="batch.tab">Batch</button>', 'data-i18n="batch.tab">Batch</button>\n        <button class="tab" id="tab-upscale" role="tab" type="button">Upscale</button>');
sub(html, '<section id="panel-batch"', `<section id="panel-upscale" class="panel" role="tabpanel" hidden>
          <div class="up-row">
            <button id="up-pick" class="btn btn-secondary" type="button">Choose an image…</button>
            <span id="up-info"></span>
          </div>
          <div class="up-row" id="up-controls" hidden>
            <label>Resize to <select id="up-target">
              <option value="1280">HD (1280 px)</option><option value="1920" selected>Full HD (1920 px)</option>
              <option value="2560">2K (2560 px)</option><option value="3840">4K (3840 px)</option><option value="7680">8K (7680 px)</option>
            </select></label>
            <button id="up-run" class="btn btn-primary" type="button">Start</button>
            <button id="up-save" class="btn btn-primary" type="button" hidden>Download</button>
          </div>
          <div id="up-view" hidden>
            <div class="up-stack"><img id="up-before" alt="Before" /><img id="up-after" alt="After" /></div>
            <label id="up-compare">Before <input type="range" id="up-slider" min="0" max="100" value="50" /> After</label>
          </div>
        </section>
        <section id="panel-batch"`);
sub(html, 'src="main.js"></script>', 'src="main.js"></script>\n        <script type="module" src="peel-upscale.js"></script>');

out["src/peel-upscale.js"] = `const { invoke } = window.__TAURI__.core;
const { open, save } = window.__TAURI__.dialog;
const $ = (id) => document.getElementById(id);
const panel = $("panel-upscale"), tab = $("tab-upscale");
let path = null, busy = false, long = 0;

function show(on) {
  panel.hidden = !on;
  tab.classList.toggle("active", on);
  if (!on) return;
  $("panel-single").hidden = $("panel-batch").hidden = true;
  $("tab-single").classList.remove("active");
  $("tab-batch").classList.remove("active");
}
tab.addEventListener("click", () => show(true));
for (const id of ["tab-single", "tab-batch"]) $(id).addEventListener("click", () => show(false));

const label = (n) => [[7680, "8K"], [3840, "4K"], [2560, "2K"], [1920, "Full HD"], [1280, "HD"]].find(([min]) => n >= min)?.[1] ?? "below HD";
const describe = (r) => r.width + " × " + r.height + " (" + label(Math.max(r.width, r.height)) + ")";
const slide = () => ($("up-after").style.clipPath = "inset(0 0 0 " + $("up-slider").value + "%)");
$("up-slider").addEventListener("input", slide);

function clearResult() {
  $("up-save").hidden = $("up-compare").hidden = $("up-after").hidden = true;
}
$("up-target").addEventListener("change", clearResult);
$("up-pick").addEventListener("click", async () => {
  if (busy) return;
  const picked = await open({ filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "bmp"] }] });
  if (!picked) return;
  try {
    const r = await invoke("upscale_open", { path: picked });
    path = picked;
    long = Math.max(r.width, r.height);
    $("up-info").textContent = "Current: " + describe(r);
    $("up-before").src = r.preview;
    clearResult();
    $("up-controls").hidden = $("up-view").hidden = false;
  } catch (err) {
    alert(err);
  }
});
window.__TAURI__.event.listen("upscale-progress", (e) => {
  if (busy) $("up-run").textContent = Math.round((e.payload.done / e.payload.total) * 100) + "%";
});
$("up-run").addEventListener("click", async () => {
  const target = Number($("up-target").value);
  if (target === long) return alert("The image is already this size.");
  busy = true;
  $("up-run").disabled = $("up-target").disabled = true;
  $("up-run").textContent = "Working…";
  try {
    const r = await invoke("upscale_run", { path, target });
    $("up-after").src = r.preview;
    $("up-info").textContent = "Result: " + describe(r);
    $("up-save").hidden = $("up-compare").hidden = $("up-after").hidden = false;
    slide();
  } catch (err) {
    alert(err);
  }
  busy = false;
  $("up-run").disabled = $("up-target").disabled = false;
  $("up-run").textContent = "Start";
});
$("up-save").addEventListener("click", async () => {
  const name = path.split(/[\\\\/]/).pop().replace(/\\.[^.]+$/, "") + "-" + $("up-target").value + ".png";
  const target = await save({ defaultPath: name, filters: [{ name: "PNG", extensions: ["png"] }, { name: "WebP", extensions: ["webp"] }] });
  if (target) await invoke("upscale_save", { path: target }).catch(alert);
});
`;
out["src/peel.css"] = read("src/peel.css") + `
/* Tab Upscale */
.upscale-bar { display:none !important; }
.up-row { display:flex; flex-wrap:wrap; align-items:center; gap:12px; margin-bottom:12px; }
.up-row[hidden], #up-view[hidden], #up-compare[hidden], #up-after[hidden] { display:none; }
.up-stack { display:grid; justify-content:center; }
.up-stack img { grid-area:1/1; width:auto; height:auto; max-width:100%; max-height:60vh; }
#up-after { width:100%; height:100%; max-height:none; object-fit:contain; background:var(--bg); }
#up-compare { display:flex; justify-content:center; gap:10px; margin-top:8px; }
#up-slider { width:50%; }
`;
for (const [f, s] of Object.entries(out)) fs.writeFileSync(f, s);
console.log("Xong:", Object.keys(out).join(", "));
