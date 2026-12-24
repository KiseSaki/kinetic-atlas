import enrichmentJson from './enrichment/exercise-enrichment.zh-CN.json';
import sourceConflictsJson from './enrichment/exercise-source-conflicts.json';
import muscleTaxonomyJson from './enrichment/muscle-taxonomy.json';
import exercisesJson from './normalized/exercises.normalized.json';
import type {
  ExerciseEnrichment,
  ExerciseEnrichmentPatch,
  ExerciseTeaching,
  ExerciseTeachingItem,
  NormalizedExercise,
} from '@/types/exercise';

export interface MuscleTaxonomyItem {
  id: string;
  zh: string;
  en: string;
  aliases: string[];
  side: 'front' | 'back';
  region: string;
  location: string;
  function: string;
}

export const exercises = exercisesJson as NormalizedExercise[];
export const enrichmentPatches = enrichmentJson as ExerciseEnrichmentPatch[];
export const muscleTaxonomy = muscleTaxonomyJson as MuscleTaxonomyItem[];
export const exerciseById = new Map(exercises.map((exercise) => [exercise.id, exercise]));
const enrichmentById = new Map(enrichmentPatches.map((entry) => [entry.exerciseId, entry]));
const sourceConflicts = new Map(Object.entries(sourceConflictsJson));
// 这四条原始第一步与“徒手”字段相矛盾，单独提示，不改变 B34 各包的人工核对记录。
const equipmentLabelsToReview = new Map([
  ['3156', '哑铃'], ['3162', '哑铃'], ['0628', '弹力带'], ['3193', '臀腿挺身训练器'],
]);

export function getExerciseSourceConflict(id: string) {
  const source = sourceConflicts.get(id);
  if (source) return source;
  const equipment = equipmentLabelsToReview.get(id);
  if (equipment && exerciseById.get(id)?.equipment === 'body weight') {
    return {
      equipment,
      summary: `器械栏标为徒手，原始步骤第一步要求${equipment}，请先核对所需器械。`,
      stepIndices: [0],
      media: [],
    };
  }
  return undefined;
}

const defaultCues = ['保持躯干稳定，使用可控重量', '在无痛且可控制的活动范围内完成动作', '离心阶段不要失去控制'];
const defaultMistakes = [{
  mistake: '重量超过当前控制能力',
  reason: '容易出现惯性和关节位置偏移，降低目标肌群的有效参与',
  correction: '降低重量或选择更稳定的版本，确保每次重复的轨迹一致',
}];
const defaultBreathing = '保持顺畅呼吸；通常在发力阶段呼气，在回程阶段吸气。';
const defaultCautions = ['出现疼痛、麻木或明显关节不适时停止动作；本信息不替代医疗诊断或专业现场指导。'];

export function getExerciseEnrichment(exercise: NormalizedExercise): ExerciseEnrichment {
  const patch = enrichmentById.get(exercise.id);

  return {
    exerciseId: exercise.id,
    chineseName: patch?.chineseName ?? exercise.chineseName,
    aliases: patch?.aliases ?? [],
    difficulty: patch?.difficulty ?? exercise.difficulty,
    movementPatterns: patch?.movementPatterns ?? exercise.movementPatterns,
    exerciseType: patch?.exerciseType ?? exercise.exerciseType,
    laterality: patch?.laterality ?? exercise.laterality,
    targetMuscleRegions: patch?.targetMuscleRegions ?? [exercise.target],
    stabilizerMuscles: patch?.stabilizerMuscles ?? [],
    suitableGoals: patch?.suitableGoals ?? [],
    environment: patch?.environment ?? exercise.environment,
    coachingCues: patch?.coachingCues ?? defaultCues,
    commonMistakes: patch?.commonMistakes ?? defaultMistakes,
    breathing: patch?.breathing ?? defaultBreathing,
    ...(patch?.tempoSuggestion ? { tempoSuggestion: patch.tempoSuggestion } : {}),
    regressions: patch?.regressions ?? [],
    progressions: patch?.progressions ?? [],
    alternatives: patch?.alternatives ?? [],
    cautions: patch?.cautions ?? defaultCautions,
    recommendationProfiles: patch?.recommendationProfiles ?? {},
    confidence: patch?.confidence ?? exercise.confidence,
  };
}

function teachingTextKey(text: string): string {
  return text.normalize('NFKC').replace(/[\p{P}\s]/gu, '');
}

/** 与通用模板文本相同的旧 patch 仍标通用，忽略复制时的空白和标点差异。 */
function sourceTeachingItems<T>(values: T[] | undefined, defaults: T[], keyOf: (value: T) => string): ExerciseTeachingItem<T>[] {
  const genericKeys = new Set(defaults.map(keyOf));
  return (values ?? defaults).flatMap((value) => {
    const key = keyOf(value);
    return key ? [{ value, source: genericKeys.has(key) ? 'generic' : 'exercise-specific' }] : [];
  });
}

export function getExerciseTeaching(
  exercise: NormalizedExercise,
  patch: ExerciseEnrichmentPatch | null | undefined = enrichmentById.get(exercise.id),
  knownIds: { has: (id: string) => boolean } = exerciseById,
): ExerciseTeaching {
  const chineseSteps = exercise.instructionSteps.zh.filter((step) => step.trim());
  const steps: ExerciseTeaching['steps'] = chineseSteps.length
    ? { source: 'original', language: 'zh', values: chineseSteps }
    : { source: 'original', language: 'en', values: exercise.instructionSteps.en.filter((step) => step.trim()) };
  const nameSource = patch?.chineseName === exercise.chineseName
    ? patch.nameOrigin === 'rule-derived' ? 'rule-derived' : 'naming-catalog'
    : exercise.chineseName === exercise.name ? 'original' : 'rule-derived';
  const [breathing] = sourceTeachingItems(patch?.breathing === undefined ? undefined : [patch.breathing], [defaultBreathing], teachingTextKey);
  const [tempo] = sourceTeachingItems(patch?.tempoSuggestion === undefined ? undefined : [patch.tempoSuggestion], [], teachingTextKey);
  const visibleRelations = (ids: string[] | undefined) => (ids ?? []).filter((id) => id !== exercise.id && knownIds.has(id));

  return {
    nameSource,
    steps,
    coachingCues: sourceTeachingItems(patch?.coachingCues, defaultCues, teachingTextKey),
    commonMistakes: sourceTeachingItems(patch?.commonMistakes, defaultMistakes, ({ mistake, reason, correction }) =>
      teachingTextKey(mistake) ? [mistake, reason, correction].map(teachingTextKey).join('/') : '',
    ),
    ...(breathing ? { breathing } : {}),
    ...(tempo ? { tempo } : {}),
    cautions: sourceTeachingItems(patch?.cautions, defaultCautions, teachingTextKey),
    regressions: visibleRelations(patch?.regressions),
    progressions: visibleRelations(patch?.progressions),
  };
}
