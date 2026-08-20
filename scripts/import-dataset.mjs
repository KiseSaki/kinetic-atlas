import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { translateChineseName } from './chinese-name-translator.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = path.join(root, 'dataset', 'data', 'exercises.json');
const schemaPath = path.join(root, 'dataset', 'data', 'exercises.schema.json');
const enrichmentPath = path.join(
  root,
  'src',
  'data',
  'enrichment',
  'exercise-enrichment.zh-CN.json',
);
const aliasesPath = path.join(root, 'src', 'data', 'enrichment', 'muscle-aliases.json');
const equipmentPath = path.join(root, 'src', 'data', 'enrichment', 'equipment-taxonomy.json');
const outputDir = path.join(root, 'src', 'data', 'normalized');
const outputPath = path.join(outputDir, 'exercises.normalized.json');
const reportPath = path.join(outputDir, 'dataset-audit.json');

const raw = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
const curated = JSON.parse(fs.readFileSync(enrichmentPath, 'utf8'));
const muscleAliases = JSON.parse(fs.readFileSync(aliasesPath, 'utf8'));
const equipmentTaxonomy = JSON.parse(fs.readFileSync(equipmentPath, 'utf8'));
const curatedById = new Map(curated.map((entry) => [entry.exerciseId, entry]));

const targetZh = {
  abs: '腹肌',
  pectorals: '胸肌',
  biceps: '肱二头肌',
  triceps: '肱三头肌',
  delts: '三角肌',
  lats: '背阔肌',
  'upper back': '上背部',
  traps: '斜方肌',
  glutes: '臀肌',
  quads: '股四头肌',
  hamstrings: '腘绳肌',
  calves: '小腿肌群',
  forearms: '前臂',
  spine: '竖脊肌',
  adductors: '内收肌',
  abductors: '外展肌',
  'serratus anterior': '前锯肌',
  'cardiovascular system': '心肺系统',
  'levator scapulae': '肩胛提肌',
};

