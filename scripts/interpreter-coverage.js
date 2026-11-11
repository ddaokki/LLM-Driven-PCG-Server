#!/usr/bin/env node
/**
 * scripts/interpreter-coverage.js
 * 규칙 기반 dialogue 해석기(dialogueInterpreter.js)가 라벨된 발화 코퍼스(test/fixtures/dialogue-corpus.json)를
 * 얼마나 맞게 해석하는지 측정하고 마크다운 보고서를 만든다. vLLM이 없을 때 이 해석기가 시연의 기본 경로라서
 * "어떤 표현을 못 알아듣는가"를 숫자로 남기는 것이 목적이다. 추가 의존성 없음.
 *
 *   node scripts/interpreter-coverage.js                       → docs/INTERPRETER-COVERAGE-2026-11-11.md
 *   node scripts/interpreter-coverage.js --out=path.md
 *   node scripts/interpreter-coverage.js --save-baseline       → 현재 요약을 test/fixtures/interpreter-coverage-baseline.json 에 저장(개선 "전" 스냅숏)
 *   node scripts/interpreter-coverage.js --json                → 요약 JSON만 stdout
 *
 * 집계 규칙
 *   - ambiguous: true 항목은 정확도 집계에서 제외하고 §7에 해석 결과만 나열한다.
 *   - 필드별 정확도는 expected에 그 필드가 있는 항목만 분모로 한다.
 *   - 항목 정확도(all) = expected의 모든 필드가 맞은 항목 비율.
 *   - 잡담(chatter)의 기대값은 기본값(forest/1) = "오탐 없음".
 */
const fs = require("node:fs");
const path = require("node:path");
const { interpretDialogue } = require("../dialogueInterpreter");
const { VALID_THEMES } = require("../lib/themes");

const ROOT = path.resolve(__dirname, "..");
const CORPUS_PATH = path.join(ROOT, "test", "fixtures", "dialogue-corpus.json");
const BASELINE_PATH = path.join(ROOT, "test", "fixtures", "interpreter-coverage-baseline.json");
const DEFAULT_OUT = path.join(ROOT, "docs", "INTERPRETER-COVERAGE-2026-11-11.md");

const FIELDS = ["theme", "combatCount", "pathShape", "pathWidth", "intensity", "areaSize"];
const FIELD_ENUM = {
  theme: VALID_THEMES,
  pathShape: ["straight", "normal", "winding"],
  pathWidth: ["narrow", "normal", "wide"],
  intensity: ["low", "mid", "high"],
  areaSize: ["small", "mid", "large"],
};
const CATEGORIES = ["direct", "numeral", "negation", "english", "typo-spacing", "metaphor", "compound", "chatter", "npc-context", "fields", "ambiguous"];

