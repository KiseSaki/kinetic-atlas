import type { ExerciseFilters, ExerciseType, NormalizedExercise } from '@/types/exercise';

export interface ExerciseFilterRouteParams {
  equipment?: string | string[];
  beginner?: string | string[];
  type?: string | string[];
}

export const emptyFilters: ExerciseFilters = {
  bodyParts: [],
  targets: [],
  secondaryMuscles: [],
  equipment: [],
  difficulties: [],
  exerciseTypes: [],
  lateralities: [],
  movementPatterns: [],
  environments: [],
  beginnerOnly: false,
  bodyweightOnly: false,
};

function firstRouteParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}

/** 将首页快捷入口参数转换为动作库筛选，供页面重复进入时重新应用。 */
export function filtersFromRouteParams(params: ExerciseFilterRouteParams): ExerciseFilters {
  const equipment = firstRouteParam(params.equipment);
  const exerciseType = firstRouteParam(params.type);
  return {
    ...emptyFilters,
    equipment: equipment ? [equipment] : [],
    beginnerOnly: firstRouteParam(params.beginner) === '1',
    exerciseTypes: exerciseType ? [exerciseType as ExerciseType] : [],
  };
}

function includesEverySelected(value: string | string[], selected: string[]): boolean {
  if (!selected.length) return true;
  const values = Array.isArray(value) ? value : [value];
  return selected.some((item) => values.includes(item));
}

function normalizeQuery(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

export function matchesSearch(exercise: NormalizedExercise, query: string): boolean {
  const tokens = normalizeQuery(query);
  return !tokens.length || tokens.every((token) => exercise.searchText.includes(token));
}

export function searchScore(exercise: NormalizedExercise, query: string): number {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return 0;
  const english = exercise.name.toLowerCase();
  const chinese = exercise.chineseName.toLowerCase();
  if (chinese === normalized || english === normalized) return 100;
  if (chinese.startsWith(normalized) || english.startsWith(normalized)) return 70;
  if (chinese.includes(normalized) || english.includes(normalized)) return 50;
  return matchesSearch(exercise, query) ? 20 : -1;
}

export function filterExercises(
  items: NormalizedExercise[],
  query: string,
  filters: ExerciseFilters,
): NormalizedExercise[] {
  const result = items.filter((exercise) => {
    if (!matchesSearch(exercise, query)) return false;
    if (!includesEverySelected(exercise.bodyPart, filters.bodyParts)) return false;
    if (!includesEverySelected(exercise.target, filters.targets)) return false;
    if (!includesEverySelected(exercise.secondaryMuscles, filters.secondaryMuscles)) return false;
    if (!includesEverySelected(exercise.equipment, filters.equipment)) return false;
    if (!includesEverySelected(exercise.difficulty, filters.difficulties)) return false;
    if (!includesEverySelected(exercise.exerciseType, filters.exerciseTypes)) return false;
    if (!includesEverySelected(exercise.laterality, filters.lateralities)) return false;
    if (!includesEverySelected(exercise.movementPatterns, filters.movementPatterns)) return false;
    if (!includesEverySelected(exercise.environment, filters.environments)) return false;
    if (filters.beginnerOnly && !exercise.isBeginnerFriendly) return false;
    if (filters.bodyweightOnly && exercise.equipment !== 'body weight') return false;
    return true;
  });

  if (!query.trim()) return result;
  return result.sort((a, b) => searchScore(b, query) - searchScore(a, query));
}

export function countActiveFilters(filters: ExerciseFilters): number {
  return Object.values(filters).reduce<number>((count, value) => {
    if (Array.isArray(value)) return count + value.length;
    return count + (value ? 1 : 0);
  }, 0);
}
