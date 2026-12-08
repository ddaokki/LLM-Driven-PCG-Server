/**
 * dialogueInterpreter.js
 * LLM(vLLM)이 아직 백엔드에 붙지 않은 상태에서도 "대화 내용이 실제로 Zone에 반영되는" 파이프라인을
 * 돌리기 위한 규칙 기반 해석기. 두 단계로 나뉜다.
 *
 *   interpretDialogue(dialogue) → Intent   : 한국어/영어 키워드로 테마·밀도 성향·길 모양·전투 수·강도·크기 추출
 *   buildCandidateZone(intent, seed) → Zone : 의도대로 경로/구역을 가진 "LLM이 낼 법한" 원본 Zone JSON 생성
 *
 * 후보는 그대로 validator.js를 통과한다(LLM 출력과 같은 자리). 난수는 전부 seed(mulberry32)로 재현되며,
 * seed를 안 주면 dialogue 해시를 쓰므로 같은 대화는 항상 같은 존을 만든다(시연·회귀 테스트에 유리).
 * LLM API가 연결되면 llmClient.js가 이 모듈을 폴백으로만 쓴다.
 */

const { getProfile, DEFAULT_THEME } = require("./lib/themes");
const g = require("./lib/geometry");

// ---------------------------------------------------------------- 난수/해시
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a 32bit. 대화 내용(화자+텍스트)으로 재현 가능한 seed를 만든다. */
function hashDialogue(dialogue) {
  const str = normalizeDialogue(dialogue).map((m) => `${m.speaker}:${m.text}`).join("\n");
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function normalizeDialogue(dialogue) {
  if (!Array.isArray(dialogue)) return [];
  return dialogue
    .filter((m) => m && typeof m === "object" && typeof m.text === "string" && m.text.trim())
    .map((m) => ({ speaker: typeof m.speaker === "string" ? m.speaker.toLowerCase() : "unknown", text: m.text.trim() }));
}

// ---------------------------------------------------------------- 키워드 표
// 테마 키워드. 영어는 단어 경계(\b)로, 한글은 부분 문자열로 매칭(interpretDialogue에서 정규식으로 컴파일).
// 커버리지 측정: scripts/interpreter-coverage.js (test/fixtures/dialogue-corpus.json) — 키워드를 바꾸면 재실행.
const THEME_KEYWORDS = {
  forest: ["숲", "삼림", "산림", "수풀", "울창", "정글", "밀림", "forest", "forests", "forested", "forrest", "rainforest", "jungle", "woods", "woodland", "wooded", "grove"],
  grassland: ["초원", "초지", "들판", "벌판", "평원", "평야", "목초", "목장", "풀밭", "들녘", "grassland", "grasslands", "meadow", "prairie", "plains", "grassy", "savanna", "savannah", "steppe", "pasture"],
  desert: ["사막", "사구", "황야", "황무지", "불모지", "모래", "선인장", "오아시스", "낙타", "desert", "deserts", "dessert", "dune", "dunes", "sandy", "sand", "sands", "sandstorm", "wasteland", "cactus", "cacti", "oasis", "camel", "arid", "badlands"],
  snow: ["설원", "설산", "설경", "설국", "폭설", "눈사태", "눈송이", "눈 덮", "눈덮", "눈이 ", "눈이내", "눈이오", "눈 오", "눈 내", "눈내", "눈밭", "눈보라", "눈 쌓", "빙하", "얼음", "얼어붙", "서리", "툰드라", "snow", "snowy", "snowfield", "snowfall", "ice", "icy", "glacier", "tundra", "frozen", "frost", "blizzard", "winter"],
};
// 약한 키워드(가중치 절반): 테마를 암시하지만 다른 뜻도 있는 말. 강한 키워드가 없을 때만 승부를 가른다.
const WEAK_THEME_KEYWORDS = {
  forest: [/나무|나뭇/, /\btrees?\b/i],
  grassland: [/풀(?:이|을|과|들|잎|\s)/, /\bgrass\b/i],
  desert: [/건조한|메마른/, /\bdry\b/i],
  snow: [/추운|겨울/, /\bcold\b/i],
};
// 키워드 바로 뒤에 붙으면 그 테마를 "원하지 않는다"로 읽는 말("사막 말고", "설원보다는", "숲이 아니라", "사막처럼")
const THEME_NEG_AFTER = /^(?:은|는|이|가|을|를|으로|로|도|이랑|과|와|엔|에는)?[\s?!,.…~]*(?:말고|대신|보다|빼고|싫|아니|제외|처럼|같은|없)/;
// 키워드 바로 앞의 영어 부정("not the desert", "instead of snow")
const THEME_NEG_BEFORE = /(?:\bnot|\bno|\binstead of|\brather than|\bthan)\s+(?:the\s+|a\s+|an\s+)?$/i;
const compileKeyword = (kw) => (kw instanceof RegExp ? new RegExp(kw.source, kw.flags.includes("g") ? kw.flags : kw.flags + "g")
  : /^[a-z]+$/i.test(kw) ? new RegExp(`\\b${kw}\\b`, "gi") : new RegExp(kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"));
const THEME_RULES = Object.fromEntries(Object.keys(THEME_KEYWORDS).map((t) => [t, [
  ...THEME_KEYWORDS[t].map((kw) => ({ label: String(kw), re: compileKeyword(kw), w: 1 })),
  ...(WEAK_THEME_KEYWORDS[t] || []).map((kw) => ({ label: kw.source.split("|")[0].replace(/\\b|\(\?:.*$/g, ""), re: compileKeyword(kw), w: 0.5 })),
]]));
const DENSITY_RULES = [
  { re: /빽빽|울창|우거|나무가? 많|숲이 깊|dense|thick/i, tree: +0.3 },
  { re: /어둡|어두운|dark|gloomy/i, tree: +0.1 },
  { re: /황량|트인|탁 트|나무가? 없|민둥|나무 적|sparse|open/i, tree: -0.3 },
  { re: /바위|돌|암석|절벽|rock|boulder|stone|cliff/i, rock: +0.3 },
  { re: /바위 없|돌 없|평탄|smooth/i, rock: -0.2 },
  { re: /풀이? 많|무성|풀밭|grass|lush/i, grass: +0.25 },
  { re: /풀이? 없|메마른|황폐|barren|dry/i, grass: -0.3 },
];
const KOREAN_NUMERALS = { 한: 1, 하나: 1, 두: 2, 둘: 2, 세: 3, 셋: 3, 네: 4, 넷: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8 };
const ENGLISH_NUMERALS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, once: 1, single: 1, twice: 2, couple: 2, pair: 2, thrice: 3 };
const ENGLISH_NUMERAL_RE = /\b(one|two|three|four|five|six|once|single|twice|couple|pair|thrice)\b/i;
// 한글 수사 뒤에 오는 단위. "격렬한"의 "한", "세상"의 "세" 같은 오인을 막기 위해 단위가 붙은 경우만 인정
const KOR_UNITS = "번|개|차례|군데|곳|마리|차|회|판|라운드|무리|명|놈";
const KOR_NUMERAL_RE = new RegExp(`(한|두|세|네|다섯|여섯|일곱|여덟)\\s*(?:${KOR_UNITS})`);
// "하나/둘/셋/넷"은 단위 없이도 단독 어절이면 인정("전투 하나", "전투는 둘로", "하나만")
const KOR_BARE_NUMERAL_RE = /(?:^|\s)(하나|둘|셋|넷)(?=\s|$|[,.!?~]|만|로|이면|정도|쯤|이|은|도|씩)/;
// '적'은 "적당히/목적지"에 걸리지 않도록 단독 어절 꼴(적이/적을/적과/적들/적 N마리)만 인정. 'mob'은 mobile에 걸리지 않도록 단어 전체만
const COMBAT_WORDS = /전투|싸움|싸[우울워웠]|몬스터|괴물|몹|보스|교전|습격|매복|사냥|(?:^|\s)적(?:이|을|과|들|\s|$)|\b(?:battle|fight|combat|enemy|enemies|monster|boss|foe|creature|beast|skirmish|ambush|hostile)|\bmobs?\b/i;
// 숫자/수사는 전투 단어와 가까이(앞뒤 8자 이내) 있을 때만 전투 수로 본다: "바위 5개", "10분"은 제외
const NEAR = "[^.!?,\n]{0,8}";
const COMBAT_NEAR = "(?:전투|싸움|싸우|몬스터|괴물|몹|보스|교전|적|battle|fight|combat|enem|monster|boss|foe|creature|beast|mob)";
// 전투를 원하지 않는다는 표현. P = 단어 사이에 끼는 공백/구두점("전투..없이", "전투는 싫어")
const P = "[\\s.·…~,!?]*";
const NO_COMBAT = new RegExp([
  // "전투(는) (한 번도/하나도) 없이|없음|없는|빼고|말고|싫어|제외|금지|안 하고|피하고|넣지 마|됐어|생략"
  `(?:전투|싸움|교전|몬스터|괴물|몹)${P}(?:은|는|이|가|도|을|를)?${P}(?:(?:한|하나)\\s*(?:번|명|마리|개)?\\s*도)?${P}(?:없|빼|말고|싫|제외|금지|안\\s?하고|안\\s?할|안\\s?해|안\\s?했|피하|넣지\\s?마|됐어|됐습|생략|스킵|제로|zero|none)`,
  // "적(은/이) (한 명도) 없이" - 목적지/적당히의 '적'은 어절 시작이 아니므로 제외
  `(?:^|\\s)적(?:은|이|도|들은|들이)?${P}(?:(?:한|하나)\\s*(?:번|명|마리|개)?\\s*도)?${P}없`,
  `싸우(?:기|는\\s?거|는\\s?건)?${P}(?:싫|않|말고)`, `싸우지\\s?(?:않|말)`, `안\\s?싸우`,
  `\\bno (?:combat|fight|enem|monster|battle)`, `\\bwithout (?:any )?(?:combat|fight|enem|monster|battle)`, `\\bavoid(?:ing)? (?:combat|fight|enem|monster|battle)`,
  `(?:don'?t|do not) want to fight`, `\\bpacifist`, `\\bnon-?combat`, `\\bzero (?:combat|fight|enem|monster|battle)`,
].join("|"), "i");
// 분위기 말("평화로운", "조용히", "탐험만")은 전투 수가 명시되지 않았을 때만 0으로 읽는다: "평화로운 숲에서 전투 3번"은 3
const SOFT_NO_COMBAT = /평화|조용히|탐험만|\bpeaceful/i;
const MANY_COMBAT = /전투\s*(많이|여러|연속)|계속 싸우|쉴 새 없|many (fights|battles)|lots of (enem|combat)/i;
// npc가 전투를 물었을 때("전투는 몇 번?") player가 수사·부정만으로 답하는 짧은 발화("둘", "3번", "없이")
const BARE_ANSWER_NO = /^(?:없이|없음|없어|없는|안\s?해|싫어|노|제로|0|no|none|zero|nope)[\s.!~요]*$/i;
const BARE_ANSWER_MAX_LEN = 12;
const MAX_COMBAT = 6;

const detectCombatCount = (text) => {
  if (NO_COMBAT.test(text)) return 0;
  const soft = SOFT_NO_COMBAT.test(text);
  const hasCombatWord = COMBAT_WORDS.test(text);
  if (!hasCombatWord) return soft ? 0 : null;
  // 아라비아 숫자: "전투 3번", "3번의 전투", "전투 구역 2개", "적 4마리" — 전투 단어 근처에서만
  const digitRe = new RegExp(`${COMBAT_NEAR}${NEAR}?(\\d+)|(\\d+)${NEAR}?${COMBAT_NEAR}`, "i");
  const digit = text.match(digitRe);
  if (digit) return Math.min(parseInt(digit[1] || digit[2], 10), MAX_COMBAT);
  {
    const kor = text.match(KOR_NUMERAL_RE) || text.match(KOR_BARE_NUMERAL_RE);
    if (kor && KOREAN_NUMERALS[kor[1]]) return Math.min(KOREAN_NUMERALS[kor[1]], MAX_COMBAT);
    const eng = text.match(ENGLISH_NUMERAL_RE);
    if (eng) return ENGLISH_NUMERALS[eng[1].toLowerCase()];
    if (soft) return 0;
    if (MANY_COMBAT.test(text)) return 3;
  }
  return null;
};

/** 바로 앞 발화에 전투 단어가 있을 때, 수사/부정만으로 된 짧은 답을 전투 수로 읽는다. 아니면 null. */
const detectBareAnswerCount = (text) => {
  if (text.length > BARE_ANSWER_MAX_LEN) return null;
  if (BARE_ANSWER_NO.test(text)) return 0;
  const digit = text.match(/^(\d+)\s*(?:번|개|회|판|차례)?[\s.!~요]*$/);
  if (digit) return Math.min(parseInt(digit[1], 10), MAX_COMBAT);
  const kor = text.match(KOR_NUMERAL_RE) || text.match(KOR_BARE_NUMERAL_RE);
  if (kor && KOREAN_NUMERALS[kor[1]] && /^[\s가-힣.!~]*$/.test(text)) return Math.min(KOREAN_NUMERALS[kor[1]], MAX_COMBAT);
  const eng = text.match(ENGLISH_NUMERAL_RE);
  if (eng && /^[\sa-z.!]*$/i.test(text)) return ENGLISH_NUMERALS[eng[1].toLowerCase()];
  return null;
};

// ---------------------------------------------------------------- 의도 추출
function interpretDialogue(dialogue) {
  const msgs = normalizeDialogue(dialogue);
  const intent = {
    theme: DEFAULT_THEME,
    density: null,
    pathShape: "normal",
    pathWidth: "normal",
    combatCount: 1,
    intensity: "mid",
    areaSize: "mid",
    keywords: [],
  };
  const themeScore = {};
  const playerThemeScore = {}; // player 발화에서 나온 테마만 따로 모은다(아래 테마 결정에서 우선)
  const densityAdj = { tree: 0, rock: 0, grass: 0 };
  let combat = null;

  msgs.forEach((m, idx) => {
    const w = m.speaker === "player" ? 2 : 1;
    const text = m.text;
    for (const [theme, rules] of Object.entries(THEME_RULES)) {
      for (const rule of rules) {
        // 키워드마다 1회만 점수. 발화 안에서 마지막 등장 위치를 쓴다(동점이면 뒤에 말한 테마 우선: "숲 지나서 사막").
        rule.re.lastIndex = 0;
        let hit = null, mm;
        while ((mm = rule.re.exec(text))) { hit = mm; if (mm[0].length === 0) rule.re.lastIndex++; }
        if (!hit) continue;
        const start = hit.index, end = start + hit[0].length;
        const negated = THEME_NEG_AFTER.test(text.slice(end, end + 10)) || THEME_NEG_BEFORE.test(text.slice(Math.max(0, start - 16), start));
        // 부정이면 감점(음수). 양수 점수가 없는 테마는 선택되지 않는다. 동점 처리: 나중 발화(idx) > 발화 안 뒤쪽 위치
        const sc = negated ? -w * rule.w : w * rule.w + idx * 0.01 + (0.005 * end) / Math.max(1, text.length);
        themeScore[theme] = (themeScore[theme] || 0) + sc;
        if (m.speaker === "player") playerThemeScore[theme] = (playerThemeScore[theme] || 0) + sc;
        intent.keywords.push(negated ? `!${rule.label}` : rule.label);
      }
    }
    for (const r of DENSITY_RULES) {
      if (r.re.test(text)) {
        for (const k of ["tree", "rock", "grass"]) if (r[k]) densityAdj[k] += r[k] * (w / 2);
        intent.keywords.push(r.re.source.split("|")[0]);
      }
    }
    if (/구불|굽이|꼬불|휘어|winding|curvy|twist/i.test(text)) intent.pathShape = "winding";
    else if (/곧은|곧게|곧고|곧바로|직선|쭉 뻗|straight/i.test(text)) intent.pathShape = "straight";
    if (/넓은 길|넓고|넓은|wide|broad/i.test(text) && !/넓은 전투|넓은 구역/.test(text)) intent.pathWidth = "wide";
    if (/좁은|좁고|좁다|narrow/i.test(text)) intent.pathWidth = "narrow";
    if (/격렬|치열|위험|보스|강한 적|힘든|빡센|어렵|어려운|어려워|험난|hard|intense|dangerous|brutal|\bboss/i.test(text)) intent.intensity = "high";
    else if (/가벼운|약한|쉬운|쉽게|살짝|easy|light|weak/i.test(text)) intent.intensity = "low";
    if (/큰 전투|넓은 전투|대규모|거대한|big (fight|battle)|large/i.test(text)) intent.areaSize = "large";
    else if (/작은 전투|소규모|작게|small|tiny/i.test(text)) intent.areaSize = "small";

    let c = detectCombatCount(text);
    // "전투는 몇 번?" → "둘": 앞 발화가 전투를 물었고 이번 발화가 수사/부정만이면 전투 수로 읽는다
    if (c === null && idx > 0 && COMBAT_WORDS.test(msgs[idx - 1].text)) c = detectBareAnswerCount(text);
    if (c !== null && (m.speaker === "player" || combat === null)) combat = c;
  });

  // player가 테마를 말했으면 그 안에서 고른다. NPC가 질문에서 같은 테마 키워드를 여러 번 써도("모래바람 부는 사막?")
  // player 답("아니 숲으로")을 덮지 않게 한다. 가중치 2배만으로는 NPC 키워드가 3개 이상이면 뒤집혔다.
  // player가 테마를 말하지 않았으면("좋아, 거기로") NPC 발화까지 포함한 점수로 고른다.
  const pick = (scores) => Object.entries(scores).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1])[0];
  const bestTheme = pick(playerThemeScore) || pick(themeScore);
  if (bestTheme) intent.theme = bestTheme[0];
  if (combat !== null) intent.combatCount = combat;

  const prof = getProfile(intent.theme);
  intent.density = {
    tree: g.clamp(prof.tree.def + densityAdj.tree, 0, 1),
    rock: g.clamp(prof.rock.def + densityAdj.rock, 0, 1),
    grass: g.clamp(prof.grass.def + densityAdj.grass, 0, 1),
  };
  intent.keywords = [...new Set(intent.keywords)];
  return intent;
}

// ---------------------------------------------------------------- 후보 Zone 생성
const POINT_COUNT = { straight: 3, normal: 5, winding: 8 };
const WANDER = { straight: 0.03, normal: 0.08, winding: 0.15 };
const PATH_WIDTH = { narrow: 300, normal: 500, wide: 1000 };
const COMBAT_RADIUS = { small: 0.05, mid: 0.08, large: 0.12 };
const COMBAT_DETAIL = { low: 0.35, mid: 0.55, high: 0.8 };

const r4 = (v) => Math.round(v * 10000) / 10000;

function buildCandidateZone(intent, seed) {
  const rnd = mulberry32(seed >>> 0);
  const n = POINT_COUNT[intent.pathShape] || 5;
  const wander = WANDER[intent.pathShape] || 0.08;

  // 진행 방향 4종 중 택1 (왼→오, 오→왼, 위→아래, 아래→위). 언리얼 좌표계는 x 오른쪽, y 아래.
  const dir = Math.floor(rnd() * 4);
  let cross = 0.3 + rnd() * 0.4;
  const points = [];
  for (let i = 0; i < n; i++) {
    const along = 0.08 + (0.84 * i) / (n - 1) + (i === 0 || i === n - 1 ? 0 : (rnd() - 0.5) * 0.04);
    if (i > 0) cross = g.clamp(cross + (rnd() - 0.5) * 2 * wander, 0.12, 0.88);
    const a = dir === 1 || dir === 3 ? 1 - along : along;
    points.push(dir < 2 ? { x: r4(a), y: r4(cross) } : { x: r4(cross), y: r4(a) });
  }

  const combatN = Math.max(0, Math.min(Math.round(intent.combatCount), MAX_COMBAT));
  const baseR = COMBAT_RADIUS[intent.areaSize] || 0.08;
  const baseD = COMBAT_DETAIL[intent.intensity] || 0.55;
  const combats = [];
  for (let i = 0; i < combatN; i++) {
    const t = (i + 1) / (combatN + 1);
    const p = g.pointAtProgress(points, t);
    // 길 위 또는 길 옆(±0.04~0.08). 수직 방향은 국소 접선에서 계산.
    const ahead = g.pointAtProgress(points, Math.min(1, t + 0.02));
    const tx = ahead.x - p.x, ty = ahead.y - p.y;
    const len = Math.hypot(tx, ty) || 1;
    const nx = -ty / len, ny = tx / len;
    const off = rnd() < 0.5 ? 0 : (0.04 + rnd() * 0.04) * (rnd() < 0.5 ? 1 : -1);
    combats.push({
      area_type: "combat",
      normalized_center: { x: r4(g.clamp(p.x + nx * off, 0.05, 0.95)), y: r4(g.clamp(p.y + ny * off, 0.05, 0.95)) },
      normalized_radius: r4(baseR + (rnd() - 0.5) * 0.02),
      detail_density: r4(g.clamp(baseD + i * 0.05 + (rnd() - 0.5) * 0.04, 0, 1)),
    });
  }

  return {
    theme: intent.theme,
    base_environment: {
      tree_density: r4(intent.density.tree),
      rock_density: r4(intent.density.rock),
      grass_density: r4(intent.density.grass),
    },
    main_path: {
      path_type: "main",
      path_width: Math.round((PATH_WIDTH[intent.pathWidth] || 500) + (rnd() - 0.5) * 100),
      normalized_points: points,
    },
    areas: [
      { area_type: "spawn", normalized_center: { ...points[0] }, normalized_radius: 0.05, detail_density: 0.2 },
      ...combats,
      { area_type: "goal", normalized_center: { ...points[points.length - 1] }, normalized_radius: 0.06, detail_density: 0.4 },
    ],
    _intent: intent,
    _seed: seed >>> 0,
  };
}

module.exports = { interpretDialogue, buildCandidateZone, hashDialogue, mulberry32, normalizeDialogue, MAX_COMBAT };
