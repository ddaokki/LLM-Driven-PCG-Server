// BACKEND-SCRIPT.md → 발표자용 대본 HTML(슬라이드 이미지 + 대본). PDF는 Edge --print-to-pdf로 만든다.
// 사용: node docs/slides/tools/build-script-doc.js → docs/slides/backend-script.html
const fs = require("fs");
const path = require("path");
const dir = path.join(__dirname, "..");
const md = fs.readFileSync(path.join(dir, "BACKEND-SCRIPT.md"), "utf8").split(String.fromCharCode(13)).join("");
const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const sections = md.split(/\n## /).slice(1).map((sec) => {
  const [head, ...rest] = sec.split("\n");
  const m = head.match(/^(\d+)\.\s*(.+)$/);
  const paras = rest.join("\n").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return { n: m[1], title: m[2], paras };
});
const img = (n) => "data:image/png;base64," + fs.readFileSync(path.join(dir, `backend-${n}.png`)).toString("base64");
const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>백엔드 파트 발표 대본</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@400;500;700;800&display=swap">
<style>
@page { size: A4; margin: 16mm 15mm; }
* { box-sizing: border-box; }
body { font-family: "Noto Sans KR", "Malgun Gothic", sans-serif; color: #1b2440; max-width: 820px; margin: 32px auto; padding: 0 20px; line-height: 1.75; }
header { border-bottom: 3px solid #1f4fd6; padding-bottom: 12px; margin-bottom: 8px; }
h1 { font-size: 26px; margin: 0 0 6px; }
.meta { color: #5d6a86; font-size: 14px; }
section { page-break-inside: avoid; break-inside: avoid; margin-top: 26px; }
section + section { page-break-before: always; break-before: page; }
h2 { font-size: 20px; margin: 0 0 10px; display: flex; align-items: center; gap: 10px; }
h2 .n { width: 30px; height: 30px; border-radius: 50%; background: #1f4fd6; color: #fff; font-size: 15px; display: inline-flex; align-items: center; justify-content: center; }
img { width: 100%; border: 1px solid #d6deee; border-radius: 8px; margin-bottom: 12px; }
p { font-size: 16.5px; margin: 0 0 12px; }
.time { color: #5d6a86; font-size: 13px; font-weight: 500; margin-left: auto; }
</style></head><body>
<header><h1>백엔드 파트 발표 대본</h1><div class="meta">LLM-Driven PCG · 백엔드 모듈 슬라이드 ${sections.length}장 · 장당 약 1분</div></header>
${sections.map((s) => `<section><h2><span class="n">${s.n}</span>${esc(s.title)}<span class="time">약 1분</span></h2>
<img src="${img(s.n)}" alt="슬라이드 ${s.n}">
${s.paras.map((p) => `<p>${esc(p)}</p>`).join("\n")}</section>`).join("\n")}
</body></html>`;
fs.writeFileSync(path.join(dir, "backend-script.html"), html);
console.log("wrote backend-script.html", sections.length, "sections");
