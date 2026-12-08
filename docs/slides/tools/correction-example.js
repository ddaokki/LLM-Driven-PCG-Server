// 발표용 보정 예시: 일부러 망가뜨린 LLM 후보를 validator에 넣고 보정 전/후 JSON을 출력한다.
// 사용: node docs/slides/tools/correction-example.js > docs/slides/correction-example.json
const { validatePCGParams } = require("../../../validator");

const before = {
  theme: "volcano", // 목록에 없는 테마
  base_environment: { tree_density: 0.95, rock_density: 0.9, grass_density: 0.8 }, // 합 2.65
  main_path: {
    path_type: "main",
    path_width: 3000, // 범위 초과
    normalized_points: [
      { x: 0.2, y: 0.2 }, { x: 0.8, y: 0.8 }, { x: 0.8, y: 0.2 }, { x: 0.2, y: 0.8 }, // 자기 교차
      { x: 0.21, y: 0.81 }, // 거의 같은 점
      { x: 0.4, y: 1.2 },   // 맵 밖
    ],
  },
  combat_count: 2,
  areas: [
    { area_type: "goal", normalized_center: { x: 0.5, y: 0.58 }, normalized_radius: 0.12, detail_density: 0.4 }, // 경로 끝이 아님
    { area_type: "combat", normalized_center: { x: 0.5, y: 0.45 }, normalized_radius: 0.1, detail_density: 0.9 }, // 길에서 멀고 goal과 겹침
    { area_type: "combat", normalized_center: { x: 0.86, y: 0.5 }, normalized_radius: 0.08, detail_density: 0.3 },
  ],
};

const out = validatePCGParams(before, { debug: true, combat_count: 2 });
const report = out.validation_report || {};
delete out.validation_report;
process.stdout.write(JSON.stringify({ before, after: out, corrections: (report.corrections || []).length, report }, null, 2));
