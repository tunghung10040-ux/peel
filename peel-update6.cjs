// Chạy sau peel-footer.cjs: node peel-update6.cjs ["tên file logo mới.png"]
const fs = require("fs");
const logo = process.argv[2] || "logo kaisa.png";
if (!fs.existsSync(logo)) throw new Error(`Không thấy file "${logo}"`);
const out = {};
const read = (f) => (out[f] ??= fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n"));
function sub(f, a, b) {
  if (!read(f).includes(a)) throw new Error(`Không tìm thấy trong ${f}: ${a}`);
  out[f] = out[f].replace(a, () => b);
}
const rs = "src-tauri/src/commands.rs", html = "src/index.html";
if (read(rs).includes("backdrop_preview")) { fs.copyFileSync(logo, "src/bokkie.png"); console.log("Đã vá rồi, chỉ cập nhật logo."); process.exit(0); }

sub(html, '<img src="bokkie.png" alt="" />Bokkie</span>', '<img src="bokkie.png" alt="Bokkie" /></span>');
out[rs] = read(rs) + `
/// Riêng lớp ảnh nền (ảnh tải lên hoặc ảnh làm mờ), để hiện dưới cọ
#[tauri::command]
pub async fn backdrop_preview(width: u32, height: u32) -> Result<Option<String>, String> {
    if BACKDROP.lock().map_err(|e| e.to_string())?.is_none() {
        return Ok(None);
    }
    let layer = with_backdrop(RgbaImage::new(width.clamp(1, 1200), height.clamp(1, 1200)));
    to_data_url(&DynamicImage::ImageRgba8(layer)).map(Some)
}
`;
sub("src-tauri/src/lib.rs", "commands::launch_file,", "commands::launch_file,\n            commands::backdrop_preview,");
sub(html, 'src="peel-extra.js"></script>', 'src="peel-extra.js"></script>\n        <script type="module" src="peel-view.js"></script>');

out["src/peel-view.js"] = `const { invoke } = window.__TAURI__.core;
const $ = (id) => document.getElementById(id);
const typing = (e) => e.target.matches('textarea, select, input:not([type="range"]):not([type="checkbox"])');
const scrollers = () => [...document.querySelectorAll(".preview-frame, .bg-editor-canvas-wrap")].filter((el) => el.offsetParent);

// Phím mũi tên: di chuyển khung nhìn khi ảnh lớn hơn khung
let space = false, drag = null;
window.addEventListener("keydown", (e) => {
  if (typing(e) || e.ctrlKey || e.metaKey) return;
  const areas = scrollers().filter((el) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight);
  if (!areas.length) return;
  const move = { ArrowUp: [0, -60], ArrowDown: [0, 60], ArrowLeft: [-60, 0], ArrowRight: [60, 0] }[e.key];
  if (move) areas.forEach((el) => el.scrollBy(move[0], move[1]));
  else if (e.code === "Space") space = true;
  else return;
  document.body.classList.toggle("peel-pan", space);
  e.preventDefault();
}, true);
const release = () => { space = false; drag = null; document.body.classList.remove("peel-pan"); };
window.addEventListener("keyup", (e) => { if (e.code === "Space") release(); });
window.addEventListener("blur", release);
// Space + kéo chuột (chặn cọ vẽ trong lúc kéo)
window.addEventListener("pointerdown", (e) => {
  const el = space && scrollers().find((s) => s.contains(e.target));
  if (!el) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  drag = { el, x: e.clientX, y: e.clientY };
}, true);
window.addEventListener("pointermove", (e) => {
  if (!drag) return;
  e.stopImmediatePropagation();
  drag.el.scrollBy(drag.x - e.clientX, drag.y - e.clientY);
  drag.x = e.clientX;
  drag.y = e.clientY;
}, true);
window.addEventListener("pointerup", () => (drag = null), true);

// Giữ nền đã chọn bên dưới ảnh khi dùng cọ
const refine = $("refine-editor-overlay"), panel = $("background-editor-overlay"), canvas = $("refine-canvas");
async function showBackground() {
  if (refine.hidden) return;
  const stage = canvas.parentElement;
  let background = "";
  const swatch = panel.querySelector(".swatch.selected:not(.transparent-swatch)");
  if (swatch) {
    const input = swatch.matches("input") ? swatch : swatch.querySelector('input[type="color"]');
    const style = getComputedStyle(swatch);
    if (input) background = input.value;
    else if (style.backgroundImage !== "none") background = style.backgroundImage + " center / cover";
    else background = style.backgroundColor;
  }
  const layer = await invoke("backdrop_preview", { width: canvas.width, height: canvas.height });
  if (layer) background = 'url("' + layer + '") center / 100% 100%';
  stage.style.background = background;
  canvas.style.background = background ? "transparent" : "";
}
new MutationObserver(() => setTimeout(showBackground, 300)).observe(refine, { attributeFilter: ["hidden"] });
// Ảnh mới thì bỏ nền cũ
new MutationObserver(() => {
  if (!$("single-result").hidden) return;
  canvas.parentElement.style.background = canvas.style.background = "";
  panel.querySelector("#bg-swatches-basic .transparent-swatch")?.click();
}).observe($("single-result"), { attributeFilter: ["hidden"] });
`;
out["src/peel.css"] = read("src/peel.css") + `
/* Logo Bokkie và chế độ kéo ảnh */
.peel-bokkie img { width:auto; height:44px; }
.peel-foot-row { align-items:center; }
body.peel-pan :is(.preview-frame, .bg-editor-canvas-wrap) * { cursor:grab !important; }
`;
fs.copyFileSync(logo, "src/bokkie.png");
for (const [f, s] of Object.entries(out)) fs.writeFileSync(f, s);
console.log("Xong:", Object.keys(out).join(", "));
