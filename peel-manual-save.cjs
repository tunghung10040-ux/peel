// Chạy ở thư mục gốc dự án: node peel-manual-save.js
const fs = require("fs");
const out = {};
const read = (f) => (out[f] ??= fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n"));
function sub(f, a, b) {
  const s = read(f);
  if (!s.includes(a)) throw new Error(`Không tìm thấy trong ${f}: ${a}`);
  out[f] = s.replace(a, () => b);
}
const rs = "src-tauri/src/commands.rs", js = "src/main.js", html = "src/index.html";
if (read(html).includes("single-save-btn")) { console.log("Đã vá rồi."); process.exit(0); }

// Không ghi file khi tách nền
sub(rs, `    let output_path = output_path_for(&app, &input_path_buf, output_dir.as_deref(), "-nobg", &format)?;\n`,
  `    let _ = (output_dir, format); // Peel: chỉ lưu khi người dùng bấm Save\n`);
sub(rs, `        write_output(&after, &output_path, &format)?;\n        publish_to_gallery(&app, &output_path, &format);\n\n        {`, `        {`);
sub(rs, `            output_path: output_path.display().to_string(),\n            before_data_url,`, `            output_path: String::new(),\n            before_data_url,`);
sub(rs, `session.input_path, output_dir.as_deref(), "-refined"`, `session.input_path, output_dir.as_deref(), "-nobg"`);
sub(rs, `pictures.join("unbagrnd")`, `pictures.join("Peel")`);

// Nút Save
sub(html, `<button id="single-copy-btn"`, `<button id="single-save-btn" class="btn btn-secondary" type="button" data-i18n="common.save">Save</button>\n                <button id="single-copy-btn"`);
for (const [lang, word] of [["en", "Save"], ["id", "Simpan"], ["zh-CN", "保存"]])
  sub(`src/locales/${lang}.json`, `"common": {\n`, `"common": {\n    "save": "${word}",\n`);

sub(js, `    lastSingleOutputPath = result.outputPath;\n\n    singleLoading.hidden = true;`,
  `    lastSingleOutputPath = null;\n    singleRevealBtn.disabled = true;\n\n    singleLoading.hidden = true;`);
sub(js, `singleRevealBtn.addEventListener("click", () => {`,
  `$("single-save-btn").addEventListener("click", async () => {
  if (busy) return;
  setBusy(true);
  try {
    const path = await invoke("export_refine", { outputDir, exportFormat });
    lastSingleOutputPath = path;
    singleOutputPathEl.textContent = path;
    singleRevealBtn.disabled = false;
    setStatus("status.savedTo", { path });
    toastSaved(t("status.imageSaved"), path);
  } catch (err) {
    fail(err);
  } finally {
    setBusy(false);
  }
});

singleRevealBtn.addEventListener("click", () => {`);
sub(js, `      else if (hasResult) toastSaved(t("status.imageSaved"), lastSingleOutputPath);`,
  `      else if (hasResult) $("single-save-btn").click();`);
sub(js, `    lastSingleOutputPath = result.outputPath;\n    setStatus("status.savedTo"`, `    lastSingleOutputPath = result.outputPath;\n    singleRevealBtn.disabled = false;\n    setStatus("status.savedTo"`);

out["src/peel.css"] = read("src/peel.css") + `#single-save-btn { --i:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2'%3E%3Cpath d='M12 3v12M7 10l5 5 5-5M4 21h16'/%3E%3C/svg%3E"); order:8; margin-left:auto; }
#single-copy-btn { margin-left:0; }\n`;
for (const [f, s] of Object.entries(out)) fs.writeFileSync(f, s);
console.log("Xong:", Object.keys(out).join(", "));
