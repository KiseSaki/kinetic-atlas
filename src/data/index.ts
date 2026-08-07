import enrichmentJson from './enrichment/exercise-enrichment.zh-CN.json';
import muscleTaxonomyJson from './enrichment/muscle-taxonomy.json';
import exercisesJson from './normalized/exercises.normalized.json';
import type {
  ExerciseEnrichment,
  ExerciseEnrichmentPatch,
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

const defaultCues = ['保持躯干稳定，使用可控重量', '在无痛且可控制的活动范围内完成动作', '离心阶段不要失去控制'];

export function getExerciseEnrichment(exercise: NormalizedExercise): ExerciseEnrichment {
  const patch = enrichmentPatches.find((entry) => entry.exerciseId === exercise.id);
  const genericMistake = {
    mistake: '重量超过当前控制能力',
    reason: '容易出现惯性和关节位置偏移，降低目标肌群的有效参与',
    correction: '降低重量或选择更稳定的版本，确保每次重复的轨迹一致',
  };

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
    commonMistakes: patch?.commonMistakes ?? [genericMistake],
    breathing: patch?.breathing ?? '保持顺畅呼吸；通常在发力阶段呼气，在回程阶段吸气。',
    ...(patch?.tempoSuggestion ? { tempoSuggestion: patch.tempoSuggestion } : {}),
    regressions: patch?.regressions ?? [],
    progressions: patch?.progressions ?? [],
    alternatives: patch?.alternatives ?? [],
    cautions:
      patch?.cautions ??
      ['出现疼痛、麻木或明显关节不适时停止动作；本信息不替代医疗诊断或专业现场指导。'],
    recommendationProfiles: patch?.recommendationProfiles ?? {},
    confidence: patch?.confidence ?? exercise.confidence,
  };
}
