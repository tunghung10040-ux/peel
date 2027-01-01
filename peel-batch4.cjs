// Chạy sau peel-batch3.cjs: node peel-batch4.cjs
const fs = require("fs");
const out = {};
const read = (f) => (out[f] ??= fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n"));
function sub(f, a, b) {
  const s = read(f);
  const found = a instanceof RegExp ? a.test(s) : s.includes(a);
  if (!found) throw new Error(`Không tìm thấy trong ${f}: ${a}`);
  out[f] = s.replace(a, () => b);
}
const rs = "src-tauri/src/commands.rs", ex = "src/peel-extra.js", html = "src/index.html";
if (read(rs).includes("with_rotate")) { console.log("Đã vá rồi."); process.exit(0); }

// Xoay góc tùy ý (cả xem trước lẫn khi lưu)
const call = "with_backdrop(render_edit(&with_outline(&preview_src), &fill, shadow.as_ref(), frame.as_ref()))";
sub(rs, call, `with_rotate(${call})`);
sub(rs, "ROTATE.store(false, Ordering::SeqCst);", "ANGLE.store(0, Ordering::SeqCst);");
sub(rs, "let image = if ROTATE.load(Ordering::SeqCst) { image::imageops::rotate180(&image) } else { image };", "let image = with_rotate(image);");
sub(rs, /static ROTATE: AtomicBool[\s\S]*?ROTATE\.store\(on, Ordering::SeqCst\);\n\}\n/, `static ANGLE: std::sync::atomic::AtomicI32 = std::sync::atomic::AtomicI32::new(0);

#[tauri::command]
pub async fn set_rotate(degrees: i32) {
    ANGLE.store(degrees, Ordering::SeqCst);
}

fn with_rotate(image: RgbaImage) -> RgbaImage {
    let degrees = ANGLE.load(Ordering::SeqCst);
    if degrees == 0 {
        return image;
    }
    let (s, c) = (degrees as f32).to_radians().sin_cos();
    let (w, h) = (image.width() as f32, image.height() as f32);
    let nw = (w * c.abs() + h * s.abs()).round().max(1.0);
    let nh = (w * s.abs() + h * c.abs()).round().max(1.0);
    RgbaImage::from_fn(nw as u32, nh as u32, |x, y| {
        let (dx, dy) = (x as f32 + 0.5 - nw / 2.0, y as f32 + 0.5 - nh / 2.0);
        let sx = c * dx + s * dy + w / 2.0 - 0.5;
        let sy = -s * dx + c * dy + h / 2.0 - 0.5;
        let (mut color, mut alpha) = ([0.0f32; 3], 0.0f32);
        for (ix, iy) in [(0.0, 0.0), (1.0, 0.0), (0.0, 1.0), (1.0, 1.0)] {
            let (px, py) = (sx.floor() + ix, sy.floor() + iy);
            if px < 0.0 || py < 0.0 || px >= w || py >= h {
                continue;
            }
            let weight = (1.0 - (sx - px).abs()) * (1.0 - (sy - py).abs());
            let p = image.get_pixel(px as u32, py as u32);
            let a = weight * p[3] as f32;
            alpha += a;
            for i in 0..3 {
                color[i] += p[i] as f32 * a;
            }
        }
        let rgb = color.map(|v| if alpha > 0.0 { (v / alpha).round() as u8 } else { 0 });
        image::Rgba([rgb[0], rgb[1], rgb[2], alpha.round() as u8])
    })
}
`);

