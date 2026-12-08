// 백엔드 발표 슬라이드 본문 이미지 4장(HTML) 생성. Canva 슬라이드에서 제목은 Canva 텍스트, 본문은 이 이미지.
// 사용: node docs/slides/tools/build-backend-slides.js  → docs/slides/backend-1~4.html
// PNG: msedge --headless=new --window-size=1760,560 --screenshot=... file:///.../backend-N.html
const fs = require("fs");
const path = require("path");
const ex = require("../correction-example.json");

const OUT = path.join(__dirname, "..");
const CSS = `
:root { --blue:#1f4fd6; --soft:#eef3fb; --ink:#1b2440; --muted:#5d6a86; --line:#d6deee; --green:#1f8a4c; --red:#d4453b; --amber:#c28a00; --card:#f8fafd; }
* { box-sizing:border-box; margin:0; padding:0; }
html,body { width:1760px; height:560px; background:#fff; font-family:"Noto Sans KR","Malgun Gothic",sans-serif; color:var(--ink); }
.wrap { width:1760px; height:560px; padding:10px 20px; display:flex; flex-direction:column; gap:16px; }
.sub { font-size:25px; color:var(--muted); font-weight:500; border-bottom:2px solid var(--line); padding-bottom:12px; }
b { font-weight:800; }
.tag { font-size:18px; font-weight:700; color:#fff; background:var(--blue); border-radius:9px; padding:3px 11px; margin-left:10px; vertical-align:middle; }
.tag.g { background:var(--green); } .tag.a { background:var(--amber); }
ul { list-style:none; } li { position:relative; padding-left:26px; line-height:1.38; }
li::before { content:"•"; position:absolute; left:6px; color:var(--blue); font-weight:800; }
code { font-family:Consolas,monospace; font-size:0.92em; background:#e8eefb; border-radius:6px; padding:0 6px; }
`;

