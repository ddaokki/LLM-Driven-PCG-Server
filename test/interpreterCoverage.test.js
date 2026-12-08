/**
 * test/interpreterCoverage.test.js — 규칙 기반 해석기 커버리지 하한 (COV-xx)
 * 코퍼스(test/fixtures/dialogue-corpus.json)를 해석기에 돌려 docs/INTERPRETER-COVERAGE-2026-11-11.md 에 적은
 * 정확도 이상인지 고정한다. 키워드 표를 바꿔 정확도가 떨어지면 여기서 잡힌다. 하한을 올릴 때는 문서도 같이 갱신.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { loadCorpus, validateCorpus, evaluate, toDialogue, CORPUS_PATH, BASELINE_PATH } = require("../scripts/interpreter-coverage");
const { interpretDialogue } = require("../dialogueInterpreter");

// 문서(§3)에 적은 개선 후 값. 하한은 문서 값에서 조금 내려 잡아 코퍼스 1~2건 추가로 흔들리지 않게 한다.
const FLOOR = { theme: 97.0, combatCount: 99.0, all: 97.0, chatterAll: 100 };
const MIN_ITEMS = 200;

const corpus = loadCorpus(CORPUS_PATH);
const result = evaluate(corpus);
const s = result.summary;

test("COV-01 코퍼스 스키마: 200건 이상, id 유일, source authored, expected 필드/값 허용 범위", () => {
  assert.deepEqual(validateCorpus(corpus), []);
  assert.ok(corpus.items.length >= MIN_ITEMS, `items=${corpus.items.length}`);
  assert.ok(s.scored >= MIN_ITEMS, `집계 대상=${s.scored}`);
  // 테마 4종이 모두 기대값에 등장
  const themes = new Set(corpus.items.map((it) => it.expected && it.expected.theme).filter(Boolean));
  assert.deepEqual([...themes].sort(), ["desert", "forest", "grassland", "snow"]);
  // 전투 수 0~3이 모두 기대값에 등장
  const counts = new Set(corpus.items.map((it) => it.expected && it.expected.combatCount).filter((v) => Number.isInteger(v)));
  for (const n of [0, 1, 2, 3]) assert.ok(counts.has(n), `combatCount ${n} 없음`);
});

test("COV-02 테마 정확도 하한", () => {
  assert.ok(s.fields.theme.acc >= FLOOR.theme, `theme ${s.fields.theme.acc}% < ${FLOOR.theme}% — 틀린 항목: ${wrongIds("theme")}`);
});

test("COV-03 전투 수 정확도 하한", () => {
  assert.ok(s.fields.combatCount.acc >= FLOOR.combatCount, `combatCount ${s.fields.combatCount.acc}% < ${FLOOR.combatCount}% — 틀린 항목: ${wrongIds("combatCount")}`);
});

test("COV-04 항목 전체 일치 하한, 잡담은 오탐 0 (기본값 forest/1 유지)", () => {
  assert.ok(s.all.acc >= FLOOR.all, `all ${s.all.acc}% < ${FLOOR.all}% — 틀린 항목: ${wrongIds()}`);
  assert.equal(s.byCategory.chatter.all.acc, FLOOR.chatterAll, `chatter 오탐: ${wrongIds(null, "chatter")}`);
});

test("COV-05 결정성: 코퍼스 전체를 두 번 해석해도 intent 동일, 코퍼스 순서를 바꿔도 각 항목 결과 동일", () => {
  const first = corpus.items.map((it) => interpretDialogue(toDialogue(it)));
  const second = corpus.items.map((it) => interpretDialogue(toDialogue(it)));
  assert.deepEqual(first, second);
  const reversed = [...corpus.items].reverse().map((it) => interpretDialogue(toDialogue(it))).reverse();
  assert.deepEqual(first, reversed);
});

test("COV-06 기준선 스냅숏(개선 전) 존재, 개선 후가 기준선 이상", () => {
  assert.ok(fs.existsSync(BASELINE_PATH), "test/fixtures/interpreter-coverage-baseline.json 없음 — node scripts/interpreter-coverage.js --save-baseline");
  const b = JSON.parse(fs.readFileSync(BASELINE_PATH, "utf8")).summary;
  assert.ok(s.fields.theme.acc >= b.fields.theme.acc, `theme ${s.fields.theme.acc} < baseline ${b.fields.theme.acc}`);
  assert.ok(s.fields.combatCount.acc >= b.fields.combatCount.acc, `combatCount ${s.fields.combatCount.acc} < baseline ${b.fields.combatCount.acc}`);
});

test("COV-07 기존 시연 입력(scripts/demo.js) 의도 고정: ①forest/3/winding ②desert/0/straight/wide ③snow/2/high/large", () => {
  const it1 = interpretDialogue([{ speaker: "npc", text: "다음 구역엔 어떤 곳이 있을 것 같아?" }, { speaker: "player", text: "어둡고 나무가 빽빽한 숲, 구불구불한 길, 중간에 전투 3번" }]);
  assert.equal(it1.theme, "forest"); assert.equal(it1.combatCount, 3); assert.equal(it1.pathShape, "winding");
  const it2 = interpretDialogue([{ speaker: "player", text: "바위투성이 사막, 곧고 넓은 길, 전투 없이 탐험" }]);
  assert.equal(it2.theme, "desert"); assert.equal(it2.combatCount, 0); assert.equal(it2.pathShape, "straight"); assert.equal(it2.pathWidth, "wide");
  const it3 = interpretDialogue([{ speaker: "player", text: "눈 덮인 설원에서 보스급으로 격렬한 큰 전투 두 번" }]);
  assert.equal(it3.theme, "snow"); assert.equal(it3.combatCount, 2); assert.equal(it3.intensity, "high"); assert.equal(it3.areaSize, "large");
});

function wrongIds(field, category) {
  return result.rows
    .filter((r) => !r.ambiguous && (!category || r.category === category) && (field ? r.wrong.includes(field) : r.wrong.length))
    .map((r) => `${r.id}(${field ? `${r.expected[field]}→${r.actual[field]}` : r.wrong.join(",")})`)
    .join(", ") || "-";
}
