// Chạy ở thư mục gốc dự án: node peel-update-feedback.cjs [link version.json]
const fs = require("fs");
const url = process.argv[2] || "https://raw.githubusercontent.com/USERNAME/peel-releases/main/version.json";
const out = {};
const read = (f) => (out[f] ??= fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n"));
function sub(f, a, b) {
  if (!read(f).includes(a)) throw new Error(`Không tìm thấy trong ${f}: ${a}`);
  out[f] = out[f].replace(a, () => b);
}
const lib = "src-tauri/src/lib.rs", html = "src/index.html";
if (read(lib).includes("mod peel_online")) { console.log("Đã vá rồi."); process.exit(0); }

sub("src-tauri/Cargo.toml", "[dependencies]\n", `[dependencies]\nreqwest = { version = "0.13", default-features = false, features = ["default-tls", "stream"] }\nfutures-util = "0.3"\n`);
sub(lib, "pub fn run() {", "mod peel_online;\n\npub fn run() {");
sub(lib, "tauri::generate_handler![", "tauri::generate_handler![\n            peel_online::check_update,\n            peel_online::download_update,\n            peel_online::send_feedback,");
sub(lib, ".run(tauri::generate_context!())", ".build(tauri::generate_context!())");
sub(lib, '.expect("error while running tauri application");', `.expect("error while running tauri application")
        .run(|_app, event| {
            if let tauri::RunEvent::Exit = event {
                peel_online::on_exit();
            }
        });`);

out["src-tauri/src/peel_online.rs"] = `use futures_util::StreamExt;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use tokio::io::AsyncWriteExt;

const VERSION_URL: &str = ${JSON.stringify(url)};
const FEEDBACK_URL: &str = "https://script.google.com/macros/s/AKfycbwmMsvektBirvHA92BqSWOo1JIjXlEXauT6l1vTVBHwtIvEnBY_3yz0BkDjb8g88-uE/exec";
const PREFIX: &str = "peel-update-";

static READY: Mutex<Option<PathBuf>> = Mutex::new(None);
static TASK: Mutex<Option<tauri::async_runtime::JoinHandle<()>>> = Mutex::new(None);

#[derive(serde::Serialize, serde::Deserialize)]
pub struct Release {
    version: String,
    is_critical: bool,
    download_url: String,
}

fn client(seconds: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(seconds))
        .user_agent("Peel")
        .build()
        .map_err(|e| e.to_string())
}

fn parts(v: &str) -> Vec<u32> {
    v.trim_start_matches('v').split('.').map(|n| n.parse().unwrap_or(0)).collect()
}

fn remove_temp() {
    if let Ok(entries) = std::fs::read_dir(std::env::temp_dir()) {
        for entry in entries.flatten() {
            if entry.file_name().to_string_lossy().starts_with(PREFIX) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}

/// force = người dùng tự bấm kiểm tra
#[tauri::command]
pub async fn check_update(app: AppHandle, force: bool) -> Result<Option<Release>, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let stamp = dir.join("last_update_check");
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| e.to_string())?.as_secs();
    let last: u64 = std::fs::read_to_string(&stamp).ok().and_then(|s| s.parse().ok()).unwrap_or(0);
    if !force && now.saturating_sub(last) < 72 * 3600 {
        return Ok(None);
    }
    // Mất mạng thì lỗi ở đây, mốc thời gian không bị ghi
    let text = client(20)?.get(VERSION_URL).send().await.and_then(|r| r.error_for_status()).map_err(|e| e.to_string())?
        .text().await.map_err(|e| e.to_string())?;
    let release: Release = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    let newer = parts(&release.version) > parts(&app.package_info().version.to_string());
    // Bản bắt buộc thì lần mở sau vẫn kiểm tra lại
    if !(newer && release.is_critical) {
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::write(&stamp, now.to_string());
    }
    if !newer {
        remove_temp();
    }
    Ok(newer.then_some(release))
}

async fn fetch(url: String, part: PathBuf, done: PathBuf) -> Result<(), String> {
    let response = client(1800)?.get(url).send().await.and_then(|r| r.error_for_status()).map_err(|e| e.to_string())?;
    let mut stream = response.bytes_stream();
    let mut file = tokio::fs::File::create(&part).await.map_err(|e| e.to_string())?;
    while let Some(chunk) = stream.next().await {
        file.write_all(&chunk.map_err(|e| e.to_string())?).await.map_err(|e| e.to_string())?;
    }
    file.flush().await.map_err(|e| e.to_string())?;
    drop(file);
    std::fs::rename(&part, &done).map_err(|e| e.to_string())?;
    *READY.lock().map_err(|e| e.to_string())? = Some(done);
    Ok(())
}

/// Tải ngầm về %TEMP%. quit = tải xong thì đóng app để cài ngay
#[tauri::command]
pub async fn download_update(app: AppHandle, url: String, quit: bool) -> Result<(), String> {
    if !url.starts_with("https://github.com/") {
        return Err("download_url must be on https://github.com/".into());
    }
    let mut task = TASK.lock().map_err(|e| e.to_string())?;
    if let Some(old) = task.take() {
        old.abort();
    }
    *READY.lock().map_err(|e| e.to_string())? = None;
    remove_temp();
    let done = std::env::temp_dir().join(format!("{PREFIX}setup.exe"));
    let part = std::env::temp_dir().join(format!("{PREFIX}setup.part"));
    *task = Some(tauri::async_runtime::spawn(async move {
        match fetch(url, part, done).await {
            Ok(()) if quit => app.exit(0),
            Ok(()) => {}
            Err(_) => remove_temp(),
        }
    }));
    Ok(())
}

pub fn on_exit() {
    if let Some(task) = TASK.lock().ok().and_then(|mut t| t.take()) {
        task.abort();
    }
    match READY.lock().ok().and_then(|mut r| r.take()) {
        // /S là cài im lặng của bộ cài NSIS
        Some(installer) => {
            let _ = std::process::Command::new(installer).arg("/S").spawn();
        }
        None => remove_temp(),
    }
}

#[tauri::command]
pub async fn send_feedback(app: AppHandle, mut payload: serde_json::Value) -> Result<(), String> {
    payload["app_name"] = "Peel".into();
    payload["app_version"] = app.package_info().version.to_string().into();
    let body = serde_json::to_string(&payload).map_err(|e| e.to_string())?;
    drop(payload);
    client(90)?.post(FEEDBACK_URL).header("Content-Type", "application/json").body(body)
        .send().await.and_then(|r| r.error_for_status()).map_err(|e| e.to_string())?;
    Ok(())
}
`;

sub(html, '<button id="settings-btn"', `<button id="peel-update" class="btn btn-primary" type="button" hidden></button>
        <button id="peel-check" class="btn-icon" type="button" title="Check for updates">⟳</button>
        <button id="peel-feedback-btn" class="btn-icon" type="button" title="Feedback">✉</button>
        <button id="settings-btn"`);
sub(html, 'src="main.js"></script>', 'src="main.js"></script>\n        <script type="module" src="peel-online.js"></script>');

out["src/peel-online.js"] = `const { invoke } = window.__TAURI__.core;
const $ = (id) => document.getElementById(id);

// Cập nhật
const button = $("peel-update");
async function check(force) {
  try {
    const release = await invoke("check_update", { force });
    if (!release) return force && alert("Peel is up to date.");
    button.hidden = false;
    button.textContent = "Update " + release.version;
    button.classList.add("dot");
    button.onclick = async () => {
      button.disabled = true;
      button.textContent = "Downloading…";
      await invoke("download_update", { url: release.download_url, quit: true }).catch(alert);
    };
    if (release.is_critical) await invoke("download_update", { url: release.download_url, quit: false });
  } catch (err) {
    if (force) alert("Could not check for updates: " + err);
  }
}
$("peel-check").addEventListener("click", () => check(true));
if (navigator.onLine) check(false);
window.addEventListener("online", () => check(false));

// Phản hồi
const TEXT = {
  en: { title: "Feedback", rating: "Your rating *", bug: "Report a bug / app freeze", bugHint: "Describe the problem", idea: "Suggest a feature / UI improvement", ideaHint: "Describe your idea", images: "Images (up to 3)", note: "Additional note (optional)", contact: "Contact (optional)", send: "Send", sending: "Sending…", close: "Close", stars: "Please choose 1 to 5 stars.", many: "Choose at most 3 images.", ok: "Thank you! Your feedback was sent.", fail: "Could not send: " },
  vi: { title: "Phản hồi", rating: "Đánh giá của bạn *", bug: "Báo lỗi kỹ thuật / Treo ứng dụng", bugHint: "Mô tả lỗi", idea: "Đề xuất tính năng / Cải thiện giao diện", ideaHint: "Mô tả ý tưởng", images: "Ảnh (tối đa 3)", note: "Lời nhắn thêm (không bắt buộc)", contact: "Thông tin liên hệ (không bắt buộc)", send: "Gửi", sending: "Đang gửi…", close: "Đóng", stars: "Vui lòng chọn từ 1 đến 5 sao.", many: "Chỉ chọn tối đa 3 ảnh.", ok: "Cảm ơn bạn! Phản hồi đã được gửi.", fail: "Không gửi được: " },
};
let lang = navigator.language.startsWith("vi") ? "vi" : "en";
const section = (kind, label, hint) => \`<label><input type="checkbox" id="fb-\${kind}" /> <span data-t="\${label}"></span></label>
  <div class="fb-more"><div><textarea id="fb-\${kind}-text" rows="3" data-p="\${hint}"></textarea>
  <label><span data-t="images"></span> <input type="file" id="fb-\${kind}-files" accept="image/*" multiple /></label></div></div>\`;
const modal = document.body.appendChild(document.createElement("dialog"));
modal.id = "peel-feedback";
modal.innerHTML = \`<header><strong data-t="title"></strong><button type="button" id="fb-lang" class="btn"></button></header>
  <small id="fb-app"></small>
  <span data-t="rating"></span>
  <div id="fb-stars">\${[1, 2, 3, 4, 5].map((n) => '<button type="button" data-n="' + n + '">★</button>').join("")}</div>
  \${section("bug", "bug", "bugHint")}\${section("feature", "idea", "ideaHint")}
  <textarea id="fb-note" rows="2" data-p="note"></textarea>
  <input id="fb-contact" type="text" data-p="contact" />
  <p id="fb-status"></p>
  <footer><button type="button" id="fb-close" class="btn" data-t="close"></button><button type="button" id="fb-send" class="btn btn-primary" data-t="send"></button></footer>\`;
let rating = 0;
const stars = (n) => {
  rating = n;
  for (const s of $("fb-stars").children) s.classList.toggle("on", s.dataset.n <= n);
};
function translate() {
  const t = TEXT[lang];
  modal.querySelectorAll("[data-t]").forEach((el) => (el.textContent = t[el.dataset.t]));
  modal.querySelectorAll("[data-p]").forEach((el) => (el.placeholder = t[el.dataset.p]));
  $("fb-lang").textContent = lang === "en" ? "VI" : "EN";
}
function reset() {
  modal.querySelectorAll("input, textarea").forEach((el) => (el.type === "checkbox" ? (el.checked = false) : (el.value = "")));
  $("fb-status").textContent = "";
  stars(0);
}
$("peel-feedback-btn").addEventListener("click", async () => {
  translate();
  modal.showModal();
  $("fb-app").textContent = "Peel " + (await window.__TAURI__.app.getVersion());
});
$("fb-lang").addEventListener("click", () => { lang = lang === "en" ? "vi" : "en"; translate(); });
$("fb-stars").addEventListener("click", (e) => e.target.dataset.n && stars(Number(e.target.dataset.n)));
$("fb-close").addEventListener("click", () => modal.close());
modal.addEventListener("close", reset);
modal.addEventListener("keydown", (e) => e.stopPropagation());
modal.addEventListener("paste", (e) => e.stopPropagation());
modal.addEventListener("change", (e) => {
  if (e.target.type === "file" && e.target.files.length > 3) {
    e.target.value = "";
    $("fb-status").textContent = TEXT[lang].many;
  }
});

// Ảnh lớn thì thu nhỏ và nén, giải phóng bitmap/canvas ngay
async function encode(file) {
  let blob = file;
  if (file.size > 500 * 1024) {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.8));
    canvas.width = canvas.height = 0;
  }
  const url = await new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result);
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(blob);
  });
  return { mimeType: blob.type, data: url.slice(url.indexOf(",") + 1) };
}
$("fb-send").addEventListener("click", async () => {
  const t = TEXT[lang], status = $("fb-status");
  if (!rating) return (status.textContent = t.stars);
  $("fb-send").disabled = true;
  status.textContent = t.sending;
  let payload = null;
  try {
    const bug = $("fb-bug").checked, feature = $("fb-feature").checked;
    const images = (kind, on) => Promise.all(on ? [...$("fb-" + kind + "-files").files].map(encode) : []);
    payload = {
      language: lang.toUpperCase(), rating,
      is_bug: bug, bug_description: bug ? $("fb-bug-text").value : "", bug_images: await images("bug", bug),
      is_feature: feature, feature_description: feature ? $("fb-feature-text").value : "", feature_images: await images("feature", feature),
      additional_note: $("fb-note").value, contact_info: $("fb-contact").value,
    };
    await invoke("send_feedback", { payload });
    reset();
    status.textContent = t.ok;
  } catch (err) {
    status.textContent = t.fail + err;
  } finally {
    payload = null; // bỏ tham chiếu tới chuỗi Base64
    $("fb-send").disabled = false;
  }
});
`;
out["src/peel.css"] = read("src/peel.css") + `
/* Cập nhật và phản hồi */
#peel-update[hidden] { display:none; }
#peel-update.dot::after { content:""; display:inline-block; width:8px; height:8px; margin-left:6px; border-radius:50%; background:#2f81f7; box-shadow:0 0 0 2px #fff; }
#peel-feedback { width:min(480px,92vw); max-height:90vh; overflow-y:auto; padding:20px; background:var(--surface); color:var(--text); border:1px solid var(--border); border-radius:var(--radius); }
#peel-feedback[open] { display:flex; flex-direction:column; gap:10px; }
#peel-feedback::backdrop { background:rgba(0,0,0,.55); }
#peel-feedback header, #peel-feedback footer { display:flex; justify-content:space-between; gap:8px; }
#peel-feedback textarea, #peel-feedback input[type="text"] { width:100%; box-sizing:border-box; padding:8px; background:var(--surface-alt); color:var(--text); border:1px solid var(--border); border-radius:8px; }
#fb-stars button { background:none; border:0; font-size:28px; color:var(--border); cursor:pointer; }
#fb-stars button.on { color:#e3b341; }
.fb-more { display:grid; grid-template-rows:0fr; visibility:hidden; transition:.25s; margin-top:-10px; }
.fb-more > div { overflow:hidden; min-height:0; display:flex; flex-direction:column; gap:6px; }
#peel-feedback input:checked ~ span, #peel-feedback label:has(input:checked) { font-weight:600; }
#peel-feedback label:has(> input[type="checkbox"]:checked) + .fb-more { grid-template-rows:1fr; visibility:visible; margin-top:0; }
`;
for (const [f, s] of Object.entries(out)) fs.writeFileSync(f, s);
console.log("Xong:", Object.keys(out).join(", "));
if (url.includes("USERNAME")) console.log("CHÚ Ý: chưa có link version.json, sửa VERSION_URL trong src-tauri/src/peel_online.rs");