sub(html, '<button id="peel-rotate" class="btn btn-secondary" type="button">Rotate 180°</button>', '<label>Rotate <span id="peel-angle-label">0°</span> <input type="range" id="peel-angle" min="-180" max="180" step="1" value="0" /></label>');
// Lasso nằm cùng hàng với Erase / Restore
sub(html, '<button id="peel-lasso" class="btn btn-secondary" type="button">Lasso erase</button>\n              ', "");
sub(html, /<label title="Circle an area[^\n]*<\/label>\n\s*/, "");
out[html] = out[html].replace(/(<div class="refine-mode-row" id="refine-mode-row"[\s\S]*?)(\n\s*<\/div>)/, (m, a, b) =>
  `${a}\n                <button id="peel-lasso" type="button">Lasso</button>${b}\n              <label class="peel-check" title="Circle an area to remove. The AI tries to keep the person."><input type="checkbox" id="peel-smart" checked /> Lasso keeps subject (AI)</label>`);

const marker = "function rotate(on) {";
if (!read(ex).includes(marker)) throw new Error("Không tìm thấy phần xoay cũ");
sub(ex, '$("peel-lasso").classList.toggle("btn-primary", on);', '$("refine-mode-row").classList.toggle("lasso-on", on);');
sub(ex, /if \(!\$\("refine-apply-btn"\)\.disabled\) \{[\s\S]*?first\."\);\n  \}/, `// Còn nét cọ chưa Apply thì tự Apply trước
  if (!$("refine-apply-btn").disabled) {
    $("refine-apply-btn").click();
    do await new Promise((done) => setTimeout(done, 150));
    while (!$("refine-loading").hidden);
  }`);
out[ex] = out[ex].split(marker)[0] + `// Xoay tùy ý: kéo nút tròn phía trên ảnh, hoặc dùng thanh Rotate
const knob = img.parentElement.appendChild(document.createElement("button"));
knob.id = "peel-knob";
knob.type = "button";
knob.title = "Drag to rotate (hold Shift for 15° steps)";
knob.textContent = "↻";
const angle = $("peel-angle");
let applied = 0, turn = null;
function preview(value) {
  angle.value = value;
  $("peel-angle-label").textContent = value + "°";
  img.style.rotate = value - applied + "deg";
}
async function commit() {
  applied = Number(angle.value);
  setCrop(null);
  $("peel-ratio").value = "off";
  send();
  await invoke("set_rotate", { degrees: applied });
  $("bg-padding").dispatchEvent(new Event("input"));
}
img.addEventListener("load", () => (img.style.rotate = ""));
angle.addEventListener("input", () => preview(Number(angle.value)));
angle.addEventListener("change", commit);
knob.addEventListener("pointerdown", (e) => {
  const r = img.getBoundingClientRect();
  const center = [r.left + r.width / 2, r.top + r.height / 2];
  turn = { center, from: Math.atan2(e.clientY - center[1], e.clientX - center[0]), value: Number(angle.value) };
  knob.setPointerCapture(e.pointerId);
});
knob.addEventListener("pointermove", (e) => {
  if (!turn) return;
  const now = Math.atan2(e.clientY - turn.center[1], e.clientX - turn.center[0]);
  let value = Math.round(turn.value + ((now - turn.from) * 180) / Math.PI);
  if (e.shiftKey) value = Math.round(value / 15) * 15;
  preview(((((value + 180) % 360) + 360) % 360) - 180);
});
knob.addEventListener("pointerup", () => { turn = null; commit(); });
$("single-edit-bg-btn").addEventListener("click", () => {
  $("peel-ratio").value = "off";
  setCrop(null);
  send();
  applied = 0;
  preview(0);
  invoke("set_rotate", { degrees: 0 });
});

// Bấm Erase & Restore khi đang ở Background: đóng Background trước
$("single-refine-btn").addEventListener("click", () => {
  if (!$("background-editor-overlay").hidden) $("bg-editor-done-btn").click();
}, true);
$("refine-mode-row").addEventListener("click", (e) => {
  if (e.target.id !== "peel-lasso") lasso(false);
});

// Double click: Before = khôi phục (có ảnh gốc mờ phía sau), After = xóa
const ghost = canvas.parentElement.insertBefore(document.createElement("img"), canvas);
ghost.id = "peel-ghost";
ghost.hidden = true;
function openEditor(restore) {
  $("single-refine-btn").click();
  setTimeout(() => {
    [...$("refine-mode-row").querySelectorAll(".bg-shadow-preset")][restore ? 1 : 0].click();
    ghost.src = $("preview-before").src;
    ghost.hidden = !restore;
    refine.scrollIntoView();
  }, 200);
}
$("preview-before").addEventListener("dblclick", () => openEditor(true));
$("preview-after").addEventListener("dblclick", () => openEditor(false));
$("refine-mode-row").addEventListener("click", (e) => {
  const buttons = [...$("refine-mode-row").querySelectorAll(".bg-shadow-preset")];
  ghost.src = $("preview-before").src;
  if (buttons.includes(e.target)) ghost.hidden = e.target !== buttons[1];
});
`;
out["src/peel.css"] = read("src/peel.css") + `
/* Đợt 4 */
#refine-mode-row { display:flex; gap:4px; }
#refine-mode-row > button { flex:1; padding:8px 6px; border:1px solid var(--border); border-radius:8px; background:var(--surface-alt); color:var(--text); font-weight:600; cursor:pointer; }
#refine-mode-row > button.active, #refine-mode-row.lasso-on > #peel-lasso { background:var(--accent); border-color:var(--accent); color:var(--accent-contrast); }
#refine-mode-row.lasso-on > button.active { background:var(--surface-alt); border-color:var(--border); color:var(--text); }
.peel-check { display:flex; align-items:center; gap:6px; margin-top:6px; font-size:13px; color:var(--text-muted); }
#peel-ghost { position:absolute; inset:0; width:100%; height:100%; opacity:.35; pointer-events:none; }
#peel-ghost[hidden] { display:none; }
#refine-canvas { position:relative; }
#background-editor-overlay .bg-editor-canvas { margin:48px auto 12px; }
#peel-knob { position:absolute; top:-40px; left:50%; translate:-50% 0; width:30px; height:30px; border-radius:50%; border:1px solid var(--border); background:var(--surface); color:var(--text); font-size:18px; cursor:grab; touch-action:none; }
.preview-frame img { cursor:zoom-in; }
`;
for (const [f, s] of Object.entries(out)) fs.writeFileSync(f, s);
console.log("Xong:", Object.keys(out).join(", "));
