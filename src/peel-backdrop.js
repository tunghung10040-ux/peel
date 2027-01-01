const { invoke } = window.__TAURI__.core;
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
