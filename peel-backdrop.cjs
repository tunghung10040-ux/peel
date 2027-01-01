// Chạy ở thư mục gốc dự án (sau peel-manual-save.cjs): node peel-backdrop.cjs
const fs = require("fs");
const out = {};
const read = (f) => (out[f] ??= fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n"));
function sub(f, a, b) {
  if (!read(f).includes(a)) throw new Error(`Không tìm thấy trong ${f}: ${a}`);
  out[f] = out[f].replace(a, () => b);
}
const rs = "src-tauri/src/commands.rs";
if (read(rs).includes("set_backdrop")) { console.log("Đã vá rồi."); process.exit(0); }
const call = "render_edit(&image, &fill, shadow.as_ref(), frame.as_ref())";
sub(rs, "render_edit(&preview_src, &fill, shadow.as_ref(), frame.as_ref());", "with_backdrop(render_edit(&preview_src, &fill, shadow.as_ref(), frame.as_ref()));");
sub(rs, `let composited = ${call};`, `let composited = with_backdrop(${call});`);
sub(rs, `clipboard::write_image(&${call})`, `clipboard::write_image(&with_backdrop(${call}))`);
sub(rs, "// Peel: chỉ lưu khi người dùng bấm Save\n", "// Peel: chỉ lưu khi người dùng bấm Save\n    *BACKDROP.lock().map_err(|e| e.to_string())? = None;\n");
out[rs] += `
// Peel: ảnh nền tải lên hoặc ảnh gốc làm mờ
static BACKDROP: Mutex<Option<(RgbaImage, f32)>> = Mutex::new(None);

/// path = ảnh nền tải lên; không có path mà blur > 0 thì dùng ảnh gốc.
#[tauri::command]
pub async fn set_backdrop(app: AppHandle, path: Option<String>, blur: f32) -> Result<(), String> {
    let source = match path {
        Some(p) => Some(open_image(&app, &p)?.to_rgba8()),
        None if blur > 0.0 => Some(last_session(&app)?.original),
        None => None,
    };
    *BACKDROP.lock().map_err(|e| e.to_string())? = source.map(|s| (s, blur));
    Ok(())
}

fn with_backdrop(front: RgbaImage) -> RgbaImage {
    let Ok(guard) = BACKDROP.lock() else { return front };
    let Some((source, blur)) = guard.as_ref() else { return front };
    let (w, h) = front.dimensions();
    let source = DynamicImage::ImageRgba8(source.clone());
    let mut back = if *blur > 0.0 {
        // Làm mờ trên bản thu nhỏ cho nhanh, xem trước và xuất file giống nhau
        let small = source.resize_to_fill(w, h, FilterType::Triangle).resize(800, 800, FilterType::Triangle);
        let blurred = image::imageops::blur(&small.to_rgba8(), *blur / 2.0);
        DynamicImage::ImageRgba8(blurred).resize_exact(w, h, FilterType::Triangle).to_rgba8()
    } else {
        source.resize_to_fill(w, h, FilterType::Triangle).to_rgba8()
    };
    image::imageops::overlay(&mut back, &front, 0, 0);
    back
}
`;
sub("src-tauri/src/lib.rs", "commands::export_refine,", "commands::export_refine,\n            commands::set_backdrop,");
sub("src/index.html", '<div class="swatch-group" id="bg-swatches-image-group" hidden>', `<div class="swatch-group">
              <span class="swatch-group-label">Ảnh nền</span>
              <button id="peel-bg-upload" class="btn btn-secondary" type="button">Tải ảnh lên</button>
              <button id="peel-bg-clear" class="btn btn-secondary" type="button">Bỏ ảnh nền</button>
              <label>Làm mờ <span id="peel-blur-label">0</span>
                <input type="range" id="peel-blur" min="0" max="30" step="1" value="0" />
              </label>
            </div>
            <div class="swatch-group" id="bg-swatches-image-group" hidden>`);
sub("src/index.html", 'src="main.js"></script>', 'src="main.js"></script>\n        <script type="module" src="peel-backdrop.js"></script>');
out["src/peel-backdrop.js"] = `const { invoke } = window.__TAURI__.core;
const { open } = window.__TAURI__.dialog;
const $ = (id) => document.getElementById(id);
const blur = $("peel-blur");
let path = null;
let queue = Promise.resolve();

function reset() {
  path = null;
  blur.value = 0;
  $("peel-blur-label").textContent = "0";
}
function apply() {
  const args = { path, blur: Number(blur.value) };
  $("peel-blur-label").textContent = blur.value;
  queue = queue
    .then(() => invoke("set_backdrop", args))
    .then(() => $("bg-padding").dispatchEvent(new Event("input"))) // vẽ lại xem trước
    .catch((err) => alert(err));
}
const transparent = () => document.querySelector("#bg-swatches-basic .transparent-swatch")?.click();

$("peel-bg-upload").addEventListener("click", async () => {
  const picked = await open({ filters: [{ name: "Ảnh", extensions: ["png", "jpg", "jpeg", "webp", "bmp"] }] });
  if (!picked) return;
  path = picked;
  transparent();
  apply();
});
blur.addEventListener("input", () => { transparent(); apply(); });
$("peel-bg-clear").addEventListener("click", () => { reset(); apply(); });
// Chọn màu hoặc gradient thì bỏ ảnh nền
for (const id of ["bg-swatches-basic", "bg-swatches-pastel", "bg-swatches-neutral", "bg-swatches-image", "bg-swatches-id", "bg-swatches-gradient"]) {
  $(id).addEventListener("click", (event) => {
    if (event.isTrusted && event.target.closest("button, input")) { reset(); apply(); }
  });
}
new MutationObserver(reset).observe($("single-result"), { attributeFilter: ["hidden"] });
`;
for (const [f, s] of Object.entries(out)) fs.writeFileSync(f, s);
console.log("Xong:", Object.keys(out).join(", "));
