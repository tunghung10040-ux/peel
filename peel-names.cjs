// Chạy ở thư mục gốc dự án: node peel-names.cjs
const fs = require("fs");
const read = (f) => fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
const items = [
  ["refine", "refine", "Erase & Restore", "Fix parts the AI missed"],
  ["editBackground", "edit-bg", "Background", "Change or blur the background"],
  ["exportMask", "mask", "Save mask", "Save a black-and-white cutout shape"],
  ["reveal", "reveal", "Open folder", "Show the saved file"],
  ["another", "reset", "New image", "Start with another photo"],
];
const out = {};
for (const lang of ["en", "id", "zh-CN"]) {
  const f = `src/locales/${lang}.json`;
  const data = JSON.parse(read(f));
  for (const [key, , name, tip] of items) {
    if (lang === "en") data.single[key] = name;
    data.single[`peelTip_${key}`] = tip;
  }
  out[f] = JSON.stringify(data, null, 2) + "\n";
}
let html = read("src/index.html");
for (const [key, id, , tip] of items) {
  const re = new RegExp(`<button id="single-${id}-btn"[^>]*>`);
  if (!re.test(html)) throw new Error(`Không tìm thấy nút single-${id}-btn`);
  html = html.replace(re, (tag) =>
    tag.replace(/\s(data-i18n-title|title)="[^"]*"/g, "")
      .replace(">", ` title="${tip}" data-i18n-title="single.peelTip_${key}">`));
}
const words = [["Ảnh nền</span>", "Background image</span>"], ["Tải ảnh lên", "Upload image"], ["Bỏ ảnh nền", "Remove image"], ["<label>Làm mờ ", "<label>Blur "]];
for (const [a, b] of words) html = html.replace(a, b);
out["src/index.html"] = html;
if (fs.existsSync("src/peel-backdrop.js"))
  out["src/peel-backdrop.js"] = read("src/peel-backdrop.js").replace('name: "Ảnh"', 'name: "Images"');
for (const [f, s] of Object.entries(out)) fs.writeFileSync(f, s);
console.log("Xong:", Object.keys(out).join(", "));
