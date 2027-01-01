// Chạy sau peel-batch2.cjs: node peel-batch3.cjs
const fs = require("fs");
const out = {};
const read = (f) => (out[f] ??= fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n"));
function sub(f, a, b) {
  if (!read(f).includes(a)) throw new Error(`Không tìm thấy trong ${f}: ${a}`);
  out[f] = out[f].split(a).join(b);
}
const rs = "src-tauri/src/commands.rs", ex = "src/peel-extra.js";
if (read(rs).includes("lasso_erase")) { console.log("Đã vá rồi."); process.exit(0); }
sub(rs, "*CROP.lock().map_err(|e| e.to_string())? = None;\n", "*CROP.lock().map_err(|e| e.to_string())? = None;\n    ROTATE.store(false, Ordering::SeqCst);\n");
sub(rs, "fn with_crop(image: RgbaImage) -> RgbaImage {\n", "fn with_crop(image: RgbaImage) -> RgbaImage {\n    let image = if ROTATE.load(Ordering::SeqCst) { image::imageops::rotate180(&image) } else { image };\n");
out[rs] += `
static ROTATE: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub async fn set_rotate(on: bool) {
    ROTATE.store(on, Ordering::SeqCst);
}

/// Xóa vùng khoanh tay. smart = chạy lại AI trên vùng đó để giữ chủ thể.
#[tauri::command]
pub async fn lasso_erase(app: AppHandle, points: Vec<[f32; 2]>, smart: bool, model_key: Option<String>) -> Result<String, String> {
    let spec = resolve_model(&app, model_key.as_deref())?;
    let model_path = models::ensure_model(&app, spec).await?;
    let session = last_session(&app)?;
    let handle = app.clone();
    let new_current = tauri::async_runtime::spawn_blocking(move || -> Result<RgbaImage, String> {
        let mut image = session.current.clone();
        let (w, h) = image.dimensions();
        let poly: Vec<(f32, f32)> = points.iter().map(|p| (p[0].clamp(0.0, 1.0) * w as f32, p[1].clamp(0.0, 1.0) * h as f32)).collect();
        if poly.len() < 3 {
            return Ok(image);
        }
        let (mut x0, mut y0, mut x1, mut y1) = (w as f32, h as f32, 0.0f32, 0.0f32);
        for &(x, y) in &poly {
            (x0, y0, x1, y1) = (x0.min(x), y0.min(y), x1.max(x), y1.max(y));
        }
        // Lấy rộng thêm 25% để AI thấy được xung quanh
        let (px, py) = ((x1 - x0) * 0.25, (y1 - y0) * 0.25);
        let left = (x0 - px).max(0.0) as u32;
        let top = (y0 - py).max(0.0) as u32;
        let right = ((x1 + px) as u32).min(w);
        let bottom = ((y1 + py) as u32).min(h);
        if right <= left || bottom <= top {
            return Ok(image);
        }
        let keep = if smart {
            let part = image::imageops::crop_imm(&session.original, left, top, right - left, bottom - top).to_image();
            let inference = handle.state::<InferenceState>();
            Some(bg_remove::remove_background(inference.inner(), spec, &model_path, &DynamicImage::ImageRgba8(part))?)
        } else {
            None
        };
        for y in y0 as u32..(y1.ceil() as u32).min(h) {
            let cy = y as f32 + 0.5;
            let mut xs = Vec::new();
            for i in 0..poly.len() {
                let (a, b) = (poly[i], poly[(i + 1) % poly.len()]);
                if (a.1 <= cy) != (b.1 <= cy) {
                    xs.push(a.0 + (cy - a.1) / (b.1 - a.1) * (b.0 - a.0));
                }
            }
            xs.sort_by(|a, b| a.total_cmp(b));
            for pair in xs.chunks_exact(2) {
                for x in pair[0].round() as u32..(pair[1].round() as u32).min(w) {
                    let limit = keep.as_ref().map_or(0, |k| k.get_pixel(x - left, y - top)[3]);
                    let pixel = image.get_pixel_mut(x, y);
                    pixel[3] = pixel[3].min(limit);
                }
            }
        }
        Ok(image)
    })
    .await
    .map_err(|e| format!("background task failed: {e}"))??;
    let preview = commit_edit(&app, new_current)?;
    to_data_url(&DynamicImage::ImageRgba8(preview))
}
`;
sub("src-tauri/src/lib.rs", "commands::set_crop,", "commands::set_crop,\n            commands::set_rotate,\n            commands::lasso_erase,");
read("src/main.js");
out["src/main.js"] += `
// Peel: cập nhật màn hình cọ sau khi khoanh xóa
window.peelCommit = async (dataUrl) => {
  refineUndoDepth = Math.min(refineUndoDepth + 1, 15);
  refineRedoDepth = 0;
  refineBaseImg = await loadImage(dataUrl);
  redrawRefineCanvasBase();
  previewAfter.src = dataUrl;
  updateRefineUndoRedoButtons();
  updateRefineControls();
};
`;
sub("src/index.html", '<div class="refine-mode-row" id="refine-mode-row"', `<button id="peel-lasso" class="btn btn-secondary" type="button">Lasso erase</button>
              <label title="Circle an area to remove. The AI tries to keep the person."><input type="checkbox" id="peel-smart" checked /> Keep subject (AI)</label>
              <div class="refine-mode-row" id="refine-mode-row"`);
sub("src/index.html", '<option value="0.75">3:4</option><option value="1.7778">16:9</option>\n              </select>', '<option value="0.75">3:4</option><option value="1.7778">16:9</option>\n              </select>\n              <button id="peel-rotate" class="btn btn-secondary" type="button">Rotate 180°</button>');

const marker = "// Khung cắt kéo tay";
if (!read(ex).includes(marker)) throw new Error("Không tìm thấy phần crop cũ");
out[ex] = out[ex].split(marker)[0] + `// Khoanh tự do
const NS = "http://www.w3.org/2000/svg";
const svg = canvas.parentElement.appendChild(document.createElementNS(NS, "svg"));
svg.id = "peel-lasso-layer";
svg.setAttribute("viewBox", "0 0 1 1");
svg.setAttribute("preserveAspectRatio", "none");
const line = svg.appendChild(document.createElementNS(NS, "polygon"));
let points = null;
const lasso = (on) => {
  svg.style.display = on ? "block" : "none";
  $("peel-lasso").classList.toggle("btn-primary", on);
};
lasso(false);
$("peel-lasso").addEventListener("click", () => lasso(svg.style.display === "none"));
$("single-refine-btn").addEventListener("click", () => lasso(false));
const at = (e) => {
  const r = svg.getBoundingClientRect();
  return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
};
svg.addEventListener("pointerdown", (e) => { points = [at(e)]; svg.setPointerCapture(e.pointerId); });
svg.addEventListener("pointermove", (e) => {
  if (!points) return;
  points.push(at(e));
  line.setAttribute("points", points.join(" "));
});
svg.addEventListener("pointerup", async () => {
  const picked = points;
  points = null;
  if (!picked || picked.length < 3) return;
  if (!$("refine-apply-btn").disabled) {
    line.setAttribute("points", "");
    return alert("Click Apply to keep your brush strokes first.");
  }
  $("refine-loading").hidden = false;
  try {
    await window.peelCommit(await invoke("lasso_erase", { points: picked, smart: $("peel-smart").checked, modelKey: $("model-select").value }));
  } catch (err) {
    alert(err);
  }
  $("refine-loading").hidden = true;
  line.setAttribute("points", "");
});

// Phím + và - đổi cỡ cọ
window.addEventListener("keydown", (e) => {
  if (refine.hidden || e.ctrlKey || e.metaKey || !["+", "=", "-"].includes(e.key)) return;
  const slider = $("refine-brush-size");
  slider.value = Number(slider.value) + (e.key === "-" ? -1 : 1);
  slider.dispatchEvent(new Event("input"));
});

// Khung cắt có 8 tay kéo, và xoay 180 độ
const img = $("bg-editor-preview");
const box = img.parentElement.appendChild(document.createElement("div"));
box.id = "peel-crop";
box.hidden = true;
for (const h of ["nw", "n", "ne", "e", "se", "s", "sw", "w"]) box.appendChild(document.createElement("i")).dataset.h = h;
let drag = null, rect = null, rotated = false;
const clamp = (v) => Math.min(1, Math.max(0, v));
function setCrop(value) {
  rect = value;
  box.hidden = !rect;
  if (rect) ["left", "top", "width", "height"].forEach((k, i) => (box.style[k] = rect[i] * 100 + "%"));
}
const send = () => invoke("set_crop", { rect }).catch((err) => alert(err));
// Chiều cao = chiều rộng * k (tính theo tỷ lệ 0..1)
const factor = () => {
  const ratio = Number($("peel-ratio").value);
  return ratio ? img.clientWidth / img.clientHeight / ratio : 0;
};
$("peel-ratio").addEventListener("change", () => {
  if ($("peel-ratio").value === "off") setCrop(null);
  else {
    const k = factor();
    const w = k ? Math.min(0.9, 0.9 / k) : 0.9, h = k ? w * k : 0.9;
    setCrop([(1 - w) / 2, (1 - h) / 2, w, h]);
  }
  send();
});
box.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  drag = { h: e.target.dataset.h || "", x: e.clientX, y: e.clientY, rect: [...rect] };
  box.setPointerCapture(e.pointerId);
});
box.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const r = img.getBoundingClientRect(), h = drag.h;
  const dx = (e.clientX - drag.x) / r.width, dy = (e.clientY - drag.y) / r.height;
  let [x, y, w, t] = drag.rect;
  if (!h) return setCrop([Math.min(1 - w, clamp(x + dx)), Math.min(1 - t, clamp(y + dy)), w, t]);
  let left = x, top = y, right = x + w, bottom = y + t;
  if (h.includes("w")) left = Math.min(clamp(left + dx), right - 0.05);
  if (h.includes("e")) right = Math.max(clamp(right + dx), left + 0.05);
  if (h.includes("n")) top = Math.min(clamp(top + dy), bottom - 0.05);
  if (h.includes("s")) bottom = Math.max(clamp(bottom + dy), top + 0.05);
  const k = factor();
  if (k) {
    let nw = h === "n" || h === "s" ? (bottom - top) / k : right - left;
    const roomX = h.includes("w") ? right : 1 - left, roomY = h.includes("n") ? bottom : 1 - top;
    nw = Math.min(nw, roomX, roomY / k);
    if (h.includes("w")) left = right - nw; else right = left + nw;
    if (h.includes("n")) top = bottom - nw * k; else bottom = top + nw * k;
  }
  setCrop([left, top, right - left, bottom - top]);
});
box.addEventListener("pointerup", () => { drag = null; send(); });
function rotate(on) {
  rotated = on;
  img.style.rotate = on ? "180deg" : "";
  invoke("set_rotate", { on }).catch((err) => alert(err));
}
$("peel-rotate").addEventListener("click", () => rotate(!rotated));
$("single-edit-bg-btn").addEventListener("click", () => {
  $("peel-ratio").value = "off";
  setCrop(null);
  send();
  rotate(false);
});
`;
out["src/peel.css"] = read("src/peel.css") + `
#peel-lasso-layer { position:absolute; inset:0; width:100%; height:100%; cursor:crosshair; touch-action:none; }
#peel-lasso-layer polygon { fill:rgba(47,214,245,.2); stroke:#2fd6f5; stroke-width:2; stroke-dasharray:6 4; vector-effect:non-scaling-stroke; }
#background-editor-overlay .bg-editor-canvas { overflow:visible; }
#peel-crop { pointer-events:auto; cursor:move; border:1px solid #fff; touch-action:none; }
#peel-crop i { position:absolute; width:16px; height:16px; background:#fff; border:1px solid #000; translate:-50% -50%; }
#peel-crop [data-h*="w"] { left:0; cursor:ew-resize; } #peel-crop [data-h*="e"] { left:100%; cursor:ew-resize; }
#peel-crop [data-h*="n"] { top:0; } #peel-crop [data-h*="s"] { top:100%; }
#peel-crop [data-h="n"], #peel-crop [data-h="s"] { left:50%; cursor:ns-resize; }
#peel-crop [data-h="e"], #peel-crop [data-h="w"] { top:50%; }
#peel-crop [data-h="nw"], #peel-crop [data-h="se"] { cursor:nwse-resize; }
#peel-crop [data-h="ne"], #peel-crop [data-h="sw"] { cursor:nesw-resize; }
`;
for (const [f, s] of Object.entries(out)) fs.writeFileSync(f, s);
console.log("Xong:", Object.keys(out).join(", "));