// 개선 내역(해석기 변경을 보고서에 남긴다. 코드 변경 시 함께 갱신)
const CHANGELOG = [
  "테마 동의어 추가: forest(수풀·산림·울창·rainforest·wooded·grove·forrest 오타), grassland(풀밭·벌판·초지·평야·목장·savanna·steppe·pasture), desert(사구·선인장·오아시스·황무지·모래폭풍·낙타·cactus·oasis·sand·arid·dessert 오타), snow(폭설·설경·눈사태·툰드라·얼어붙·눈송이·눈 오·눈이내·추운·겨울·winter·frost·blizzard). '나무/나뭇/tree', '풀/grass'는 약한 키워드(가중치 절반)",
  "테마 대조 처리: 키워드 바로 뒤의 '말고/대신/보다/싫/아니/제외/처럼/같은', 앞의 'not the/instead of/rather than'은 그 테마를 감점(음수). 양수 점수가 하나도 없으면 기본 테마",
  "테마 동점 처리: 같은 발화 안에서 뒤에 나온 키워드가 우선('숲 지나서 사막' → desert)",
  "부정문 확장: '전투는 싫어/안 하고/됐어/금지/넣지 마/피하', '싸우지 않', '몬스터·적 없는', 'without/avoid/don't want to fight/zero', 구두점 사이의 '전투..없이'. 분위기 말(평화·조용히·탐험만·peaceful)은 전투 수가 명시되지 않았을 때만 0('평화로운 숲에서 전투 3번'은 3)",
  "전투 단어 확장: 괴물·몹·습격·전쟁, foe·creature·beast·skirmish·ambush; '싸울/싸워/싸움'",
  "수사 확장: 단위 무리·판·회·라운드, 바로 뒤 조사(만·로·이면·정도·쯤), '제로/zero/none', 'twice/a couple/a pair/single/once'",
  "대화 맥락: 바로 앞 npc 발화에 전투 단어가 있고 player 답이 수사·부정만일 때('몇 번?' → '둘'/'3번'/'없이') 전투 수로 인정",
  "강도 동의어: 어렵·험난·boss → high, 쉽게 → low",
  "길 모양: '곧고'·'곧바로'를 곧은 길로. 이로써 시연 입력 ②('바위투성이 사막, 곧고 넓은 길, 전투 없이 탐험')의 경로가 5점(normal) → 3점(straight), 폭 966 → 973으로 바뀌었다(테마·전투 0·보정 1건·품질 0.97은 그대로). docs/final-presentation/demo-output.txt 재생성",
];

