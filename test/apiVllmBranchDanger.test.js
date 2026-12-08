// vLLM 후보에 branch_paths·danger가 들어오면 validator를 거쳐 언리얼 계약대로 남아야 한다. 가짜 vLLM 서버로 검증.
process.env.REDIS_URL = "redis://127.0.0.1:1";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { applyZoneJsonString } = require("../unreal_parser_mock");

let fake, server, base;
test.before(async () => {
  fake = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      const zone = {
        theme: "forest", base_environment: { tree_density: 0.6, rock_density: 0.3, grass_density: 0.5 },
        main_path: { path_type: "main", path_width: 600, normalized_points: [{ x: 0.1, y: 0.5 }, { x: 0.4, y: 0.4 }, { x: 0.7, y: 0.6 }, { x: 0.9, y: 0.5 }] },
        branch_paths: [{ path_type: "branch", path_width: 400, normalized_points: [{ x: 0.4, y: 0.4 }, { x: 0.45, y: 0.15 }, { x: 0.6, y: 0.1 }] }],
        combat_count: 1,
        areas: [
          { area_type: "spawn", normalized_center: { x: 0.1, y: 0.5 }, normalized_radius: 0.05, detail_density: 0.2 },
          { area_type: "combat", normalized_center: { x: 0.55, y: 0.5 }, normalized_radius: 0.07, detail_density: 0.6 },
          { area_type: "danger", normalized_center: { x: 0.8, y: 0.68 }, normalized_radius: 0.05, detail_density: 0.5 },
          { area_type: "goal", normalized_center: { x: 0.9, y: 0.5 }, normalized_radius: 0.06, detail_density: 0.4 },
        ],
      };
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(zone) } }] }));
    });
  });
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  process.env.LLM_MODE = "vllm";
  process.env.LLM_API_URL = `http://127.0.0.1:${fake.address().port}/v1`;
  const { createApp } = require("../app");
  await new Promise((r) => { server = createApp().listen(0, "127.0.0.1", r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => {
  await new Promise((r) => server.close(r));
  await new Promise((r) => fake.close(r));
  await require("../sessionManager").shutdown();
});

test("BE-T19 vllm 후보의 branch_paths·danger → 보정 후 유지, 언리얼 목 파서 통과", async () => {
  const res = await fetch(`${base}/generate-zone?debug=1`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ dialogue: [{ speaker: "player", text: "갈림길 하나 있고 늪지대가 있는 숲" }] }),
  });
  const z = await res.json();
  assert.equal(z.validation_report.source, "vllm");
  assert.equal(z.areas.filter((a) => a.area_type === "danger").length, 1);
  assert.equal(z.areas.filter((a) => a.area_type === "combat").length, 1);
  assert.ok(Array.isArray(z.branch_paths) && z.branch_paths.length === 1);
  assert.equal(z.branch_paths[0].path_type, "branch");
  delete z.validation_report;
  assert.equal(applyZoneJsonString(JSON.stringify(z)).ok, true);
});
