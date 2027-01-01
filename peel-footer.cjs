// Chạy ở thư mục gốc dự án: node peel-footer.cjs
const fs = require("fs");
const logo = "logo kaisa.png";
if (!fs.existsSync(logo)) throw new Error(`Không thấy file "${logo}" trong thư mục dự án`);
const html = "src/index.html", css = "src/peel.css";
let page = fs.readFileSync(html, "utf8").replace(/\r\n/g, "\n");
if (page.includes("peel-foot")) { console.log("Đã vá rồi."); process.exit(0); }
const footer = /(<span id="status-line"[^>]*>[^<]*<\/span>)(\s*)(<span id="resource-usage"[^>]*><\/span>)/;
if (!footer.test(page)) throw new Error("Không tìm thấy chân trang trong index.html");
page = page.replace(footer, (m, status, gap, usage) => `<div class="peel-foot">
          <div class="peel-foot-row">
            <span class="peel-bokkie"><img src="bokkie.png" alt="" />Bokkie</span>
            ${status}
          </div>
          ${usage}
        </div>`);
fs.copyFileSync(logo, "src/bokkie.png");
fs.writeFileSync(html, page);
fs.appendFileSync(css, `
/* Chân trang: Bokkie và trạng thái nằm bên phải, phía trên CPU/RAM */
.app-footer { justify-content:flex-end; }
.peel-foot { display:flex; flex-direction:column; align-items:flex-end; gap:4px; min-width:0; text-align:right; overflow-wrap:anywhere; }
.peel-foot-row { display:flex; align-items:center; justify-content:flex-end; gap:10px; }
.peel-bokkie { display:inline-flex; align-items:center; gap:5px; flex:none; color:#e3b341; font-weight:700; }
.peel-bokkie img { width:16px; height:16px; object-fit:contain; }
:root[data-theme="light"] .peel-bokkie { color:#9a7300; }
`);
console.log("Xong.");
