const { invoke } = window.__TAURI__.core;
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

// Khoanh tự do
const NS = "http://www.w3.org/2000/svg";
const svg = canvas.parentElement.appendChild(document.createElementNS(NS, "svg"));
svg.id = "peel-lasso-layer";
svg.setAttribute("viewBox", "0 0 1 1");
svg.setAttribute("preserveAspectRatio", "none");
const line = svg.appendChild(document.createElementNS(NS, "polygon"));
let points = null;
const lasso = (on) => {
  svg.style.display = on ? "block" : "none";
  $("refine-mode-row").classList.toggle("lasso-on", on);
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
  // Còn nét cọ chưa Apply thì tự Apply trước
  if (!$("refine-apply-btn").disabled) {
    $("refine-apply-btn").click();
    do await new Promise((done) => setTimeout(done, 150));
    while (!$("refine-loading").hidden);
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
const send = (value = null) => invoke("set_crop", { rect: value }).catch((err) => alert(err));
// Chiều cao = chiều rộng * k (tính theo tỷ lệ 0..1)
const factor = () => {
  const ratio = Number($("peel-ratio").value);
  return ratio ? img.clientWidth / img.clientHeight / ratio : 0;
};
const panel = $("background-editor-overlay");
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
box.addEventListener("pointerup", () => { drag = null; });
// Xoay tùy ý: kéo nút tròn phía trên ảnh, hoặc dùng thanh Rotate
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
  $("peel-degrees").value = value;
  img.style.rotate = value - applied + "deg";
}
async function commit() {
  applied = Number(angle.value);
  setCrop(null);
  $("peel-ratio").value = "off";
  await send();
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
$("peel-degrees").addEventListener("change", () => {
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

// Bấm Erase & Restore khi đang ở Background: đóng Background trước
$("single-refine-btn").addEventListener("click", () => {
  if (!$("background-editor-overlay").hidden) $("bg-editor-done-btn").click();
}, true);
$("refine-mode-row").addEventListener("click", (e) => {
  if (e.target.id !== "peel-lasso") lasso(false);
});

// Double click: mở màn hình sửa, chưa chọn chế độ nào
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
