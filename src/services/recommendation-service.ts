import { getExerciseEnrichment, getExerciseSourceConflict } from '@/data';
import { checkExerciseFacilities, exerciseFacilityLabels, type ExerciseFacilityAvailability } from '@/services/exercise-facility-service';
import type {
  NormalizedExercise,
  RankedExercise,
  RecommendationBreakdown,
  TrainingGoal,
} from '@/types/exercise';
import type { UserProfile } from '@/types/profile';

type Metric = keyof RecommendationBreakdown;
type Weights = Record<Metric, number>;
export type RecommendationRank = RankedExercise & { priorityPenalty: number };

const experienceOrder = { beginner: 0, intermediate: 1, advanced: 2 };

const weightsByGoal: Record<TrainingGoal, Weights> = {
  hypertrophy: { targetMatch: 24, rangeOfMotion: 18, progressiveOverload: 18, stability: 14, learningEase: 7, equipmentAccess: 5, lateralityFit: 5, adjustability: 7, scenarioFit: 2 },
  strength: { targetMatch: 15, rangeOfMotion: 10, progressiveOverload: 25, stability: 10, learningEase: 8, equipmentAccess: 4, lateralityFit: 5, adjustability: 8, scenarioFit: 15 },
  beginner: { targetMatch: 14, rangeOfMotion: 10, progressiveOverload: 8, stability: 20, learningEase: 24, equipmentAccess: 8, lateralityFit: 5, adjustability: 8, scenarioFit: 3 },
  home: { targetMatch: 14, rangeOfMotion: 10, progressiveOverload: 8, stability: 8, learningEase: 10, equipmentAccess: 26, lateralityFit: 5, adjustability: 12, scenarioFit: 7 },
  bodyweight: { targetMatch: 16, rangeOfMotion: 12, progressiveOverload: 8, stability: 8, learningEase: 10, equipmentAccess: 24, lateralityFit: 5, adjustability: 10, scenarioFit: 7 },
  dumbbell: { targetMatch: 18, rangeOfMotion: 14, progressiveOverload: 14, stability: 9, learningEase: 9, equipmentAccess: 16, lateralityFit: 5, adjustability: 10, scenarioFit: 5 },
  gym: { targetMatch: 20, rangeOfMotion: 14, progressiveOverload: 17, stability: 12, learningEase: 7, equipmentAccess: 8, lateralityFit: 5, adjustability: 12, scenarioFit: 5 },
  isolation: { targetMatch: 28, rangeOfMotion: 16, progressiveOverload: 12, stability: 16, learningEase: 9, equipmentAccess: 4, lateralityFit: 5, adjustability: 8, scenarioFit: 2 },
  'low-stability': { targetMatch: 18, rangeOfMotion: 12, progressiveOverload: 10, stability: 28, learningEase: 14, equipmentAccess: 5, lateralityFit: 5, adjustability: 7, scenarioFit: 1 },
  unilateral: { targetMatch: 17, rangeOfMotion: 12, progressiveOverload: 10, stability: 8, learningEase: 8, equipmentAccess: 8, lateralityFit: 5, adjustability: 12, scenarioFit: 20 },
  progression: { targetMatch: 14, rangeOfMotion: 12, progressiveOverload: 16, stability: 8, learningEase: 8, equipmentAccess: 8, lateralityFit: 5, adjustability: 16, scenarioFit: 13 }
};

const metricReasons: Record<Metric, string> = {
  targetMatch: '目标肌群匹配明确',
  rangeOfMotion: '可在较完整幅度内保持张力',
  progressiveOverload: '便于逐步增加训练负荷',
  stability: '动作稳定性较好，便于专注目标肌群',
  learningEase: '动作学习成本相对较低',
  equipmentAccess: '器械条件与当前场景匹配',
  lateralityFit: '单侧或双侧形式与目标匹配',
  adjustability: '重量或动作难度容易调整',
  scenarioFit: '与当前训练目标高度匹配',
};

export function hasMissingExerciseFacility(exercise: NormalizedExercise, facilities?: ExerciseFacilityAvailability): boolean {
  return !!facilities?.unavailable?.length && checkExerciseFacilities(exercise, facilities).missing.length > 0;
}

export function isRecommendationCandidate(exercise: NormalizedExercise, profile: UserProfile, facilities?: ExerciseFacilityAvailability): boolean {
  return equipmentStatus(exercise, profile, facilities).level !== 'blocked';
}

