import { exerciseById, exercises, muscleTaxonomy } from '@/data';
import type { CatalogExercise, CustomExercise, CustomExerciseCatalogItem, CustomExerciseInput } from '@/types/exercise';
import { equipmentLabel, equipmentTaxonomy } from '@/utils/labels';

const muscles = new Map(muscleTaxonomy.map((muscle) => [muscle.id, muscle]));
const equipment = new Set([...Object.keys(equipmentTaxonomy), ...exercises.map((exercise) => exercise.equipment)]);
const types: readonly string[] = ['compound', 'isolation', 'cardio', 'mobility'];
const lateralities: readonly string[] = ['bilateral', 'unilateral', 'alternating'];
const bodyParts: Record<string, string> = {
  'pectoralis-major': 'chest', 'upper-chest': 'chest', 'mid-chest': 'chest', 'lower-chest': 'chest',
  latissimus: 'back', trapezius: 'back', rhomboids: 'back', 'erector-spinae': 'back',
  'front-deltoid': 'shoulders', 'side-deltoid': 'shoulders', 'rear-deltoid': 'shoulders',
  biceps: 'upper arms', triceps: 'upper arms', forearms: 'lower arms',
  'rectus-abdominis': 'waist', obliques: 'waist', 'transverse-abdominis': 'waist',
  'glute-max': 'upper legs', 'glute-med': 'upper legs', quadriceps: 'upper legs', hamstrings: 'upper legs', adductors: 'upper legs',
  gastrocnemius: 'lower legs', soleus: 'lower legs',
};
const empty: CustomExercise[] = [];

export interface CustomExerciseIssue {
  field: keyof CustomExerciseInput;
  message: string;
}

export type CustomExerciseSaveResult =
  | { status: 'saved' | 'unchanged'; exercise: CustomExercise }
  | { status: 'blocked'; message: string; field?: keyof CustomExerciseInput };

export function customExerciseNameKey(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
}

export function normalizeCustomExerciseInput(input: CustomExerciseInput): CustomExerciseInput {
  const englishName = input.englishName?.trim();
  const note = input.note?.trim();
  return {
    chineseName: input.chineseName.trim(), exerciseType: input.exerciseType, muscleId: input.muscleId,
    equipment: input.equipment, laterality: input.laterality,
    ...(englishName ? { englishName } : {}), ...(note ? { note } : {}),
  };
}

export function validateCustomExerciseInput(
  input: CustomExerciseInput, items: readonly CustomExercise[] = empty, exceptId?: string,
): CustomExerciseIssue | null {
  if (typeof input.chineseName !== 'string' || !input.chineseName.trim()) return { field: 'chineseName', message: '请输入动作中文名。' };
  if (input.englishName !== undefined && typeof input.englishName !== 'string') return { field: 'englishName', message: '请输入有效的英文名。' };
  if (!types.includes(input.exerciseType)) return { field: 'exerciseType', message: '请选择动作类型。' };
  if (!muscles.has(input.muscleId)) return { field: 'muscleId', message: '请选择主要训练肌群。' };
  if (!equipment.has(input.equipment)) return { field: 'equipment', message: '请选择所需器械。' };
  if (!lateralities.includes(input.laterality)) return { field: 'laterality', message: '请选择动作侧别。' };
  if (input.note !== undefined && typeof input.note !== 'string') return { field: 'note', message: '请输入有效的私人备注。' };
  const previous = items.find(({ id }) => id === exceptId);
  for (const field of ['chineseName', 'englishName'] as const) {
    const key = customExerciseNameKey(input[field] ?? '');
    if (!key || key === customExerciseNameKey(previous?.[field] ?? '')) continue;
    const duplicate = items.some((item) => item.id !== exceptId && [item.chineseName, item.englishName].some((name) => name && customExerciseNameKey(name) === key));
    if (duplicate) return { field, message: '已有同名自定义动作，请更换名称。' };
  }
  return null;
}

function isCustomExerciseTimestamp(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/u.test(value) && Number.isFinite(Date.parse(value));
}

/** 只读入已定义的字段。跨设备独立创建的同名动作仍由各自的 ID 区分。 */
export function readCustomExercises(value: unknown): CustomExercise[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('自定义动作资料格式无效。');
  const ids = new Set<string>();
  return value.map((entry: unknown) => {
    const item = entry as CustomExercise | null;
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !/^custom-[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(item.id)
      || ids.has(item.id) || !isCustomExerciseTimestamp(item.createdAt) || !isCustomExerciseTimestamp(item.updatedAt)
      || (item.archivedAt !== undefined && !isCustomExerciseTimestamp(item.archivedAt)) || validateCustomExerciseInput(item)) {
      throw new Error('自定义动作资料无效或标识重复。');
    }
    ids.add(item.id);
    return {
      ...normalizeCustomExerciseInput(item), id: item.id, createdAt: item.createdAt, updatedAt: item.updatedAt,
      ...(item.archivedAt ? { archivedAt: item.archivedAt } : {}),
    };
  });
}

export interface ExerciseCatalog {
  all: readonly CatalogExercise[];
  selectable: readonly CatalogExercise[];
  byId: ReadonlyMap<string, CatalogExercise>;
  selectableById: ReadonlyMap<string, CatalogExercise>;
  customById: ReadonlyMap<string, CustomExercise>;
}

const catalogCache = new WeakMap<readonly CustomExercise[], ExerciseCatalog>();

function catalogItem(item: CustomExercise): CustomExerciseCatalogItem {
  const muscleName = muscles.get(item.muscleId)?.zh ?? item.muscleId;
  return {
    id: item.id, source: 'custom', chineseName: item.chineseName, name: item.englishName ?? '', category: '自定义',
    target: item.muscleId, muscleId: item.muscleId, muscleName, muscleGroup: muscleName,
    bodyPart: bodyParts[item.muscleId] ?? '', secondaryMuscles: [], environment: [], movementPatterns: [],
    equipment: item.equipment, exerciseType: item.exerciseType, laterality: item.laterality, createdAt: item.createdAt,
    searchText: customExerciseNameKey([item.chineseName, item.englishName, muscleName, item.muscleId, item.equipment, equipmentLabel(item.equipment)].filter(Boolean).join(' ')),
    ...(item.archivedAt ? { archivedAt: item.archivedAt } : {}),
  };
}

/** 历史可找归档项，选择器只列当前可选项。普通目录条目不带本机私有备注。 */
export function exerciseCatalog(custom: readonly CustomExercise[] = empty): ExerciseCatalog {
  const cached = catalogCache.get(custom);
  if (cached) return cached;
  const items = custom.map(catalogItem);
  const selectable = items.filter((item) => !item.archivedAt);
  const extend = (additional: readonly CatalogExercise[]) =>
    new Map<string, CatalogExercise>([...exerciseById, ...additional.map((item) => [item.id, item] as const)]);
  const value = {
    all: items.length ? [...exercises, ...items] : exercises,
    selectable: selectable.length ? [...exercises, ...selectable] : exercises,
    byId: items.length ? extend(items) : exerciseById,
    selectableById: selectable.length ? extend(selectable) : exerciseById,
    customById: new Map(custom.map((item) => [item.id, item])),
  };
  catalogCache.set(custom, value);
  return value;
}

export function isCustomExerciseItem(item: CatalogExercise): item is CustomExerciseCatalogItem {
  return 'source' in item;
}
