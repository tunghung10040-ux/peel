// Chạy sau peel-batch1.cjs: node peel-batch2.cjs
const fs = require("fs");
const out = {};
const read = (f) => (out[f] ??= fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n"));
function sub(f, a, b) {
  if (!read(f).includes(a)) throw new Error(`Không tìm thấy trong ${f}: ${a}`);
  out[f] = out[f].split(a).join(b);
}
const rs = "src-tauri/src/commands.rs";
if (read(rs).includes("set_crop")) { console.log("Đã vá rồi."); process.exit(0); }
const call = "with_backdrop(render_edit(&with_outline(&image), &fill, shadow.as_ref(), frame.as_ref()))";
sub(rs, call, `with_crop(${call})`);
sub(rs, "*OUTLINE.lock().map_err(|e| e.to_string())? = None;\n", "*OUTLINE.lock().map_err(|e| e.to_string())? = None;\n    *CROP.lock().map_err(|e| e.to_string())? = None;\n");
out[rs] += `
// Peel: khung cắt [x, y, rộng, cao] theo tỷ lệ 0..1, áp dụng khi Save/Copy
static CROP: Mutex<Option<[f32; 4]>> = Mutex::new(None);

#[tauri::command]
pub async fn set_crop(rect: Option<[f32; 4]>) -> Result<(), String> {
    *CROP.lock().map_err(|e| e.to_string())? = rect;
    Ok(())
}

fn with_crop(image: RgbaImage) -> RgbaImage {
    let Some([x, y, w, h]) = CROP.lock().ok().and_then(|g| *g) else { return image };
    let (iw, ih) = image.dimensions();
    let left = ((x * iw as f32) as u32).min(iw - 1);
    let top = ((y * ih as f32) as u32).min(ih - 1);
    let width = ((w * iw as f32) as u32).clamp(1, iw - left);
    let height = ((h * ih as f32) as u32).clamp(1, ih - top);
    image::imageops::crop_imm(&image, left, top, width, height).to_image()
}
`;
sub("src-tauri/src/lib.rs", "commands::set_outline,", "commands::set_outline,\n            commands::set_crop,");
sub("src/index.html", '<div class="swatch-group" id="bg-swatches-image-group" hidden>', `<div class="swatch-group">
              <span class="swatch-group-label">Crop (drag on the image)</span>
              <select id="peel-ratio" class="size-select">
                <option value="off">Off</option><option value="0">Free</option><option value="1">1:1</option>
                <option value="0.75">3:4</option><option value="1.7778">16:9</option>
              </select>
            </div>
            <div class="swatch-group" id="bg-swatches-image-group" hidden>`);
sub("src/index.html", 'src="peel-backdrop.js"></script>', 'src="peel-backdrop.js"></script>\n        <script type="module" src="peel-extra.js"></script>');

out["src/peel-extra.js"] = `const { invoke } = window.__TAURI__.core;
const $ = (id) => document.getElementById(id);
const refine = $("refine-editor-overlay");
$("preview-grid").before(refine);
new MutationObserver(() => {
  if ($("single-result").hidden && !refine.hidden) $("refine-done-btn").click();
}).observe($("single-result"), { attributeFilter: ["hidden"] });

// Zoom: Ctrl + / Ctrl - / Ctrl 0, hoặc Ctrl + lăn chuột
let zoom = 1;
const setZoom = (z) => {
  zoom = Math.min(5, Math.max(0.5, z));
  document.documentElement.style.setProperty("--z", zoom);
};
window.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey)) return;
  if (e.key === "+" || e.key === "=") setZoom(zoom * 1.25);
  else if (e.key === "-") setZoom(zoom / 1.25);
  else if (e.key === "0") setZoom(1);
  else return;
  e.preventDefault();
});
window.addEventListener("wheel", (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  setZoom(e.deltaY < 0 ? zoom * 1.1 : zoom / 1.1);
}, { passive: false });

// Vòng tròn đầu cọ
const canvas = $("refine-canvas");
const ring = document.body.appendChild(document.createElement("div"));
ring.id = "peel-ring";
ring.hidden = true;
let mouse = null;
function drawRing() {
  ring.hidden = !mouse || refine.hidden;
  if (ring.hidden) return;
  const r = canvas.getBoundingClientRect();
  const size = 2 * ($("refine-brush-size").value / 100) * Math.max(r.width, r.height);
  Object.assign(ring.style, { width: size + "px", height: size + "px", left: mouse.x - size / 2 + "px", top: mouse.y - size / 2 + "px" });
}
canvas.addEventListener("pointermove", (e) => { mouse = { x: e.clientX, y: e.clientY }; drawRing(); });
canvas.addEventListener("pointerleave", () => { mouse = null; drawRing(); });
$("refine-brush-size").addEventListener("input", drawRing);

// Khung cắt kéo tay
const img = $("bg-editor-preview");
const box = img.parentElement.appendChild(document.createElement("div"));
box.id = "peel-crop";
box.hidden = true;
let start = null, rect = null;
const clamp = (v) => Math.min(1, Math.max(0, v));
function setCrop(value) {
  rect = value;
  box.hidden = !rect;
  if (rect) ["left", "top", "width", "height"].forEach((k, i) => (box.style[k] = rect[i] * 100 + "%"));
}
const send = () => invoke("set_crop", { rect }).catch((err) => alert(err));
const point = (e) => {
  const r = img.getBoundingClientRect();
  return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height), r };
};
img.draggable = false;
img.addEventListener("pointerdown", (e) => {
  if ($("peel-ratio").value === "off") return;
  e.preventDefault();
  start = point(e);
  img.setPointerCapture(e.pointerId);
});
img.addEventListener("pointermove", (e) => {
  if (!start) return;
  const p = point(e), ratio = Number($("peel-ratio").value);
  const dx = p.x - start.x, dy = p.y - start.y;
  let w = Math.abs(dx), h = Math.abs(dy);
  if (ratio) {
    const k = p.r.width / p.r.height / ratio; // h = w * k
    h = w * k;
    const room = dy < 0 ? start.y : 1 - start.y;
    if (h > room) { h = room; w = h / k; }
  }
  setCrop([dx < 0 ? start.x - w : start.x, dy < 0 ? start.y - h : start.y, w, h]);
});
img.addEventListener("pointerup", () => {
  start = null;
  if (rect && (rect[2] < 0.02 || rect[3] < 0.02)) setCrop(null);
  send();
});
const clear = () => { setCrop(null); send(); };
$("peel-ratio").addEventListener("change", clear);
$("single-edit-bg-btn").addEventListener("click", () => { $("peel-ratio").value = "off"; clear(); });
`;
out["src/peel.css"] = read("src/peel.css") + `
/* Đợt 2: theme, bố cục rộng, zoom, cọ, khung cắt */
:root, :root[data-theme="light"], :root[data-theme="dark"] { --surface:#111d35; }
:root[data-theme="light"] {
  color-scheme:light; --bg:#eef4fb; --surface:#ffffff; --surface-alt:#e3edf8; --border:#c5d6ea;
  --text:#0d1b30; --text-muted:#4b5f7c; --accent:#0784a3; --accent-hover:#066a83; --accent-light:#0a9cc0;
  --accent-contrast:#ffffff; --shadow:0 8px 24px rgba(13,27,48,.08);
}
:root[data-theme="light"] body { background:var(--bg); }
:root[data-theme="light"] :is(select, option, input[type="text"], input[type="number"]) { background-color:var(--surface-alt); }
*:has(> #language-select) { display:none; }
#app, #app:has(#background-editor-overlay:not([hidden])) { max-width:min(1560px, 96vw); }
.preview-frame { height:58vh; overflow:auto; justify-content:flex-start; align-items:flex-start; }
.preview-frame img { margin:auto; zoom:var(--z, 1); max-height:56vh; max-width:min(44vw, 700px); }
#refine-editor-overlay { position:static; background:none; margin-bottom:12px; }
#refine-editor-overlay .bg-editor-topbar { padding:0 0 10px; }
#refine-editor-overlay .bg-editor-body { height:68vh; }
#refine-editor-overlay .bg-editor-sidebar { width:300px; overflow-y:auto; }
#single-result:has(#refine-editor-overlay:not([hidden])) :is(#preview-grid, #preview-compare, .preview-toolbar, .upscale-bar, .result-actions) { display:none; }
:is(#background-editor-overlay, #refine-editor-overlay) .bg-editor-canvas-wrap { justify-content:flex-start; align-items:flex-start; overflow:auto; min-width:0; }
:is(#background-editor-overlay, #refine-editor-overlay) .bg-editor-canvas { margin:auto; zoom:var(--z, 1); flex-shrink:0; max-width:none; }
#background-editor-overlay .bg-editor-canvas img, #refine-canvas { max-width:calc(min(1560px, 96vw) - 380px); max-height:66vh; }
#refine-canvas { cursor:none; }
#peel-ring { position:fixed; z-index:50; border:2px solid #2fd6f5; border-radius:50%; pointer-events:none; box-shadow:0 0 0 1px #000; }
#peel-ring[hidden], #peel-crop[hidden] { display:none; }
#peel-crop { position:absolute; border:2px dashed #2fd6f5; box-shadow:0 0 0 9999px rgba(0,0,0,.55); pointer-events:none; }
`;
for (const [f, s] of Object.entries(out)) fs.writeFileSync(f, s);
console.log("Xong:", Object.keys(out).join(", "));