function equipmentStatus(exercise: NormalizedExercise, profile: UserProfile, facilities?: ExerciseFacilityAvailability) {
  if (profile.excludedEquipment.includes(exercise.equipment)) return { level: 'blocked', reason: '主器械已排除' } as const;
  if (exercise.movementPatterns.some((pattern) => profile.avoidedPatterns.includes(pattern))) return { level: 'blocked', reason: '包含已回避的动作模式' } as const;
  if (!profile.availableEquipment.includes(exercise.equipment)) return { level: 'blocked', reason: '主器械未列为可用' } as const;
  if (!exercise.environment.includes(profile.location)) return { level: 'blocked', reason: '动作与当前场地不匹配' } as const;

  const { required, missing, unknown } = checkExerciseFacilities(exercise, facilities);
  if (required.includes('leg-curl-machine')) {
    if (profile.excludedEquipment.includes('leverage machine')) return { level: 'blocked', reason: '原文要求腿弯举器械，该类器械已排除' } as const;
    if (unknown.includes('leg-curl-machine') && !profile.availableEquipment.includes('leverage machine')) {
      return { level: 'blocked', reason: '原文要求腿弯举器械，当前器械未列为可用' } as const;
    }
  }
  if (missing.length) return { level: 'blocked', reason: `缺少${missing.map((facility) => exerciseFacilityLabels[facility]).join('、')}` } as const;
  const pending = unknown.length ? `需确认${unknown.map((facility) => exerciseFacilityLabels[facility]).join('、')}` : '';
  const conflict = getExerciseSourceConflict(exercise.id);
  if (conflict) {
    const reason = 'equipment' in conflict ? `器械标注待复核，原文要求${conflict.equipment}` : '动作资料有分歧，待复核';
    return { level: 'blocked', reason: [reason, pending].filter(Boolean).join(' · ') } as const;
  }
  if (pending) return { level: 'unknown', reason: pending } as const;
  return { level: 'matched', reason: '' } as const;
}

function difficultyGap(exercise: NormalizedExercise, profile: UserProfile): number {
  return Math.max(0, experienceOrder[exercise.difficulty] - experienceOrder[profile.experience]);
}

export function recommendationEquipmentCondition(exercise: NormalizedExercise, profile: UserProfile, facilities?: ExerciseFacilityAvailability): string {
  return equipmentStatus(exercise, profile, facilities).reason;
}

export function recommendationNotice(exercise: NormalizedExercise, profile: UserProfile, facilities?: ExerciseFacilityAvailability): string {
  return [recommendationEquipmentCondition(exercise, profile, facilities), difficultyGap(exercise, profile) ? '难度高于当前经验' : '']
    .filter(Boolean).join(' · ');
}

function scenarioMetric(exercise: NormalizedExercise, goal: TrainingGoal): number {
  if (goal === 'home') return exercise.environment.includes('home') ? 100 : 15;
  if (goal === 'bodyweight') return exercise.equipment === 'body weight' ? 100 : 20;
  if (goal === 'dumbbell') return exercise.equipment === 'dumbbell' ? 100 : 30;
  if (goal === 'gym') return exercise.environment.includes('gym') ? 90 : 45;
  if (goal === 'beginner') return exercise.difficulty === 'beginner' ? 100 : exercise.difficulty === 'intermediate' ? 58 : 20;
  if (goal === 'isolation') return exercise.exerciseType === 'isolation' ? 100 : 35;
  if (goal === 'low-stability') return ['leverage machine', 'cable', 'sled machine'].includes(exercise.equipment) ? 100 : 45;
  if (goal === 'unilateral') return exercise.laterality === 'unilateral' ? 100 : exercise.laterality === 'alternating' ? 80 : 35;
  if (goal === 'strength') return exercise.exerciseType === 'compound' && ['barbell', 'dumbbell', 'trap bar'].includes(exercise.equipment) ? 100 : 55;
  if (goal === 'progression') return exercise.difficulty === 'advanced' ? 88 : exercise.difficulty === 'intermediate' ? 100 : 65;
  return exercise.exerciseType === 'isolation' || exercise.exerciseType === 'compound' ? 86 : 45;
}

function buildBreakdown(exercise: NormalizedExercise, goal: TrainingGoal, profile: UserProfile, equipmentAccess: number): RecommendationBreakdown {
  const machine = ['leverage machine', 'sled machine', 'smith machine', 'assisted'].includes(exercise.equipment);
  const freeWeight = ['barbell', 'dumbbell', 'kettlebell', 'ez barbell'].includes(exercise.equipment);
  const learningEaseByExperience = {
    beginner: exercise.difficulty === 'beginner' ? 96 : exercise.difficulty === 'intermediate' ? 58 : 24,
    intermediate: exercise.difficulty === 'beginner' ? 90 : exercise.difficulty === 'intermediate' ? 84 : 54,
    advanced: exercise.difficulty === 'beginner' ? 82 : exercise.difficulty === 'intermediate' ? 90 : 86,
  };
  const preferredPartBonus = profile.preferredBodyParts.includes(exercise.bodyPart) ? 8 : 0;
  return {
    targetMatch: exercise.target === 'unknown' ? 45 : 92,
    rangeOfMotion: /full range/.test(exercise.name) ? 96 : exercise.exerciseType === 'mobility' ? 88 : 78,
    progressiveOverload: machine || freeWeight || exercise.equipment === 'cable' ? 92 : exercise.equipment === 'body weight' ? 62 : 74,
    stability: machine ? 96 : exercise.equipment === 'cable' ? 86 : exercise.equipment === 'barbell' ? 70 : exercise.equipment === 'dumbbell' ? 64 : 60,
    learningEase: learningEaseByExperience[profile.experience],
    equipmentAccess,
    lateralityFit: goal === 'unilateral'
      ? exercise.laterality === 'unilateral' ? 100 : exercise.laterality === 'alternating' ? 82 : 35
      : exercise.laterality === 'bilateral' ? 90 : 82,
    adjustability: machine || exercise.equipment === 'cable' || exercise.equipment === 'dumbbell' ? 92 : exercise.equipment === 'body weight' ? 70 : 78,
    scenarioFit: Math.min(100, scenarioMetric(exercise, goal) + preferredPartBonus),
  };
}