function compact(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function list(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
}

function inferChineseName(exercise) {
  const curatedEntry = curatedById.get(exercise.id);
  if (curatedEntry?.chineseName) return curatedEntry.chineseName;
  // 无策展名称时回退到数据驱动的翻译器（最长词组优先，见 chinese-name-translator.mjs）
  return translateChineseName({ name: exercise.name, equipment: exercise.equipment }).chineseName;
}

function inferPatterns(name, target) {
  const text = name.toLowerCase();
  const patterns = [];
  if (/press|push-up|push up|dip/.test(text)) patterns.push(/shoulder|overhead/.test(text) ? '垂直推' : '水平推');
  if (/pull-up|pull up|pulldown/.test(text)) patterns.push('垂直拉');
  if (/\brow\b|fly rear/.test(text)) patterns.push('水平拉');
  if (/squat|leg press|lunge|step-up|step up/.test(text)) patterns.push('蹲');
  if (/deadlift|good morning|hip thrust|pull-through/.test(text)) patterns.push('髋铰链');
  if (/crunch|sit-up|sit up|plank|abs|ab wheel/.test(text) || target === 'abs') patterns.push('核心');
  if (/twist|rotation|side bend/.test(text)) patterns.push('旋转');
  if (/walk|carry/.test(text)) patterns.push('携重');
  if (/run|jump|burpee|skipping|stepmill|ergometer|bike/.test(text)) patterns.push('移动');
  if (/curl/.test(text)) patterns.push(target === 'hamstrings' ? '屈膝' : '屈肘');
  if (/triceps extension|pushdown/.test(text)) patterns.push('伸肘');
  if (/leg extension/.test(text)) patterns.push('伸膝');
  if (/lateral raise|abduction/.test(text)) patterns.push('肩外展');
  if (/calf raise|calf press/.test(text)) patterns.push('踝跖屈');
  return [...new Set(patterns.length ? patterns : ['其他'])];
}

function inferDifficulty(exercise) {
  const text = exercise.name.toLowerCase();
  if (/muscle-up|planche|handstand|pistol|one arm pull|plyo|snatch|clean and jerk/.test(text)) {
    return 'advanced';
  }
  if (
    /wall|assisted|machine|seated|lying|stretch/.test(text) ||
    ['leverage machine', 'cable', 'assisted'].includes(exercise.equipment)
  ) {
    return 'beginner';
  }
  return 'intermediate';
}

function inferType(exercise, patterns) {
  if (exercise.category === 'cardio') return 'cardio';
  if (/stretch|mobility/.test(exercise.name.toLowerCase())) return 'mobility';
  if (
    patterns.some((pattern) => ['水平推', '垂直推', '水平拉', '垂直拉', '蹲', '髋铰链', '移动'].includes(pattern))
  ) {
    return 'compound';
  }
  return 'isolation';
}

function inferLaterality(name) {
  const text = name.toLowerCase();
  if (/alternat/.test(text)) return 'alternating';
  if (/one arm|single arm|one leg|single leg|unilateral/.test(text)) return 'unilateral';
  return 'bilateral';
}

function inferEnvironment(equipment) {
  const meta = equipmentTaxonomy[equipment];
  if (equipment === 'body weight') return ['home', 'gym', 'outdoor'];
  return meta?.home ? ['home', 'gym'] : ['gym'];
}

const normalized = raw.map((exercise) => {
  const curatedEntry = curatedById.get(exercise.id);
  const inferredPatterns = inferPatterns(exercise.name, exercise.target);
  const difficulty = curatedEntry?.difficulty ?? inferDifficulty(exercise);
  const patterns = curatedEntry?.movementPatterns ?? inferredPatterns;
  const environment = curatedEntry?.environment ?? inferEnvironment(exercise.equipment);
  const chineseName = inferChineseName(exercise);
  const aliases = muscleAliases[exercise.target] ?? [];
  const englishSteps = list(exercise.instruction_steps?.en);
  const chineseSteps = list(exercise.instruction_steps?.zh);
  const englishInstructions = compact(exercise.instructions?.en);
  const chineseInstructions = compact(exercise.instructions?.zh);

  return {
    id: String(exercise.id ?? ''),
    name: compact(exercise.name) || `Exercise ${exercise.id}`,
    chineseName,
    category: compact(exercise.category) || 'unknown',
    bodyPart: compact(exercise.body_part) || compact(exercise.category) || 'unknown',
    equipment: compact(exercise.equipment) || 'unknown',
    target: compact(exercise.target) || 'unknown',
    muscleGroup: compact(exercise.muscle_group) || 'unknown',
    secondaryMuscles: list(exercise.secondary_muscles),
    instructions: { en: englishInstructions, zh: chineseInstructions || englishInstructions },
    instructionSteps: {
      en: englishSteps.length ? englishSteps : englishInstructions.split(/(?<=[.!?])\s+/).filter(Boolean),
      zh: chineseSteps.length ? chineseSteps : chineseInstructions.split(/[。！？]\s*/).filter(Boolean),
    },
    imagePath: compact(exercise.image),
    gifPath: compact(exercise.gif_url),
    attribution: compact(exercise.attribution),
    mediaId: compact(exercise.media_id),
    createdAt: compact(exercise.created_at),
    difficulty,
    movementPatterns: patterns,
    exerciseType: curatedEntry?.exerciseType ?? inferType(exercise, patterns),
    laterality: curatedEntry?.laterality ?? inferLaterality(exercise.name),
    environment,
    isBeginnerFriendly: difficulty === 'beginner',
    confidence: curatedEntry ? 'curated' : 'rule-derived',
    searchText: [
      exercise.name,
      chineseName,
      exercise.category,
      exercise.body_part,
      exercise.equipment,
      equipmentTaxonomy[exercise.equipment]?.zh,
      exercise.target,
      targetZh[exercise.target],
      exercise.muscle_group,
      ...list(exercise.secondary_muscles),
      ...aliases,
      ...patterns,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase(),
  };
});

const imageFiles = fs.readdirSync(path.join(root, 'dataset', 'images')).filter((file) => /\.jpg$/i.test(file));
const gifFiles = fs.readdirSync(path.join(root, 'dataset', 'videos')).filter((file) => /\.gif$/i.test(file));
const fields = [...new Set(raw.flatMap((exercise) => Object.keys(exercise)))];
const missingByField = Object.fromEntries(
  fields.map((field) => [
    field,
    raw.filter((exercise) => exercise[field] === undefined || exercise[field] === null || exercise[field] === '')
      .length,
  ]),
);

const report = {
  generatedAt: new Date().toISOString(),
  source: 'hasaneyldrm/exercises-dataset',
  recordCount: raw.length,
  fields,
  schemaType: schema.type,
  languages: [...new Set(raw.flatMap((exercise) => Object.keys(exercise.instructions ?? {})))],
  stepLanguages: [...new Set(raw.flatMap((exercise) => Object.keys(exercise.instruction_steps ?? {})))],
  imageFiles: imageFiles.length,
  gifFiles: gifFiles.length,
  missingImages: raw.filter(
    (exercise) => !exercise.image || !fs.existsSync(path.join(root, 'dataset', exercise.image)),
  ).length,
  missingGifs: raw.filter(
    (exercise) => !exercise.gif_url || !fs.existsSync(path.join(root, 'dataset', exercise.gif_url)),
  ).length,
  missingByField,
  curatedCount: normalized.filter((exercise) => exercise.confidence === 'curated').length,
  derivedCount: normalized.filter((exercise) => exercise.confidence === 'rule-derived').length,
};

fs.mkdirSync(outputDir, { recursive: true });
fs.writeFileSync(outputPath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8');
fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(`已标准化 ${normalized.length} 条动作，输出：${path.relative(root, outputPath)}`);
console.log(JSON.stringify(report, null, 2));
