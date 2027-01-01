const { invoke } = window.__TAURI__.core;
const $ = (id) => document.getElementById(id);

// Cập nhật
const button = $("peel-update");
function busy(on, title) {
  button.disabled = on;
  button.title = title;
  button.classList.toggle("loading", on);
}
function failed(error) {
  busy(false, "Download failed. Click to try again");
  alert("Could not download the update: " + error);
}
window.__TAURI__.event.listen("peel-update-failed", (e) => failed(e.payload));
async function check(force) {
  try {
    const release = await invoke("check_update", { force });
    if (!release) return force && alert("Peel is up to date.");
    button.hidden = false;
    busy(false, "Download update " + release.version);
    button.classList.add("dot");
    button.onclick = async () => {
      busy(true, "Downloading update…");
      await invoke("download_update", { url: release.download_url, quit: true }).catch(failed);
    };
    if (release.is_critical) await invoke("download_update", { url: release.download_url, quit: false });
  } catch (err) {
    if (force) alert("Could not check for updates: " + err);
  }
}
$("peel-check").addEventListener("click", () => check(true));
$("peel-check-settings").addEventListener("click", () => check(true));
if (navigator.onLine) check(false);
window.addEventListener("online", () => check(false));

// Phản hồi
const TEXT = {
  en: { title: "Feedback", rating: "Your rating *", bug: "Report a bug / app freeze", bugHint: "Describe the problem", idea: "Suggest a feature / UI improvement", ideaHint: "Describe your idea", images: "Images (up to 3)", note: "Additional note (optional)", contact: "Contact (optional)", send: "Send", sending: "Sending…", close: "Close", stars: "Please choose 1 to 5 stars.", many: "Choose at most 3 images.", ok: "Thank you! Your feedback was sent.", fail: "Could not send: " },
  vi: { title: "Phản hồi", rating: "Đánh giá của bạn *", bug: "Báo lỗi kỹ thuật / Treo ứng dụng", bugHint: "Mô tả lỗi", idea: "Đề xuất tính năng / Cải thiện giao diện", ideaHint: "Mô tả ý tưởng", images: "Ảnh (tối đa 3)", note: "Lời nhắn thêm (không bắt buộc)", contact: "Thông tin liên hệ (không bắt buộc)", send: "Gửi", sending: "Đang gửi…", close: "Đóng", stars: "Vui lòng chọn từ 1 đến 5 sao.", many: "Chỉ chọn tối đa 3 ảnh.", ok: "Cảm ơn bạn! Phản hồi đã được gửi.", fail: "Không gửi được: " },
};
let lang = navigator.language.startsWith("vi") ? "vi" : "en";
const section = (kind, label, hint) => `<label><input type="checkbox" id="fb-${kind}" /> <span data-t="${label}"></span></label>
  <div class="fb-more"><div><textarea id="fb-${kind}-text" rows="3" data-p="${hint}"></textarea>
  <label><span data-t="images"></span> <input type="file" id="fb-${kind}-files" accept="image/*" multiple /></label></div></div>`;
const modal = document.body.appendChild(document.createElement("dialog"));
modal.id = "peel-feedback";
modal.innerHTML = `<header><strong data-t="title"></strong><button type="button" id="fb-lang" class="btn"></button></header>
  <small id="fb-app"></small>
  <span data-t="rating"></span>
  <div id="fb-stars">${[1, 2, 3, 4, 5].map((n) => '<button type="button" data-n="' + n + '">★</button>').join("")}</div>
  ${section("bug", "bug", "bugHint")}${section("feature", "idea", "ideaHint")}
  <textarea id="fb-note" rows="2" data-p="note"></textarea>
  <input id="fb-contact" type="text" data-p="contact" />
  <p id="fb-status"></p>
  <footer><button type="button" id="fb-close" class="btn" data-t="close"></button><button type="button" id="fb-send" class="btn btn-primary" data-t="send"></button></footer>`;
let rating = 0;
const stars = (n) => {
  rating = n;
  for (const s of $("fb-stars").children) s.classList.toggle("on", s.dataset.n <= n);
};
function translate() {
  const t = TEXT[lang];
  modal.querySelectorAll("[data-t]").forEach((el) => (el.textContent = t[el.dataset.t]));
  modal.querySelectorAll("[data-p]").forEach((el) => (el.placeholder = t[el.dataset.p]));
  $("fb-lang").textContent = lang === "en" ? "VI" : "EN";
}
function reset() {
  modal.querySelectorAll("input, textarea").forEach((el) => (el.type === "checkbox" ? (el.checked = false) : (el.value = "")));
  $("fb-status").textContent = "";
  stars(0);
}
$("peel-feedback-btn").addEventListener("click", async () => {
  translate();
  modal.showModal();
  $("fb-app").textContent = "Peel " + (await window.__TAURI__.app.getVersion());
});
$("fb-lang").addEventListener("click", () => { lang = lang === "en" ? "vi" : "en"; translate(); });
$("fb-stars").addEventListener("click", (e) => e.target.dataset.n && stars(Number(e.target.dataset.n)));
$("fb-close").addEventListener("click", () => modal.close());
modal.addEventListener("close", reset);
modal.addEventListener("keydown", (e) => e.stopPropagation());
modal.addEventListener("paste", (e) => e.stopPropagation());
modal.addEventListener("change", (e) => {
  if (e.target.type === "file" && e.target.files.length > 3) {
    e.target.value = "";
    $("fb-status").textContent = TEXT[lang].many;
  }
});

// Ảnh lớn thì thu nhỏ và nén, giải phóng bitmap/canvas ngay
async function encode(file) {
  let blob = file;
  if (file.size > 500 * 1024) {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.8));
    canvas.width = canvas.height = 0;
  }
  const url = await new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result);
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(blob);
  });
  return { mimeType: blob.type, data: url.slice(url.indexOf(",") + 1) };
}
function toast(text, retry) {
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
$("fb-send").addEventListener("click", async () => {
  const t = TEXT[lang], status = $("fb-status");
  if (!rating) return (status.textContent = t.stars);
  $("fb-send").disabled = true;
  status.textContent = t.sending;
  let payload = null;
  try {
    const bug = $("fb-bug").checked, feature = $("fb-feature").checked;
    const images = (kind, on) => Promise.all(on ? [...$("fb-" + kind + "-files").files].map(encode) : []);
    payload = {
      language: lang.toUpperCase(), rating,
      is_bug: bug, bug_description: bug ? $("fb-bug-text").value : "", bug_images: await images("bug", bug),
      is_feature: feature, feature_description: feature ? $("fb-feature-text").value : "", feature_images: await images("feature", feature),
      additional_note: $("fb-note").value, contact_info: $("fb-contact").value,
    };
    modal.close();
    deliver(payload, t);
  } catch (err) {
    status.textContent = t.fail + err;
  } finally {
    payload = null; // bỏ tham chiếu tới chuỗi Base64
    $("fb-send").disabled = false;
  }
});
