const { invoke } = window.__TAURI__.core;
const { open, save } = window.__TAURI__.dialog;
const $ = (id) => document.getElementById(id);
const panel = $("panel-upscale"), tab = $("tab-upscale");
let path = null, busy = false, long = 0;

function show(on) {
  panel.hidden = !on;
  tab.classList.toggle("active", on);
  if (!on) return;
  $("panel-single").hidden = $("panel-batch").hidden = true;
  $("tab-single").classList.remove("active");
  $("tab-batch").classList.remove("active");
}
tab.addEventListener("click", () => show(true));
for (const id of ["tab-single", "tab-batch"]) $(id).addEventListener("click", () => show(false));

const label = (n) => [[7680, "8K"], [3840, "4K"], [2560, "2K"], [1920, "Full HD"], [1280, "HD"]].find(([min]) => n >= min)?.[1] ?? "below HD";
const describe = (r) => r.width + " × " + r.height + " (" + label(Math.max(r.width, r.height)) + ")";
const slide = () => ($("up-after").style.clipPath = "inset(0 0 0 " + $("up-slider").value + "%)");
$("up-slider").addEventListener("input", slide);

function clearResult() {
  $("up-save").hidden = $("up-compare").hidden = $("up-after").hidden = true;
}
$("up-target").addEventListener("change", clearResult);
$("up-pick").addEventListener("click", async () => {
  if (busy) return;
  const picked = await open({ filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "bmp"] }] });
  if (!picked) return;
  try {
    const r = await invoke("upscale_open", { path: picked });
    path = picked;
    long = Math.max(r.width, r.height);
    $("up-info").textContent = "Current: " + describe(r);
    $("up-before").src = r.preview;
    clearResult();
    $("up-controls").hidden = $("up-view").hidden = false;
  } catch (err) {
    alert(err);
  }
});
window.__TAURI__.event.listen("upscale-progress", (e) => {
  if (busy) $("up-run").textContent = Math.round((e.payload.done / e.payload.total) * 100) + "%";
});
$("up-run").addEventListener("click", async () => {
  const target = Number($("up-target").value);
  if (target === long) return alert("The image is already this size.");
  busy = true;
  $("up-run").disabled = $("up-target").disabled = true;
  $("up-run").textContent = "Working…";
  try {
    const r = await invoke("upscale_run", { path, target });
    $("up-after").src = r.preview;
    $("up-info").textContent = "Result: " + describe(r);
    $("up-save").hidden = $("up-compare").hidden = $("up-after").hidden = false;
    slide();
  } catch (err) {
    alert(err);
  }
  busy = false;
  $("up-run").disabled = $("up-target").disabled = false;
  $("up-run").textContent = "Start";
});
$("up-save").addEventListener("click", async () => {
  const name = path.split(/[\\/]/).pop().replace(/\.[^.]+$/, "") + "-" + $("up-target").value + ".png";
  const target = await save({ defaultPath: name, filters: [{ name: "PNG", extensions: ["png"] }, { name: "WebP", extensions: ["webp"] }] });
  if (target) await invoke("upscale_save", { path: target }).catch(alert);
});
