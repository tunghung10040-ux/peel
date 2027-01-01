// Chạy ở thư mục gốc dự án, sau các bản vá trước: node peel-batch1.cjs
const fs = require("fs");
const out = {};
const read = (f) => (out[f] ??= fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n"));
function sub(f, a, b) {
  if (!read(f).includes(a)) throw new Error(`Không tìm thấy trong ${f}: ${a}`);
  out[f] = out[f].split(a).join(b);
}
const rs = "src-tauri/src/commands.rs", html = "src/index.html";
if (read(rs).includes("set_outline")) { console.log("Đã vá rồi."); process.exit(0); }
sub(rs, "render_edit(&preview_src,", "render_edit(&with_outline(&preview_src),");
sub(rs, "with_backdrop(render_edit(&image,", "with_backdrop(render_edit(&with_outline(&image),");
sub(rs, "*BACKDROP.lock().map_err(|e| e.to_string())? = None;\n", "*BACKDROP.lock().map_err(|e| e.to_string())? = None;\n    *OUTLINE.lock().map_err(|e| e.to_string())? = None;\n");
out[rs] += `
// Peel: viền sticker. width tính theo ảnh có cạnh dài 1000px
static OUTLINE: Mutex<Option<(f32, [u8; 3])>> = Mutex::new(None);

#[tauri::command]
pub async fn set_outline(width: f32, color: [u8; 3]) -> Result<(), String> {
    *OUTLINE.lock().map_err(|e| e.to_string())? = (width > 0.0).then_some((width, color));
    Ok(())
}

fn with_outline(image: &RgbaImage) -> RgbaImage {
    let mut result = image.clone();
    let Some((width, color)) = OUTLINE.lock().ok().and_then(|g| *g) else { return result };
    let (w, h) = (image.width() as usize, image.height() as usize);
    let radius = width * w.max(h) as f32 / 1000.0;
    // Khoảng cách tới chủ thể, quét xuôi rồi quét ngược
    let mut dist: Vec<f32> = image.pixels().map(|p| if p[3] >= 128 { 0.0 } else { 1e9 }).collect();
    for dir in [1isize, -1] {
        for i in 0..w * h {
            let i = if dir == 1 { i } else { w * h - 1 - i };
            let (x, y) = ((i % w) as isize, (i / w) as isize);
            for (dx, dy, cost) in [(-1, 0, 1.0), (0, -1, 1.0), (-1, -1, 1.414), (1, -1, 1.414)] {
                let (nx, ny) = (x + dx * dir, y + dy * dir);
                if nx >= 0 && ny >= 0 && (nx as usize) < w && (ny as usize) < h {
                    dist[i] = dist[i].min(dist[ny as usize * w + nx as usize] + cost);
                }
            }
        }
    }
    for (pixel, d) in result.pixels_mut().zip(dist) {
        let edge = (radius - d + 0.5).clamp(0.0, 1.0);
        let top = pixel[3] as f32 / 255.0;
        let alpha = top + edge * (1.0 - top);
        if alpha > 0.0 {
            for c in 0..3 {
                pixel[c] = ((pixel[c] as f32 * top + color[c] as f32 * edge * (1.0 - top)) / alpha).round() as u8;
            }
            pixel[3] = (alpha * 255.0).round() as u8;
        }
    }
    result
}
`;
sub("src-tauri/src/lib.rs", "commands::set_backdrop,", "commands::set_backdrop,\n            commands::set_outline,");
sub(html, '<div class="swatch-group" id="bg-swatches-image-group" hidden>', `<div class="swatch-group">
              <span class="swatch-group-label">Sticker outline</span>
              <label>Thickness <input type="range" id="peel-outline" min="0" max="25" step="1" value="0" /></label>
              <label>Color <input type="color" id="peel-outline-color" value="#ffffff" /></label>
            </div>
            <div class="swatch-group">
              <button id="peel-undo" class="btn btn-secondary" type="button" title="Ctrl+Z">Undo</button>
              <button id="peel-redo" class="btn btn-secondary" type="button" title="Ctrl+Y">Redo</button>
            </div>
            <div class="swatch-group" id="bg-swatches-image-group" hidden>`);
out[html] = read(html).replace(/(id="bg-editor-download-btn"[^>]*data-i18n=")common\.download("[^>]*>)Download/, "$1common.save$2Save");

out["src/peel-backdrop.js"] = `const { invoke } = window.__TAURI__.core;
const { open } = window.__TAURI__.dialog;
const $ = (id) => document.getElementById(id);
const panel = $("background-editor-overlay");
const IDS = ["bg-size-select", "bg-crop-enable", "bg-padding", "bg-shadow-enable", "bg-shadow-opacity", "bg-shadow-angle", "bg-shadow-distance", "peel-blur", "peel-outline", "peel-outline-color"];
let path = null, past = [], future = [], current = null, restoring = false, timer;
let queue = Promise.resolve();

// Đưa màn hình Background vào ngay màn hình chính
$("preview-grid").before(panel);

const redraw = () => $("bg-padding").dispatchEvent(new Event("input"));
function send() {
  const blur = Number($("peel-blur").value);
  const hex = $("peel-outline-color").value;
  const color = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const args = { path, blur }, width = Number($("peel-outline").value);
  $("peel-blur-label").textContent = blur;
  queue = queue
    .then(() => invoke("set_backdrop", args))
    .then(() => invoke("set_outline", { width, color }))
    .then(redraw)
    .catch((err) => alert(err));
}
function snapshot() {
  const el = panel.querySelector(".swatch.selected");
  return JSON.stringify({
    path,
    swatch: el ? [el.parentElement.id, [...el.parentElement.children].indexOf(el)] : null,
    preset: panel.querySelector("#bg-shadow-presets .active")?.dataset.preset,
    values: IDS.map((id) => ($(id).type === "checkbox" ? $(id).checked : $(id).value)),
  });
}
function record() {
  if (restoring) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    const next = snapshot();
    if (next === current) return;
    past.push(current);
    future = [];
    current = next;
  }, 300);
}
function restore(state) {
  const s = JSON.parse(state);
  restoring = true;
  if (s.swatch) $(s.swatch[0]).children[s.swatch[1]]?.click();
  panel.querySelector('#bg-shadow-presets [data-preset="' + s.preset + '"]')?.click();
  IDS.forEach((id, i) => {
    const input = $(id);
    if (input.type === "checkbox") input.checked = s.values[i];
    else input.value = s.values[i];
    if (!id.startsWith("peel-")) {
      input.dispatchEvent(new Event("input"));
      input.dispatchEvent(new Event("change"));
    }
  });
  path = s.path;
  send();
  restoring = false;
}
function step(from, to) {
  if (!from.length) return;
  to.push(current);
  current = from.pop();
  restore(current);
}
const undo = () => step(past, future);
const redo = () => step(future, past);
function reset() {
  path = null;
  $("peel-blur").value = 0;
  $("peel-outline").value = 0;
  $("peel-outline-color").value = "#ffffff";
}
const transparent = () => panel.querySelector("#bg-swatches-basic .transparent-swatch")?.click();

$("peel-undo").addEventListener("click", undo);
$("peel-redo").addEventListener("click", redo);
window.addEventListener("keydown", (e) => {
  if (panel.hidden || !(e.ctrlKey || e.metaKey)) return;
  const key = e.key.toLowerCase();
  if (key === "z" && !e.shiftKey) undo();
  else if (key === "y" || key === "z") redo();
  else return;
  e.preventDefault();
});
$("peel-bg-upload").addEventListener("click", async () => {
  const picked = await open({ filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "bmp"] }] });
  if (!picked) return;
  path = picked;
  transparent();
  send();
  record();
});
$("peel-bg-clear").addEventListener("click", () => { path = null; $("peel-blur").value = 0; send(); record(); });
$("peel-blur").addEventListener("input", () => { transparent(); send(); });
$("peel-outline").addEventListener("input", send);
$("peel-outline-color").addEventListener("input", send);
panel.addEventListener("click", (e) => {
  if (!e.isTrusted || e.target.closest("#peel-undo, #peel-redo")) return;
  const swatch = e.target.closest(".swatch");
  if (swatch && !swatch.classList.contains("transparent-swatch")) { path = null; $("peel-blur").value = 0; send(); }
  record();
});
panel.addEventListener("input", (e) => { if (e.isTrusted) record(); });
panel.addEventListener("change", (e) => { if (e.isTrusted) record(); });

$("single-edit-bg-btn").addEventListener("click", () => {
  reset();
  send();
  past = [];
  future = [];
  current = snapshot();
});
new MutationObserver(() => {
  if ($("single-result").hidden && !panel.hidden) $("bg-editor-done-btn").click();
}).observe($("single-result"), { attributeFilter: ["hidden"] });
`;
out["src/peel.css"] = read("src/peel.css") + `
/* Background nằm ngay trong màn hình chính */
#background-editor-overlay { position:static; background:none; margin-bottom:12px; }
#background-editor-overlay .bg-editor-topbar { padding:0 0 10px; }
#background-editor-overlay .bg-editor-body { height:68vh; }
#background-editor-overlay .bg-editor-canvas-wrap { padding:0 12px 0 0; }
#background-editor-overlay .bg-editor-canvas img { max-height:66vh; }
#background-editor-overlay .bg-editor-sidebar { width:300px; overflow-y:auto; }
#single-result:has(#background-editor-overlay:not([hidden])) :is(#preview-grid, #preview-compare, .preview-toolbar, .upscale-bar, #single-save-btn, #single-copy-btn, #single-edit-bg-btn) { display:none; }
#app:has(#background-editor-overlay:not([hidden])) { max-width:1200px; }
`;
for (const [f, s] of Object.entries(out)) fs.writeFileSync(f, s);
console.log("Xong:", Object.keys(out).join(", "));
