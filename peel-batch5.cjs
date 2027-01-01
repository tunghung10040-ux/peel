// Chạy sau peel-batch4.cjs: node peel-batch5.cjs
const fs = require("fs");
const out = {};
const read = (f) => (out[f] ??= fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n"));
function sub(f, a, b) {
  const s = read(f);
  if (!(a instanceof RegExp ? a.test(s) : s.includes(a))) throw new Error(`Không tìm thấy trong ${f}: ${a}`);
  out[f] = s.replace(a, () => b);
}
const rs = "src-tauri/src/commands.rs", ex = "src/peel-extra.js", html = "src/index.html", conf = "src-tauri/tauri.conf.json";
if (read(rs).includes("launch_file")) { console.log("Đã vá rồi."); process.exit(0); }

sub(rs, "with_rotate(with_backdrop(", "with_crop(with_backdrop(");
out[rs] += `
/// Ảnh được mở bằng menu chuột phải
#[tauri::command]
pub fn launch_file() -> Option<String> {
    std::env::args().nth(1).filter(|p| std::path::Path::new(p).is_file())
}
`;
sub("src-tauri/src/lib.rs", "commands::set_crop,", "commands::set_crop,\n            commands::launch_file,");
read("src/main.js");
out["src/main.js"] += "\nwindow.peelOpen = processSingle;\n";

// Nút Crop & Rotate trên thanh công cụ
sub(html, '<button id="single-edit-bg-btn"', '<button id="peel-geo-btn" class="btn btn-secondary" type="button" title="Cut or turn the picture">Crop &amp; Rotate</button>\n                <button id="single-edit-bg-btn"');
sub(html, /<div class="swatch-group">\s*<span class="swatch-group-label">Crop \(drag on the image\)/, '<div class="swatch-group" id="peel-geo">\n              <span class="swatch-group-label">Crop (drag the box)');
sub(html, '<input type="range" id="peel-angle" min="-180" max="180" step="1" value="0" /></label>', '<input type="range" id="peel-angle" min="-180" max="180" step="1" value="0" /></label>\n              <label>Degrees <input type="number" id="peel-degrees" min="-180" max="180" step="1" value="0" /></label>\n              <button id="peel-apply" class="btn btn-primary" type="button">Apply crop</button>');

const a = read(ex).indexOf("// Khung cắt có 8 tay kéo");
const b = out[ex].indexOf("// Bấm Erase & Restore");
const c = out[ex].indexOf("// Double click");
if (a < 0 || b < 0 || c < 0) throw new Error("Không tìm thấy phần cần thay trong peel-extra.js");
const oldGeo = out[ex].slice(a, b);
const helpers = oldGeo.slice(0, oldGeo.indexOf('$("peel-ratio").addEventListener("change"'))
  .replace("const send = () =>", "const send = (value = null) =>").replace('{ rect }', "{ rect: value }");
const dragCode = oldGeo.slice(oldGeo.indexOf('box.addEventListener("pointerdown"'), oldGeo.indexOf('function rotate') < 0 ? oldGeo.indexOf("// Xoay tùy ý") : undefined)
  .replace('drag = null; send(); });', "drag = null; });");
let rotateCode = oldGeo.slice(oldGeo.indexOf("// Xoay tùy ý"), oldGeo.lastIndexOf('$("single-edit-bg-btn")'));
rotateCode = rotateCode.replace('$("peel-angle-label").textContent = value + "°";', '$("peel-angle-label").textContent = value + "°";\n  $("peel-degrees").value = value;')
  .replace('$("peel-ratio").value = "off";\n  send();', '$("peel-ratio").value = "off";\n  await send();');
const middle = out[ex].slice(b, c).replace(/\$\("single-refine-btn"\)\.addEventListener\("click", \(\) => \{\n  if[^\n]*\n\}, true\);/, (m) => m);

out[ex] = out[ex].slice(0, a) + helpers + `const panel = $("background-editor-overlay");
const redraw = () => $("bg-padding").dispatchEvent(new Event("input"));
let ready = false; // đã có chỉnh sửa cho ảnh hiện tại

$("peel-ratio").addEventListener("change", () => {
  if ($("peel-ratio").value === "off") return setCrop(null);
  const k = factor();
  const w = k ? Math.min(0.9, 0.9 / k) : 0.9, h = k ? w * k : 0.9;
  setCrop([(1 - w) / 2, (1 - h) / 2, w, h]);
});
// Xác nhận: cắt thật, phần ngoài khung bị bỏ, ảnh phóng vừa khung
$("peel-apply").addEventListener("click", async () => {
  if (!rect) return;
  await send(rect);
  setCrop(null);
  $("peel-ratio").value = "off";
  redraw();
});
` + dragCode + rotateCode + `$("peel-degrees").addEventListener("change", () => {
  preview(Math.max(-180, Math.min(180, Math.round(Number($("peel-degrees").value) || 0))));
  commit();
});

// Giữ nguyên chỉnh sửa khi bấm Done hoặc chuyển công cụ
function openPanel(geo) {
  if (!refine.hidden) $("refine-done-btn").click();
  if (!ready) {
    panel.classList.remove("geo");
    $("single-edit-bg-btn").click();
  }
  panel.hidden = false;
  panel.classList.toggle("geo", geo);
  setCrop(null);
  $("peel-ratio").value = "off";
  // Vào Crop thì hiện lại toàn bộ ảnh để chọn khung mới
  if (geo) send().then(redraw);
  else redraw();
}
$("single-edit-bg-btn").addEventListener("click", (e) => {
  if (!ready) {
    ready = true;
    applied = 0;
    preview(0);
    invoke("set_rotate", { degrees: 0 });
    send();
    return;
  }
  e.stopImmediatePropagation();
  openPanel(false);
}, true);
$("peel-geo-btn").addEventListener("click", () => openPanel(true));
for (const [main, inner] of [["single-save-btn", "bg-editor-download-btn"], ["single-copy-btn", "bg-editor-copy-btn"]]) {
  $(main).addEventListener("click", (e) => {
    if (!ready) return;
    e.stopImmediatePropagation();
    $(inner).click();
  }, true);
}
const showAfter = () => {
  if (ready && panel.hidden && img.src) $("preview-after").src = $("compare-after").src = img.src;
};
img.addEventListener("load", showAfter);
new MutationObserver(showAfter).observe(panel, { attributeFilter: ["hidden"] });
new MutationObserver(() => { if (ready && refine.hidden) redraw(); }).observe(refine, { attributeFilter: ["hidden"] });
new MutationObserver(() => { if ($("single-result").hidden) ready = false; }).observe($("single-result"), { attributeFilter: ["hidden"] });

` + middle + `// Double click: mở màn hình sửa, chưa chọn chế độ nào
const ghost = canvas.parentElement.insertBefore(document.createElement("img"), canvas);
ghost.id = "peel-ghost";
ghost.hidden = true;
function openEditor() {
  $("single-refine-btn").click();
  refine.classList.add("nomode");
  ghost.hidden = true;
  setTimeout(() => refine.scrollIntoView(), 200);
}
$("preview-before").addEventListener("dblclick", openEditor);
$("preview-after").addEventListener("dblclick", openEditor);
$("single-refine-btn").addEventListener("click", () => { refine.classList.remove("nomode"); ghost.hidden = true; });
$("refine-mode-row").addEventListener("click", (e) => {
  const button = e.target.closest("button");
  if (!button) return;
  refine.classList.remove("nomode");
  ghost.src = $("preview-before").src;
  ghost.hidden = button.dataset.mode !== "restore";
});

// Mở ảnh từ menu chuột phải
invoke("launch_file").then(async (path) => {
  if (!path) return;
  while (!$("model-select").value) await new Promise((done) => setTimeout(done, 200));
  window.peelOpen(path);
});
`;

// Menu chuột phải (được tạo khi cài bằng bộ cài NSIS)
const config = JSON.parse(read(conf));
config.bundle.windows = { ...config.bundle.windows, nsis: { installerHooks: "peel-hooks.nsh" } };
out[conf] = JSON.stringify(config, null, 2) + "\n";
const exts = ["png", "jpg", "jpeg", "webp", "bmp"];
const key = (e) => `HKCU "Software\\Classes\\SystemFileAssociations\\.${e}\\shell\\Peel"`;
out["src-tauri/peel-hooks.nsh"] = `!macro NSIS_HOOK_POSTINSTALL
${exts.map((e) => `  WriteRegStr ${key(e)} "" "Remove background with Peel"
  WriteRegStr ${key(e)} "Icon" "$INSTDIR\\Peel.exe"
  WriteRegStr ${key(e).slice(0, -1)}\\command" "" '"$INSTDIR\\Peel.exe" "%1"'`).join("\n")}
!macroend
!macro NSIS_HOOK_POSTUNINSTALL
${exts.map((e) => `  DeleteRegKey ${key(e)}`).join("\n")}
!macroend
`;
out["src/peel.css"] = read("src/peel.css") + `
/* Đợt 5 */
#background-editor-overlay.geo .bg-editor-sidebar > :not(#peel-geo) { display:none; }
#background-editor-overlay:not(.geo) :is(#peel-geo, #peel-knob) { display:none; }
#single-result:has(#background-editor-overlay:not([hidden])) :is(#single-edit-bg-btn) { display:inline-flex; }
#peel-geo { display:flex; flex-direction:column; gap:10px; }
#peel-degrees { width:80px; padding:4px 8px; }
#peel-geo-btn { --i:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2'%3E%3Cpath d='M6 2v16h16M2 6h16v16'/%3E%3C/svg%3E"); }
#refine-editor-overlay.nomode #refine-canvas { pointer-events:none; }
#refine-editor-overlay.nomode #refine-mode-row > button.active { background:var(--surface-alt); border-color:var(--border); color:var(--text); }
`;
for (const [f, s] of Object.entries(out)) fs.writeFileSync(f, s);
console.log("Xong:", Object.keys(out).join(", "));
