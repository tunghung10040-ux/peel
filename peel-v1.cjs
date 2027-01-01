// Chạy sau peel-update-feedback.cjs: node peel-v1.cjs
const fs = require("fs");
const out = {};
const read = (f) => (out[f] ??= fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n"));
function sub(f, a, b) {
  const s = read(f);
  if (!(a instanceof RegExp ? a.test(s) : s.includes(a))) throw new Error(`Không tìm thấy trong ${f}: ${a}`);
  out[f] = s.replace(a, () => b);
}
const rs = "src-tauri/src/peel_online.rs", js = "src/peel-online.js", html = "src/index.html";
if (read(rs).includes("peel-update-failed")) { console.log("Đã vá rồi."); process.exit(0); }

// 1. Phiên bản 1.0
sub("src-tauri/tauri.conf.json", /"version": "[^"]*"/, '"version": "1.0.0"');
sub("src-tauri/Cargo.toml", /^version = "[^"]*"/m, 'version = "1.0.0"');

// 2. Tải lỗi thì báo, đứng 20 giây thì bỏ
sub(rs, "use tauri::{AppHandle, Manager};", "use tauri::{AppHandle, Emitter, Manager};");
sub(rs, ".connect_timeout(Duration::from_secs(10))", ".connect_timeout(Duration::from_secs(10))\n        .read_timeout(Duration::from_secs(20))");
sub(rs, "drop(file);\n", `drop(file);
    let mut head = [0u8; 2];
    std::io::Read::read_exact(&mut std::fs::File::open(&part).map_err(|e| e.to_string())?, &mut head).map_err(|e| e.to_string())?;
    if &head != b"MZ" {
        return Err("download_url is not an installer (.exe)".into());
    }
`);
sub(rs, "Err(_) => remove_temp(),", `Err(error) => {
                remove_temp();
                let _ = app.emit("peel-update-failed", error);
            }`);

// 3. Nút tải dạng icon
sub(html, '<button id="peel-update" class="btn btn-primary" type="button" hidden></button>', '<button id="peel-update" class="btn-icon" type="button" hidden><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v12M7 10l5 5 5-5M4 21h16"/></svg></button>');
sub(js, 'button.textContent = "Update " + release.version;', 'busy(false, "Download update " + release.version);');
sub(js, 'button.disabled = true;\n      button.textContent = "Downloading…";\n      await invoke("download_update", { url: release.download_url, quit: true }).catch(alert);', 'busy(true, "Downloading update…");\n      await invoke("download_update", { url: release.download_url, quit: true }).catch(failed);');
sub(js, "async function check(force) {", `function busy(on, title) {
  button.disabled = on;
  button.title = title;
  button.classList.toggle("loading", on);
}
function failed(error) {
  busy(false, "Download failed. Click to try again");
  alert("Could not download the update: " + error);
}
window.__TAURI__.event.listen("peel-update-failed", (e) => failed(e.payload));
async function check(force) {`);

// 4. Check for updates trong Settings
sub(html, '<div class="settings-body">', `<div class="settings-body">
          <section class="settings-section">
            <h3>Updates</h3>
            <button id="peel-check-settings" class="btn btn-secondary" type="button">Check for updates</button>
          </section>`);
sub(js, '$("peel-check").addEventListener("click", () => check(true));', '$("peel-check").addEventListener("click", () => check(true));\n$("peel-check-settings").addEventListener("click", () => check(true));');

// 5. Bấm Gửi là đóng form ngay, gửi chạy nền
sub(js, '    await invoke("send_feedback", { payload });\n    reset();\n    status.textContent = t.ok;\n', `    modal.close();
    deliver(payload, t);
`);
sub(js, '$("fb-send").addEventListener("click"', `function toast(text, retry) {
  const box = document.body.appendChild(document.createElement("div"));
  box.className = "peel-toast";
  box.textContent = text;
  const button = (label, run) => {
    const b = box.appendChild(document.createElement("button"));
    b.className = "btn";
    b.textContent = label;
    b.onclick = () => { box.remove(); run?.(); };
  };
  if (retry) {
    button(lang === "vi" ? "Thử lại" : "Retry", retry);
    button("✕");
  } else setTimeout(() => box.remove(), 4000);
}
function deliver(payload, t) {
  invoke("send_feedback", { payload })
    .then(() => toast(t.ok))
    .catch((err) => toast(t.fail + err, () => deliver(payload, t)));
}
$("fb-send").addEventListener("click"`);
out["src/peel.css"] = read("src/peel.css") + `
#peel-update { position:relative; color:var(--accent); }
#peel-update.dot::after { position:absolute; right:4px; bottom:4px; margin:0; }
#peel-update.loading svg { animation:peel-bounce .8s ease-in-out infinite alternate; }
@keyframes peel-bounce { from { translate:0 -3px; } to { translate:0 3px; } }
.peel-toast { position:fixed; right:16px; bottom:72px; z-index:60; display:flex; align-items:center; gap:8px; max-width:420px; padding:10px 14px; background:var(--surface); color:var(--text); border:1px solid var(--border); border-radius:var(--radius); box-shadow:var(--shadow); }
`;
for (const [f, s] of Object.entries(out)) fs.writeFileSync(f, s);
console.log("Xong:", Object.keys(out).join(", "));