function page(body, extraCss = "") {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@400;500;700;800&display=swap">
<style>${CSS}${extraCss}</style></head><body><div class="wrap">${body}</div></body></html>`;
}

// 1) 파이프라인 개요
const s1 = page(`
<div class="sub">대화를 받아 Zone 후보를 만들고, 보정·검증을 거쳐 Unreal이 바로 생성할 수 있는 Zone JSON으로 돌려준다</div>
<div class="steps">
  <div class="card"><div class="num">01</div><h3>Dialogue 입력</h3><div class="d">NPC 질문 + 플레이어 답변</div><div class="t">Unreal → Backend</div></div>
  <div class="arrow">➜</div>
  <div class="card"><div class="num">02</div><h3>대화 해석</h3><div class="d">vLLM + JSON Schema</div><div class="t">실패 시 규칙 기반 해석기</div></div>
  <div class="arrow">➜</div>
  <div class="card"><div class="num">03</div><h3>보정·검증</h3><div class="d">테마·밀도·경로·분기·구역</div><div class="t">결정적 · 멱등</div></div>
  <div class="arrow">➜</div>
  <div class="card"><div class="num">04</div><h3>Unreal 생성</h3><div class="d">경로·구역 → PCG 월드</div><div class="t">Backend → Unreal</div></div>
</div>
<div class="bottom">
  <div class="panel"><h4>통합 연동 · 최종 시연 <span class="tag g">완료</span></h4><ul>
    <li>NPC 대화 → vLLM → <b>백엔드 보정</b> → Unreal 플레이 → 로비 복귀</li>
    <li>보정을 켠 상태로 시연, 응답은 봉투 없이 <b>Zone JSON 그대로</b></li></ul></div>
  <div class="gap"></div>
  <div class="panel soft"><h4>장애가 나도 항상 유효한 Zone <span class="tag">설계</span></h4><ul>
    <li>LLM 실패·<b>30초</b> 초과 → 규칙 기반 해석기로 대체</li>
    <li>Redis 연결이 끊겨도 생성 · <code>?debug=1</code>로 보정 내역 확인</li>
    <li>백엔드 처리 시간 p95 <b>1ms 미만</b> → 응답 시간은 대부분 LLM 생성 시간</li></ul></div>
</div>`, `
.steps { display:flex; align-items:stretch; }
.card { flex:1; border:2px solid var(--line); background:var(--card); border-radius:20px; padding:18px 26px; display:flex; flex-direction:column; gap:6px; }
.num { width:48px; height:48px; border-radius:50%; background:#dde7fb; color:var(--blue); font-weight:800; font-size:21px; display:flex; align-items:center; justify-content:center; }
.card h3 { font-size:31px; font-weight:800; } .card .d { font-size:23px; } .card .t { font-size:21px; color:var(--blue); font-weight:700; margin-top:4px; }
.arrow { width:60px; display:flex; align-items:center; justify-content:center; color:var(--blue); font-size:40px; font-weight:800; }
.bottom { display:flex; flex:1; } .gap { width:24px; }
.panel { flex:1; border:2px solid var(--line); border-radius:20px; padding:20px 28px; background:var(--card); }
.panel.soft { background:var(--soft); } .panel h4 { font-size:26px; font-weight:800; margin-bottom:12px; }
.panel li { font-size:23px; margin-bottom:8px; }`);

// 2) 대화 해석
const s2 = page(`
<div class="sub">대화에서 테마·밀도·길 모양·전투 수·강도를 뽑아 Zone 후보를 만든다 — LLM이 기본, 규칙 기반 해석기가 대체 경로</div>
<div class="cols">
  <div class="col"><h4>① vLLM 해석 <span class="tag">기본 경로</span></h4><ul>
    <li><b>JSON Schema 강제</b>: theme 4종 · 밀도 3종 · main_path · branch_paths(≤2) · combat_count · areas(spawn/combat/goal/danger)</li>
    <li><code>combat_count</code>를 areas보다 앞에 두어 <b>전투 수를 먼저 확정</b></li>
    <li>프롬프트 규칙: player 발화 우선, 이전 배경과 연속성 유지, 넓은 길 ≥900cm · 좁은 길 ≤400cm, 전투 강도 0.3~0.9</li>
    <li>호출 인자: thinking 끔 · 최대 1,800토큰 · 대기 제한 30초</li></ul></div>
  <div class="col"><h4>② 규칙 기반 해석기 <span class="tag a">대체 경로</span></h4><ul>
    <li>테마 키워드(숲·정글 / 초원·들판 / 사막·모래 / 설원·얼음), <b>player 발화 가중치 2배</b></li>
    <li>표현 → 값: “빽빽” 나무 +0.3 · “바위” 바위 +0.3 · “메마른” 풀 −0.3</li>
    <li>길: 구불구불 → 점 8개, 곧은 길 → 3개 · 넓은 길 1,000cm, 좁은 길 300cm</li>
    <li>전투 수: “전투 3번”, “세 번”(전투 단어 근처만) · “전투 없이” → 0 · 최대 6</li>
    <li>대화 266건 측정: <b>테마 98.8% · 전투 수 100%</b> 일치</li></ul></div>
</div>
<div class="band">Redis: 사용자별 <b>이전 배경과 최근 대화</b>를 저장해 다음 요청의 맥락으로 사용 · 규칙 기반 해석기는 같은 대화에 같은 후보(<code>seed</code>로 변형)</div>`, `
.cols { display:flex; gap:24px; flex:1; }
.col { flex:1; border:2px solid var(--line); border-radius:20px; padding:18px 26px; background:var(--card); }
.col:last-child { background:var(--soft); }
.col h4 { font-size:27px; font-weight:800; margin-bottom:10px; } .col li { font-size:21.5px; margin-bottom:7px; }
.band { font-size:22px; background:#f3f6fb; border-left:6px solid var(--blue); border-radius:10px; padding:10px 18px; }`);

// 3) 보정·검증 규칙
const tiles = [
  ["테마", "4종만 허용 · 목록 밖이면 <b>밀도 분포로 추정</b>, 판단 불가 시 숲"],
  ["환경 밀도", "테마별 범위로 제한 · 세 밀도 <b>합 ≤ 1.8</b>(넘으면 비율 유지 축소)"],
  ["주 경로", "점 2~12 · 여백 0.03 · 0.02 미만 점 병합 · <b>2-opt 교차 제거</b> · 25° 미만 급회전 완화"],
  ["경로 길이·폭", "시작~끝 직선거리 <b>≥ 0.45</b> · 폭 100~1,500cm(기본 500)"],
  ["분기 경로", "최대 2개 · 시작점을 주 경로 위로 · 길이 0.1 미만 등 <b>못 고치면 제거</b>"],
  ["구역 값", "유형 4종 · 반지름 0.01~0.30 · detail 0~1 · 중심 없으면 경로 위 배치"],
  ["구역 구성", "spawn·goal <b>각 1개</b>, 경로 양 끝 · combat = 요청 수 · 전체 ≤ 8"],
  ["간격·겹침", "<b>호길이 진행도</b> 순 정렬 · 간격 ≥ 0.06 · 원 여유 0.01 · 경로까지 ≤ 0.12"],
  ["전투 강도", "값 집합은 유지하고 <b>진행 방향으로 오름차순</b> 재배열"],
];
const s3 = page(`
<div class="sub">LLM 출력이 형식만 맞고 플레이할 수 없는 경우(교차하는 길, 겹친 구역, 먼 전투 구역)를 9단계로 고친다</div>
<div class="grid">${tiles.map(([h, d], i) => `<div class="tile"><div class="h"><span class="n">${i + 1}</span>${h}</div><div class="d">${d}</div></div>`).join("")}</div>
<div class="band"><b>결정적</b>(난수 없음) · <b>멱등</b>(보정 결과를 다시 넣으면 보정 0건) · 경계보다 0.001 안쪽으로 옮긴 뒤 4자리 반올림 · 모든 보정을 <b>단계·전후 값·사유</b>로 기록</div>`, `
.grid { display:grid; grid-template-columns:repeat(3,1fr); gap:12px 16px; flex:1; }
.tile { border:2px solid var(--line); border-radius:16px; padding:12px 18px; background:var(--card); }
.tile .h { font-size:23px; font-weight:800; margin-bottom:4px; display:flex; align-items:center; gap:10px; }
.tile .n { width:32px; height:32px; border-radius:50%; background:#dde7fb; color:var(--blue); font-size:17px; display:inline-flex; align-items:center; justify-content:center; }
.tile .d { font-size:19.5px; line-height:1.35; }
.band { font-size:21px; background:#f3f6fb; border-left:6px solid var(--blue); border-radius:10px; padding:9px 18px; }`);

// 4) 보정 예시 + 검증 결과
const COLORS = { spawn: "#1f8a4c", combat: "#d4453b", goal: "#1f4fd6", danger: "#c28a00" };
function map(z, title) {
  const S = 300, P = 30, D0 = -0.05, D1 = 1.25; // 맵 밖 점도 보이도록 여유
  const sx = (x) => P + ((x - D0) / (D1 - D0)) * S, sy = (y) => P + ((y - D0) / (D1 - D0)) * S;
  const k = S / (D1 - D0);
  const pts = z.main_path.normalized_points.map((p) => `${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(" ");
  const circles = z.areas.map((a) => `<circle cx="${sx(a.normalized_center.x)}" cy="${sy(a.normalized_center.y)}" r="${(a.normalized_radius * k).toFixed(1)}" fill="${COLORS[a.area_type]}" fill-opacity="0.22" stroke="${COLORS[a.area_type]}" stroke-width="2.5"/>`).join("");
  return `<div class="map"><div class="mt">${title}</div><svg width="${S + 2 * P}" height="${S + 2 * P}">
<rect x="${sx(0)}" y="${sy(0)}" width="${k}" height="${k}" fill="#fbfcfe" stroke="#9aa7c2" stroke-width="2" stroke-dasharray="6 4"/>
${circles}<polyline points="${pts}" fill="none" stroke="#1b2440" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>
${z.main_path.normalized_points.map((p) => `<circle cx="${sx(p.x)}" cy="${sy(p.y)}" r="5" fill="#1b2440"/>`).join("")}</svg></div>`;
}
const before = { ...ex.before, areas: ex.before.areas };
const s4 = page(`
<div class="sub">일부러 망가뜨린 LLM 출력을 넣었을 때 — 보정 ${ex.corrections}건 후 규칙 위반 0건, 다시 넣으면 보정 0건</div>
<div class="row">
  ${map(before, "보정 전: 교차하는 길 · 맵 밖 점 · spawn 없음")}
  <div class="arrow">➜</div>
  ${map(ex.after, "보정 후: Unreal이 바로 생성 가능")}
  <div class="side">
    <div class="box"><h4>이 예시에서 고친 것</h4><ul>
      <li>테마 <code>volcano</code> → 밀도로 추정해 <b>forest</b></li>
      <li>밀도 합 2.65 → 범위 제한 후 <b>1.8</b>로 비율 축소</li>
      <li>길 폭 3,000 → <b>1,500cm</b> · 맵 밖 점 이동 · 중복점 병합 · <b>2-opt로 교차 해소</b></li>
      <li>spawn 추가 · goal을 경로 끝으로 · 길에서 먼 전투 구역을 경로 쪽으로 이동</li></ul></div>
    <div class="box soft"><h4>검증 결과</h4><ul>
      <li>자동 테스트 <b>117건 전체 통과</b></li>
      <li>무작위 입력 2,000건: 모든 응답이 규칙과 Unreal 파서 통과</li>
      <li>손상 입력 18,000건: 48건만 0.02 이하 겹침 잔존</li>
      <li>처리 시간: 보정 p95 <b>0.18ms</b> · 요청 전체 p95 <b>0.96ms</b>(규칙 기반 경로)</li></ul></div>
  </div>
</div>
<div class="legend"><span style="color:${COLORS.spawn}">● spawn</span><span style="color:${COLORS.combat}">● combat</span><span style="color:${COLORS.goal}">● goal</span><span>— 주 경로</span><span>┅ 맵 경계</span></div>`, `
.row { display:flex; align-items:flex-start; gap:6px; }
.map { display:flex; flex-direction:column; align-items:center; } .mt { font-size:19px; font-weight:700; color:var(--muted); }
.arrow { align-self:center; color:var(--blue); font-size:40px; font-weight:800; padding:0 4px; }
.side { flex:1; display:flex; flex-direction:column; gap:10px; margin-left:14px; }
.box { border:2px solid var(--line); border-radius:16px; padding:10px 20px; background:var(--card); }
.box.soft { background:var(--soft); } .box h4 { font-size:22px; font-weight:800; margin-bottom:4px; } .box li { font-size:19px; margin-bottom:3px; }
.legend { display:flex; gap:28px; font-size:18px; font-weight:700; color:var(--muted); margin-top:-6px; padding-left:40px; }`);

[s1, s2, s3, s4].forEach((html, i) => fs.writeFileSync(path.join(OUT, `backend-${i + 1}.html`), html));
console.log("wrote backend-1..4.html");