// ---------------------------------------------------------------- 코퍼스
function loadCorpus(p = CORPUS_PATH) {
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

function toDialogue(item) {
  if (Array.isArray(item.dialogue)) return item.dialogue;
  const d = [];
  if (typeof item.npc === "string") d.push({ speaker: "npc", text: item.npc });
  d.push({ speaker: "player", text: item.player });
  return d;
}

/** 스키마 검증. 문제 없으면 []. */
function validateCorpus(corpus) {
  const errs = [];
  if (!corpus || !Array.isArray(corpus.items)) return ["items 배열 없음"];
  const ids = new Set();
  corpus.items.forEach((it, i) => {
    const at = `items[${i}]${it && it.id ? ` (${it.id})` : ""}`;
    if (!it || typeof it !== "object") return errs.push(`${at}: 객체 아님`);
    if (typeof it.id !== "string" || !it.id) errs.push(`${at}: id 없음`);
    else if (ids.has(it.id)) errs.push(`${at}: id 중복`);
    else ids.add(it.id);
    if (it.source !== "authored") errs.push(`${at}: source는 "authored"여야 함`);
    if (!CATEGORIES.includes(it.category)) errs.push(`${at}: category 값 모름: ${it.category}`);
    const hasPlayer = typeof it.player === "string" && it.player.trim();
    const hasDialogue = Array.isArray(it.dialogue) && it.dialogue.length > 0;
    if (!hasPlayer && !hasDialogue) errs.push(`${at}: player 또는 dialogue 필요`);
    if (hasDialogue) {
      it.dialogue.forEach((m, j) => {
        if (!m || !["npc", "player"].includes(m.speaker) || typeof m.text !== "string" || !m.text.trim()) errs.push(`${at}: dialogue[${j}] 형식 오류`);
      });
    }
    if (it.npc !== undefined && typeof it.npc !== "string") errs.push(`${at}: npc는 문자열`);
    if (!it.expected || typeof it.expected !== "object") errs.push(`${at}: expected 없음`);
    else {
      for (const [k, v] of Object.entries(it.expected)) {
        if (!FIELDS.includes(k)) errs.push(`${at}: expected.${k} 모르는 필드`);
        else if (k === "combatCount") { if (!Number.isInteger(v) || v < 0 || v > 6) errs.push(`${at}: combatCount 0~6 정수`); }
        else if (!FIELD_ENUM[k].includes(v)) errs.push(`${at}: expected.${k}=${v} 허용값 아님`);
      }
      if (!it.ambiguous && Object.keys(it.expected).length === 0) errs.push(`${at}: ambiguous가 아니면 expected 필드 1개 이상`);
    }
    if (it.ambiguous !== undefined && typeof it.ambiguous !== "boolean") errs.push(`${at}: ambiguous는 boolean`);
    if (it.ambiguous && it.category !== "ambiguous") errs.push(`${at}: ambiguous 항목은 category "ambiguous"`);
    if (it.category === "ambiguous" && !it.ambiguous) errs.push(`${at}: category "ambiguous"면 ambiguous: true`);
    if (it.tags !== undefined && (!Array.isArray(it.tags) || it.tags.some((t) => typeof t !== "string"))) errs.push(`${at}: tags는 문자열 배열`);
  });
  return errs;
}

// ---------------------------------------------------------------- 평가
function evaluate(corpus, interpret = interpretDialogue) {
  const rows = corpus.items.map((it) => {
    const dialogue = toDialogue(it);
    const actual = interpret(dialogue);
    const wrong = [];
    for (const f of Object.keys(it.expected || {})) if (actual[f] !== it.expected[f]) wrong.push(f);
    return { id: it.id, category: it.category, tags: it.tags || [], ambiguous: !!it.ambiguous, note: it.note, dialogue, expected: it.expected || {}, actual: pick(actual, FIELDS), wrong };
  });
  const scored = rows.filter((r) => !r.ambiguous);

  const fields = {};
  for (const f of FIELDS) {
    const rel = scored.filter((r) => f in r.expected);
    const correct = rel.filter((r) => !r.wrong.includes(f)).length;
    fields[f] = { n: rel.length, correct, acc: pct(correct, rel.length) };
  }
  const allOk = scored.filter((r) => r.wrong.length === 0).length;

  const byCategory = {};
  for (const c of CATEGORIES) {
    const rel = scored.filter((r) => r.category === c);
    if (!rel.length) continue;
    const t = rel.filter((r) => "theme" in r.expected), cc = rel.filter((r) => "combatCount" in r.expected);
    byCategory[c] = {
      n: rel.length,
      theme: { n: t.length, correct: t.filter((r) => !r.wrong.includes("theme")).length },
      combatCount: { n: cc.length, correct: cc.filter((r) => !r.wrong.includes("combatCount")).length },
      all: { n: rel.length, correct: rel.filter((r) => r.wrong.length === 0).length },
    };
    for (const k of ["theme", "combatCount", "all"]) byCategory[c][k].acc = pct(byCategory[c][k].correct, byCategory[c][k].n);
  }

  const confusion = { theme: {}, combatCount: {} };
  for (const r of scored) {
    if ("theme" in r.expected) bump(confusion.theme, r.expected.theme, r.actual.theme);
    if ("combatCount" in r.expected) bump(confusion.combatCount, r.expected.combatCount, r.actual.combatCount);
  }

  // 틀린 유형(태그/카테고리) 집계: 가장 많이 틀린 표현 유형을 보고용으로
  const wrongByType = {};
  for (const r of scored) {
    if (!r.wrong.length) continue;
    for (const t of [r.category, ...r.tags]) wrongByType[t] = (wrongByType[t] || 0) + 1;
  }

  return {
    summary: {
      total: rows.length, scored: scored.length, ambiguous: rows.length - scored.length,
      fields, all: { n: scored.length, correct: allOk, acc: pct(allOk, scored.length) },
      byCategory, confusion, wrongByType,
    },
    rows,
  };
}

function pick(o, keys) { const r = {}; for (const k of keys) r[k] = o[k]; return r; }
function pct(a, b) { return b ? Math.round((a / b) * 1000) / 10 : null; }
function bump(m, e, a) { const k = String(e); m[k] = m[k] || {}; m[k][String(a)] = (m[k][String(a)] || 0) + 1; }

// ---------------------------------------------------------------- 마크다운
function fmtAcc(x) { return x && x.n ? `${x.correct}/${x.n} (${x.acc}%)` : "-"; }
function esc(s) { return String(s).replace(/\|/g, "\\|").replace(/\n/g, "⏎"); }
function dlgText(d) { return d.map((m) => `${m.speaker === "player" ? "P" : "N"}: ${m.text}`).join(" / "); }
function fmtExp(e) { return Object.entries(e).map(([k, v]) => `${k}=${v}`).join(", ") || "-"; }
function fmtAct(r) { return Object.keys(r.expected).map((k) => `${k}=${r.actual[k]}`).join(", ") || Object.entries(r.actual).filter(([k]) => ["theme", "combatCount"].includes(k)).map(([k, v]) => `${k}=${v}`).join(", "); }

function renderMarkdown(result, baseline, meta) {
  const { summary: s, rows } = result;
  const b = baseline && baseline.summary ? baseline.summary : null;
  const md = [];
  md.push("# 규칙 기반 dialogue 해석기 커버리지 — 2026-11-11");
  md.push("");
  md.push(`생성: ${meta.stamp} · 대상 커밋: \`${meta.commit}\` (${meta.branch}) · 생성 명령: \`node scripts/interpreter-coverage.js\``);
  md.push("");
  md.push("## 1. 목적");
  md.push("");
  md.push("vLLM 서버가 없을 때 `/generate-zone`은 규칙 기반 해석기(`dialogueInterpreter.js`)로 플레이어 발화에서 테마·전투 수·길 모양·강도를 뽑는다. 12-03 시연의 기본 경로가 이 해석기이므로, 라벨된 발화 코퍼스로 \"어떤 표현을 알아듣고 어떤 표현을 놓치는가\"를 측정해 숫자로 남긴다.");
  md.push("");
  md.push("## 2. 방법");
  md.push("");
  md.push(`- 코퍼스: \`test/fixtures/dialogue-corpus.json\` ${s.total}건(사람이 작성, \`source: "authored"\`). 테마 4종(forest/grassland/desert/snow) × 전투 수 0~3(일부 4~5) × 표현 변형: 직접 지시, 수사 변형(두 번/2번/둘/two), 부정문, 영어·혼용, 오타·띄어쓰기, 비유, 복합('숲 말고 사막'), 무관한 잡담, npc 질문 맥락, 길/강도/크기 필드.`);
  md.push(`- 기대값은 사람이 읽기에 명백한 것만 적었다. 애매한 ${s.ambiguous}건은 \`ambiguous: true\`로 두고 정확도 집계에서 제외했다(§7에 해석 결과만 기록). 집계 대상 ${s.scored}건.`);
  md.push("- 전투 언급이 없는 발화의 전투 수 기대값은 코드 기본값 1(= 수를 지어내지 않는다). 잡담의 기대값은 기본값(forest/1) = 오탐 없음.");
  md.push("- 필드별 정확도의 분모는 기대값에 그 필드가 있는 항목 수. 항목 정확도(all)는 기대값의 모든 필드가 맞은 비율.");
  md.push(`- 재실행: \`node scripts/interpreter-coverage.js\`. 하한 테스트: \`test/interpreterCoverage.test.js\`(COV-xx).`);
  md.push("");
  md.push("## 3. 결과 요약 (개선 전 → 후)");
  md.push("");
  md.push("| 지표 | 개선 전 | 개선 후 |");
  md.push("|---|---|---|");
  const row = (label, get) => md.push(`| ${label} | ${b ? fmtAcc(get(b)) : "(기준선 없음)"} | ${fmtAcc(get(s))} |`);
  row("테마 정확도", (x) => x.fields.theme);
  row("전투 수 정확도", (x) => x.fields.combatCount);
  row("길 모양(pathShape)", (x) => x.fields.pathShape);
  row("길 폭(pathWidth)", (x) => x.fields.pathWidth);
  row("강도(intensity)", (x) => x.fields.intensity);
  row("구역 크기(areaSize)", (x) => x.fields.areaSize);
  row("항목 전체 일치(all)", (x) => x.all);
  md.push("");
  if (b) md.push(`개선 전 기준선: \`${path.relative(ROOT, BASELINE_PATH).replace(/\\/g, "/")}\`(커밋 \`${baseline.commit || "?"}\`, ${baseline.stamp || "?"}). 같은 코퍼스를 개선 전 해석기에 돌린 요약 스냅숏이다.`);
  md.push("");
  md.push("## 4. 카테고리별 정확도 (개선 후)");
  md.push("");
  md.push("| 카테고리 | 항목 | 테마 | 전투 수 | 전체 일치 | 개선 전 전체 일치 |");
  md.push("|---|---|---|---|---|---|");
  for (const [c, v] of Object.entries(s.byCategory)) {
    const bc = b && b.byCategory && b.byCategory[c];
    md.push(`| ${c} | ${v.n} | ${fmtAcc(v.theme)} | ${fmtAcc(v.combatCount)} | ${fmtAcc(v.all)} | ${bc ? fmtAcc(bc.all) : "-"} |`);
  }
  md.push("");
  md.push("## 5. 혼동 행렬 (개선 후)");
  md.push("");
  md.push("### 5.1 테마 (행 = 기대, 열 = 해석)");
  md.push("");
  md.push(`| 기대 \\ 해석 | ${VALID_THEMES.join(" | ")} |`);
  md.push(`|---|${VALID_THEMES.map(() => "---").join("|")}|`);
  for (const e of VALID_THEMES) md.push(`| **${e}** | ${VALID_THEMES.map((a) => cell(s.confusion.theme, e, a)).join(" | ")} |`);
  md.push("");
  md.push("### 5.2 전투 수 (행 = 기대, 열 = 해석)");
  md.push("");
  const cvals = [...new Set([...Object.keys(s.confusion.combatCount), ...Object.values(s.confusion.combatCount).flatMap((m) => Object.keys(m))])].map(Number).sort((x, y) => x - y);
  md.push(`| 기대 \\ 해석 | ${cvals.join(" | ")} |`);
  md.push(`|---|${cvals.map(() => "---").join("|")}|`);
  for (const e of Object.keys(s.confusion.combatCount).map(Number).sort((x, y) => x - y)) md.push(`| **${e}** | ${cvals.map((a) => cell(s.confusion.combatCount, e, a)).join(" | ")} |`);
  md.push("");
  md.push("## 6. 틀린 항목 (개선 후)");
  md.push("");
  const wrong = rows.filter((r) => !r.ambiguous && r.wrong.length);
  const types = Object.entries(s.wrongByType).sort((x, y) => y[1] - x[1]).slice(0, 8);
  md.push(`${wrong.length}건. 틀린 항목에 가장 많이 붙은 카테고리/태그: ${types.map(([t, n]) => `${t}(${n})`).join(", ") || "-"}.`);
  md.push("");
  if (wrong.length) {
    md.push("| ID | 분류 | 발화 | 기대 | 해석 | 비고 |");
    md.push("|---|---|---|---|---|---|");
    for (const r of wrong) md.push(`| ${r.id} | ${r.category}${r.tags.length ? ` (${r.tags.join(", ")})` : ""} | ${esc(dlgText(r.dialogue))} | ${esc(fmtExp(r.expected))} | ${esc(fmtAct(r))} | ${esc(r.note || "")} |`);
    md.push("");
  }
  md.push("## 7. 애매한 항목(집계 제외)의 해석 결과");
  md.push("");
  md.push("| ID | 발화 | 해석 | 왜 애매한가 |");
  md.push("|---|---|---|---|");
  for (const r of rows.filter((r) => r.ambiguous)) md.push(`| ${r.id} | ${esc(dlgText(r.dialogue))} | theme=${r.actual.theme}, combatCount=${r.actual.combatCount} | ${esc(r.note || "")} |`);
  md.push("");
  md.push("## 8. 해석기 개선 내역");
  md.push("");
  md.push("멱등성·결정성(같은 dialogue → 같은 intent → 같은 seed → 같은 Zone)은 유지한다. 모든 변경은 텍스트만 보는 순수 함수이며 기존 테스트(RULE-01~15, BE-T13/T14)를 그대로 통과한다.");
  md.push("");
  for (const c of CHANGELOG) md.push(`- ${c}`);
  md.push("");
  md.push("## 9. 한계와 다음 단계");
  md.push("");
  md.push("- **개선 후 수치는 표본 내(in-sample) 값이다.** 코퍼스와 해석기 수정을 같은 사람이 같은 날 했고, §6의 틀린 항목을 보고 키워드를 넣었으므로 개선 후 정확도는 상한에 가깝다. 보지 않은 발화에 대한 정확도는 이보다 낮다고 보는 것이 맞다. 발표에서는 \"코퍼스 266건 기준\"이라고 범위를 붙여 말한다.");
  md.push("- 코퍼스는 백엔드 담당이 작성한 것이라 실제 플레이어 분포와 다를 수 있다. 시연·테스트 플레이에서 수집한 발화를 `source: \"collected\"`로 추가하면 같은 스크립트로 재측정된다.");
  md.push("- 규칙 기반이라 비유('하얗게 얼어버린 땅'), 동음이의(눈/눈), 범위('1~2번'), 이중 부정은 원리적으로 어렵다. 이 영역이 vLLM 경로가 맡아야 할 몫이고, 그 경계를 이 문서의 §6·§7이 보여준다.");
  md.push("- 테마 4종·전투 수 외의 필드(길 모양/폭/강도/크기)는 코퍼스 표본이 적어 정확도의 신뢰 구간이 넓다.");
  md.push("");
  return md.join("\n");
}
function cell(m, e, a) { const v = (m[String(e)] || {})[String(a)] || 0; return v ? (String(e) === String(a) ? `**${v}**` : String(v)) : "·"; }

// ---------------------------------------------------------------- CLI
function gitInfo() {
  const { spawnSync } = require("node:child_process");
  const g = (args) => { const r = spawnSync("git", args, { cwd: ROOT, encoding: "utf8" }); return r.status === 0 ? r.stdout.trim() : "n/a"; };
  return { commit: g(["rev-parse", "--short", "HEAD"]), branch: g(["rev-parse", "--abbrev-ref", "HEAD"]) };
}
function stamp() {
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} (로컬)`;
}
function argValue(name) {
  const a = process.argv.find((x) => x === `--${name}` || x.startsWith(`--${name}=`));
  if (!a) return undefined;
  return a.includes("=") ? a.split("=").slice(1).join("=") : true;
}

function main() {
  const corpus = loadCorpus();
  const errs = validateCorpus(corpus);
  if (errs.length) { console.error("코퍼스 스키마 오류:\n  " + errs.join("\n  ")); process.exit(2); }
  const result = evaluate(corpus);
  const git = gitInfo();
  if (argValue("json")) { console.log(JSON.stringify(result.summary, null, 2)); return; }
  if (argValue("save-baseline")) {
    fs.writeFileSync(BASELINE_PATH, JSON.stringify({ commit: git.commit, stamp: stamp(), summary: result.summary }, null, 2) + "\n", "utf8");
    console.log(`baseline → ${path.relative(ROOT, BASELINE_PATH)}`);
  }
  const baseline = fs.existsSync(BASELINE_PATH) ? JSON.parse(fs.readFileSync(BASELINE_PATH, "utf8")) : null;
  const out = typeof argValue("out") === "string" ? path.resolve(ROOT, argValue("out")) : DEFAULT_OUT;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, renderMarkdown(result, baseline, { ...git, stamp: stamp() }), "utf8");
  const s = result.summary;
  console.log(`md → ${path.relative(ROOT, out)} | 집계 ${s.scored}/${s.total} | theme ${fmtAcc(s.fields.theme)} | combat ${fmtAcc(s.fields.combatCount)} | all ${fmtAcc(s.all)}`);
}

module.exports = { loadCorpus, validateCorpus, evaluate, toDialogue, renderMarkdown, FIELDS, CATEGORIES, CORPUS_PATH, BASELINE_PATH };
if (require.main === module) main();
