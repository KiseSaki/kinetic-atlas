import { getExerciseTeaching } from '@/data';
import { exerciseCatalog, isCustomExerciseItem } from '@/services/custom-exercise-service';
import { requiredExerciseFacilities } from '@/services/exercise-facility-service';
import { isExerciseExcluded, isRecommendationCandidate } from '@/services/recommendation-service';
import { completedWorkoutExercises, newestWorkoutLogs } from '@/services/training-cycle-service';
import { findWorkoutExerciseCandidates } from '@/services/workout-exercise-eligibility';
import type { CatalogExercise } from '@/types/exercise';
import type { UserProfile } from '@/types/profile';
import type { WorkoutLog } from '@/types/training';

export type ExerciseQuickSource = 'recent' | 'frequent' | 'favorites';

export interface ExerciseQuickPicks {
  all: string[];
  recent: string[];
  frequent: string[];
  favorites: string[];
  sourcesById: ReadonlyMap<string, readonly ExerciseQuickSource[]>;
}

const QUICK_HISTORY_LIMIT = 20;
// 按动作 ID 选用已有中文步骤，避免从默认目录顺序挑出中级动作。
const firstSetExerciseIds = ['0659', '0662', '0294', '0334'];

export function firstSetExerciseChoices(profile: UserProfile, catalog = exerciseCatalog()) {
  return firstSetExerciseIds.flatMap((id) => {
    const exercise = catalog.selectableById.get(id);
    if (!exercise || isCustomExerciseItem(exercise) || !exercise.isBeginnerFriendly || exercise.difficulty !== 'beginner'
      || !isRecommendationCandidate(exercise, profile)) return [];
    const teaching = getExerciseTeaching(exercise);
    const facilities = requiredExerciseFacilities(exercise);
    if (teaching.steps.language !== 'zh' || !teaching.steps.values.length || facilities.some((item) => item !== 'wall')) return [];
    return [{ id, requiresWall: facilities.includes('wall'), steps: teaching.steps.values }];
  });
}

/** 首次记录和自由训练中的追加共用候选清单，保留超出偏好的本次提示。 */
export function freeWorkoutPickerOptions(profile: UserProfile, catalog = exerciseCatalog()) {
  const { candidates } = findWorkoutExerciseCandidates({ kind: 'free-add', profile }, '', catalog);
  return {
    exercises: candidates.map(({ exercise }) => exercise),
    notices: new Map(candidates.filter(({ reason }) => reason).map(({ exercise, reason }) => [exercise.id, reason])),
  };
}

/** 用生效历史中的实际完成统计，每场同一动作只计一次。 */
export function exerciseQuickPicks(logs: readonly WorkoutLog[], favoriteIds: readonly string[], catalog = exerciseCatalog()): ExerciseQuickPicks {
  const frequency = new Map<string, number>();
  const visitedLogs = new Set<string>();
  for (const log of newestWorkoutLogs(logs)) {
    if (visitedLogs.has(log.id)) continue;
    visitedLogs.add(log.id);
    const exercises = new Set(completedWorkoutExercises(log.exercises).map(({ exerciseId }) => exerciseId));
    for (const id of exercises) {
      if (catalog.selectableById.has(id)) frequency.set(id, (frequency.get(id) ?? 0) + 1);
    }
  }
  const recent = [...frequency.keys()].slice(0, QUICK_HISTORY_LIMIT);
  // 同频按最近实际训练排序。排序稳定，保留同场动作的记录顺序。
  const frequent = [...frequency.entries()].sort((left, right) => right[1] - left[1]).slice(0, QUICK_HISTORY_LIMIT).map(([id]) => id);
  const favorites = [...new Set(favoriteIds.filter((id) => catalog.selectableById.has(id)))];
  const sourcesById = new Map<string, ExerciseQuickSource[]>();
  for (const [source, ids] of [['recent', recent], ['frequent', frequent], ['favorites', favorites]] as const) {
    for (const id of ids) {
      const sources = sourcesById.get(id);
      if (sources) sources.push(source);
      else sourcesById.set(id, [source]);
    }
  }
  return { all: [...sourcesById.keys()], recent, frequent, favorites, sourcesById };
}

/** 只重排符合条件的动作。关键词搜索时保留原搜索相关度顺序。 */
export function arrangeExercisePickerRows<T>(
  eligible: readonly T[], idOf: (item: T) => string, orderedIds?: readonly string[], searching = false,
): T[] {
  const allowed = orderedIds ? new Set(orderedIds) : undefined;
  const byId = new Map<string, T>();
  for (const item of eligible) {
    const id = idOf(item);
    if ((!allowed || allowed.has(id)) && !byId.has(id)) byId.set(id, item);
  }
  if (searching || !allowed) return [...byId.values()];
  return [...allowed].flatMap((id) => byId.has(id) ? [byId.get(id)!] : []);
}

/** 手编未来计划可选择不同场地器械，仍遵守明确设为排除的项目。 */
export function canPickPlanExercise(exercise: CatalogExercise, profile: UserProfile): boolean {
  return isCustomExerciseItem(exercise) ? !exercise.archivedAt && !profile.excludedEquipment.includes(exercise.equipment)
    : !isExerciseExcluded(exercise, profile);
}