function scoreBreakdown(breakdown: RecommendationBreakdown, weights: Weights): number {
  const total = (Object.keys(weights) as Metric[]).reduce(
    (sum, metric) => sum + breakdown[metric] * weights[metric],
    0,
  );
  return Math.round(total / 100);
}

export function scoreExercise(
  exercise: NormalizedExercise,
  goal: TrainingGoal,
  profile: UserProfile,
  facilities?: ExerciseFacilityAvailability,
): RecommendationRank {
  const equipment = equipmentStatus(exercise, profile, facilities);
  const gap = difficultyGap(exercise, profile);
  const notice = [equipment.reason, gap ? '难度高于当前经验' : ''].filter(Boolean).join(' · ');
  const equipmentAccess = equipment.level === 'blocked' ? 0 : equipment.level === 'unknown' ? 38 : exercise.equipment === 'body weight' ? 100 : 95;
  const breakdown = buildBreakdown(exercise, goal, profile, equipmentAccess);
  const algorithmScore = scoreBreakdown(breakdown, weightsByGoal[goal]);
  const enrichment = getExerciseEnrichment(exercise);
  const curatedProfile = enrichment.recommendationProfiles[goal];
  const weightedScore = curatedProfile
    ? Math.round(algorithmScore * 0.7 + curatedProfile.score * 0.3)
    : algorithmScore;
  const score = Math.min(100, weightedScore + (enrichment.confidence === 'curated' ? 2 : 0));
  const highestMetrics = (Object.keys(breakdown) as Metric[])
    .filter((metric) => (equipment.level === 'matched' || metric !== 'equipmentAccess' && metric !== 'scenarioFit')
      && (!gap || metric !== 'learningEase'))
    .sort((a, b) => breakdown[b] - breakdown[a])
    .slice(0, 2);
  const limitations = [...(notice ? [notice] : []), ...(curatedProfile?.limitations ?? [])];
  if (exercise.difficulty === 'advanced' && !gap) limitations.push('技术门槛较高，需要循序渐进');
  if (exercise.equipment === 'body weight') limitations.push('精细增加负荷不如配重器械直观');

  return {
    exercise,
    score,
    priorityPenalty: 2 * gap + Number(equipment.level === 'unknown'),
    breakdown,
    reasons: [...new Set([...(notice ? [notice] : curatedProfile?.reasons ?? []), ...highestMetrics.map((metric) => metricReasons[metric])])].slice(0, 3),
    limitations: [...new Set(limitations)].slice(0, 2),
  };
}

export function compareRecommendationRank(a: RecommendationRank, b: RecommendationRank): number {
  return a.priorityPenalty - b.priorityPenalty || b.score - a.score || a.exercise.id.localeCompare(b.exercise.id);
}

export function rankExercises(
  items: NormalizedExercise[],
  goal: TrainingGoal,
  profile: UserProfile,
  limit = 20,
  facilities?: ExerciseFacilityAvailability,
): RecommendationRank[] {
  return items
    .filter((exercise) => isRecommendationCandidate(exercise, profile, facilities))
    .map((exercise) => scoreExercise(exercise, goal, profile, facilities))
    .sort(compareRecommendationRank)
    .slice(0, limit);
}

export function isExerciseExcluded(exercise: Pick<NormalizedExercise, 'equipment' | 'movementPatterns'>, profile: UserProfile): boolean {
  return profile.excludedEquipment.includes(exercise.equipment) ||
    exercise.movementPatterns.some((pattern) => profile.avoidedPatterns.includes(pattern));
}

export function isExerciseAvailable(exercise: NormalizedExercise, profile: UserProfile): boolean {
  return !isExerciseExcluded(exercise, profile) &&
    profile.availableEquipment.includes(exercise.equipment) &&
    exercise.environment.includes(profile.location);
}

export function matchesMuscle(exercise: NormalizedExercise, aliases: string[]): boolean {
  const terms = [exercise.target, exercise.muscleGroup, ...exercise.secondaryMuscles];
  return aliases.some((alias) => terms.includes(alias));
}

export function rankExercisesForMuscle(
  items: NormalizedExercise[],
  aliases: string[],
  goal: TrainingGoal,
  profile: UserProfile,
  limit = 20,
  facilities?: ExerciseFacilityAvailability,
): RecommendationRank[] {
  const matched = items.filter((exercise) => matchesMuscle(exercise, aliases));
  return rankExercises(matched, goal, profile, limit, facilities);
}
