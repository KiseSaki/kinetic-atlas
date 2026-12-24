import type { CatalogExercise, ExerciseFilters, ExerciseType } from '@/types/exercise';

export interface ExerciseFilterRouteParams {
  equipment?: string | string[];
  beginner?: string | string[];
  type?: string | string[];
}

export const libraryQuickFilters = [
  { label: '徒手训练', params: { equipment: 'body weight' } },
  { label: '哑铃训练', params: { equipment: 'dumbbell' } },
  { label: '杠铃训练', params: { equipment: 'barbell' } },
  { label: '固定器械', params: { equipment: 'leverage machine' } },
  { label: '绳索训练', params: { equipment: 'cable' } },
  { label: '弹力带', params: { equipment: 'band' } },
  { label: '新手动作', params: { beginner: '1' } },
  { label: '复合动作', params: { type: 'compound' } },
  { label: '孤立动作', params: { type: 'isolation' } },
] as const;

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

/** 动作库地址与快捷入口共用同一组筛选参数。 */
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

function includesEverySelected(value: string | string[] | undefined, selected: string[]): boolean {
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

export function matchesSearch(exercise: CatalogExercise, query: string): boolean {
  const tokens = normalizeQuery('source' in exercise ? query.normalize('NFKC') : query);
  return !tokens.length || tokens.every((token) => exercise.searchText.includes(token));
}

export function searchScore(exercise: CatalogExercise, query: string): number {
  const custom = 'source' in exercise;
  const normalized = (custom ? query.normalize('NFKC') : query).trim().toLowerCase();
  if (!normalized) return 0;
  const english = (custom ? exercise.name.normalize('NFKC') : exercise.name).toLowerCase();
  const chinese = (custom ? exercise.chineseName.normalize('NFKC') : exercise.chineseName).toLowerCase();
  if (chinese === normalized || english === normalized) return 100;
  if (chinese.startsWith(normalized) || english.startsWith(normalized)) return 70;
  if (chinese.includes(normalized) || english.includes(normalized)) return 50;
  return matchesSearch(exercise, query) ? 20 : -1;
}

export function filterExercises<T extends CatalogExercise>(
  items: readonly T[],
  query: string,
  filters: ExerciseFilters,
): T[] {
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
