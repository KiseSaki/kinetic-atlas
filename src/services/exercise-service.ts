import { exerciseById, exercises, getExerciseEnrichment, getExerciseTeaching } from '@/data';
import { rankExercises, recommendationNotice } from '@/services/recommendation-service';
import type { NormalizedExercise, TrainingGoal } from '@/types/exercise';
import type { UserProfile } from '@/types/profile';
import { targetLabel } from '@/utils/labels';

export const alternativeCategories = [
  { value: 'sameTarget', label: '同目标肌群' },
  { value: 'samePattern', label: '同动作模式' },
  { value: 'beginner', label: '新手友好' },
  { value: 'bodyweight', label: '徒手' },
  { value: 'dumbbell', label: '哑铃' },
  { value: 'machine', label: '固定器械' },
  { value: 'regression', label: '退阶' },
  { value: 'progression', label: '进阶' },
] as const;

export type AlternativeCategory = (typeof alternativeCategories)[number]['value'];

export async function loadExercises(): Promise<NormalizedExercise[]> {
  return exercises;
}

export async function loadExercise(id: string): Promise<NormalizedExercise> {
  const exercise = exerciseById.get(id);
  if (!exercise) throw new Error('未找到该动作');
  return exercise;
}

export function exercisePurpose(exercise: NormalizedExercise) {
  // 1587 等体式序列的原始分类是孤立动作，教学却是保持拉伸。勿将“感到拉伸”的力量动作一并剔除。
  if (exercise.exerciseType === 'mobility' || /stretch|\bpose sequence\b/i.test(exercise.name)) return 'mobility';
  return exercise.exerciseType === 'cardio' ? 'cardio' : 'resistance';
}

/** 动作库的短推荐先覆盖不同主练目标，同等条件下优先选偏好部位。 */
export function rankLibraryRecommendations(items: readonly NormalizedExercise[], goal: TrainingGoal, profile: UserProfile) {
  const maxItems = 6;
  const resistance = items.filter((exercise) => exercisePurpose(exercise) === 'resistance');
  const ranked = rankExercises(resistance, goal, profile, resistance.length);
  const preferred = new Set(profile.preferredBodyParts);
  const ordered = [...ranked].sort((left, right) => left.priorityPenalty - right.priorityPenalty
    || Number(preferred.has(right.exercise.bodyPart)) - Number(preferred.has(left.exercise.bodyPart)));
  const selections: typeof ranked = [];
  const targets = new Set<string>();
  for (const item of ordered) {
    if (targets.has(item.exercise.target)) continue;
    selections.push(item);
    if (selections.length === maxItems) return selections;
    targets.add(item.exercise.target);
  }
  return [...selections, ...ranked.filter((item) => !selections.includes(item)).slice(0, maxItems - selections.length)];
}

export function exerciseAlternatives(exercise: NormalizedExercise, category: AlternativeCategory, profile: UserProfile) {
  const teaching = getExerciseTeaching(exercise);
  const relationIds = category === 'regression' ? teaching.regressions : category === 'progression' ? teaching.progressions : null;
  const related = relationIds ? new Set(relationIds) : null;
  const documented = category === 'sameTarget' ? new Set(getExerciseEnrichment(exercise).alternatives) : null;
  const purpose = exercisePurpose(exercise);
  const eligible = exercises.filter((candidate) => {
    if (candidate.id === exercise.id || candidate.target !== exercise.target || exercisePurpose(candidate) !== purpose) return false;
    if (related) return related.has(candidate.id);
    if (category === 'samePattern') return candidate.movementPatterns.some((pattern) => pattern !== '其他' && exercise.movementPatterns.includes(pattern));
    if (category === 'beginner') return candidate.isBeginnerFriendly;
    if (category === 'bodyweight') return candidate.equipment === 'body weight';
    if (category === 'dumbbell') return candidate.equipment === 'dumbbell';
    if (category === 'machine') return ['leverage machine', 'sled machine', 'smith machine', 'assisted'].includes(candidate.equipment);
    return true;
  });
  const ranked = rankExercises(eligible, profile.goal, profile, eligible.length);
  const ordered = documented ? ranked.sort((left, right) => left.priorityPenalty - right.priorityPenalty
    || Number(documented.has(right.exercise.id)) - Number(documented.has(left.exercise.id))) : ranked;

  return ordered.slice(0, 6).map(({ exercise: candidate }) => {
    const sharedPattern = candidate.movementPatterns.find((pattern) => pattern !== '其他' && exercise.movementPatterns.includes(pattern));
    const sameTarget = purpose === 'mobility' ? `同一活动目标 · ${targetLabel(exercise.target)}` : `同练${targetLabel(exercise.target)}`;
    const reason = category === 'regression' ? '专项资料收录的退阶动作' : category === 'progression' ? '专项资料收录的进阶动作'
      : category === 'beginner' ? `${sameTarget} · 新手友好` : sharedPattern ? `${sameTarget} · ${sharedPattern}` : sameTarget;
    return { exercise: candidate, reason: [reason, recommendationNotice(candidate, profile)].filter(Boolean).join(' · ') };
  });
}
