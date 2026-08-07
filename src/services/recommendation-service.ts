import { getExerciseEnrichment } from '@/data';
import type {
  NormalizedExercise,
  RankedExercise,
  RecommendationBreakdown,
  TrainingGoal,
} from '@/types/exercise';
import type { UserProfile } from '@/types/profile';

type Metric = keyof RecommendationBreakdown;
type Weights = Record<Metric, number>;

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

function equipmentMetric(exercise: NormalizedExercise, profile: UserProfile): number {
  if (exercise.equipment === 'body weight') return 100;
  if (profile.excludedEquipment.includes(exercise.equipment)) return 0;
  if (profile.availableEquipment.includes(exercise.equipment)) return 95;
  if (profile.location === 'gym') return 78;
  return exercise.environment.includes(profile.location) ? 68 : 18;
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

function buildBreakdown(exercise: NormalizedExercise, goal: TrainingGoal, profile: UserProfile): RecommendationBreakdown {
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
    equipmentAccess: equipmentMetric(exercise, profile),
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
): RankedExercise {
  const breakdown = buildBreakdown(exercise, goal, profile);
  const algorithmScore = scoreBreakdown(breakdown, weightsByGoal[goal]);
  const enrichment = getExerciseEnrichment(exercise);
  const curatedProfile = enrichment.recommendationProfiles[goal];
  const weightedScore = curatedProfile
    ? Math.round(algorithmScore * 0.7 + curatedProfile.score * 0.3)
    : algorithmScore;
  const score = Math.min(100, weightedScore + (enrichment.confidence === 'curated' ? 2 : 0));
  const highestMetrics = (Object.keys(breakdown) as Metric[])
    .sort((a, b) => breakdown[b] - breakdown[a])
    .slice(0, 2);
  const limitations: string[] = [...(curatedProfile?.limitations ?? [])];
  if (breakdown.equipmentAccess < 50) limitations.push('当前器械条件下不易完成');
  if (exercise.difficulty === 'advanced') limitations.push('技术门槛较高，需要循序渐进');
  if (exercise.equipment === 'body weight') limitations.push('精细增加负荷不如配重器械直观');

  return {
    exercise,
    score,
    breakdown,
    reasons: [...new Set([...(curatedProfile?.reasons ?? []), ...highestMetrics.map((metric) => metricReasons[metric])])].slice(0, 3),
    limitations: [...new Set(limitations)].slice(0, 2),
  };
}

export function rankExercises(
  items: NormalizedExercise[],
  goal: TrainingGoal,
  profile: UserProfile,
  limit = 20,
): RankedExercise[] {
  return items
    .filter(
      (exercise) =>
        !profile.excludedEquipment.includes(exercise.equipment) &&
        !exercise.movementPatterns.some((pattern) => profile.avoidedPatterns.includes(pattern)),
    )
    .map((exercise) => scoreExercise(exercise, goal, profile))
    .sort((a, b) => b.score - a.score || a.exercise.id.localeCompare(b.exercise.id))
    .slice(0, limit);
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
): RankedExercise[] {
  const matched = items.filter((exercise) => matchesMuscle(exercise, aliases));
  return rankExercises(matched, goal, profile, limit);
}
