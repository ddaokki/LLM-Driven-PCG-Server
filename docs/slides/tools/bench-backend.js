// 발표용 지표: 보정(validator) 처리 시간과 /generate-zone 응답 시간(규칙 기반 경로, LLM 호출 제외).
// 사용: node docs/slides/tools/bench-backend.js   (Redis 없이 실행: REDIS_URL을 닫힌 포트로 둔다)
process.env.REDIS_URL = "redis://127.0.0.1:1";
process.env.LLM_MODE = "rule";
const fs = require("fs");
const path = require("path");
const { validatePCGParams } = require("../../../validator");

// 퍼즈 테스트와 같은 무작위 입력 생성기를 그대로 쓴다
const src = fs.readFileSync(path.join(__dirname, "../../../test/fuzz.test.js"), "utf8");
const gen = src.slice(src.indexOf("function mulberry32"), src.indexOf("test(\"BE-FUZZ"));
const randomInput = new Function(gen + "\nreturn randomInput;")();

const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };
const ms = (t) => Number(t) / 1e6;

(async () => {
  for (let i = 0; i < 200; i++) validatePCGParams(randomInput(100000 + i)); // 워밍업
  const vt = [];
  for (let seed = 0; seed < 2000; seed++) {
    const input = randomInput(seed);
    const t0 = process.hrtime.bigint();
    validatePCGParams(input);
    vt.push(ms(process.hrtime.bigint() - t0));
  }

  const { createApp } = require("../../../app");
  const server = await new Promise((r) => { const s = createApp().listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const dialogues = [
    "어둡고 나무가 빽빽한 숲, 전투 세 번", "탁 트인 초원에 곧은 길, 전투는 가볍게 한 번",
    "바위가 많은 사막, 구불구불한 길에 보스전", "눈보라 치는 설원, 좁은 길, 전투 두 번",
  ];
  const ht = [];
  for (let i = 0; i < 400; i++) {
    const body = JSON.stringify({ dialogue: [{ speaker: "npc", text: "다음 구역은?" }, { speaker: "player", text: dialogues[i % 4] }], seed: i });
    const t0 = process.hrtime.bigint();
    const res = await fetch(`${base}/generate-zone`, { method: "POST", headers: { "content-type": "application/json" }, body });
    await res.json();
    if (i >= 50) ht.push(ms(process.hrtime.bigint() - t0)); // 앞 50건은 워밍업
  }
  server.close();
  await require("../../../sessionManager").shutdown();
  const f = (x) => x.toFixed(2);
  const result = {
    node: process.version,
    validator_ms: { n: vt.length, p50: f(pct(vt, 50)), p95: f(pct(vt, 95)), max: f(Math.max(...vt)) },
    http_rule_ms: { n: ht.length, p50: f(pct(ht, 50)), p95: f(pct(ht, 95)), max: f(Math.max(...ht)) },
  };
  console.log(JSON.stringify(result, null, 2));
  process.exit(0);
})();
