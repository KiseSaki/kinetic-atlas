import { exerciseById } from '@/data';
import { exerciseCatalog, isCustomExerciseItem, validateCustomExerciseInput, type ExerciseCatalog } from '@/services/custom-exercise-service';
import { isSplitCount, validatePlanInput, validatePrescription } from '@/services/training-cycle-service';
import { isPlanSupersets } from '@/services/workout-superset-service';
import type { CatalogExercise, CustomExercise, CustomExerciseInput } from '@/types/exercise';
import type { ExercisePrescription, PlanSession, SplitCount, TrainingPlan } from '@/types/training';

export const PLAN_FILE_FORMAT = 'kinetic-atlas-plan';
export const PLAN_FILE_VERSION = 2;
export const PLAN_FILE_MAX_BYTES = 256 * 1024;
const MAX_DEPTH = 7;
const MAX_UNIT_EXERCISES = 64;
const MAX_CUSTOM_EXERCISES = 7 * MAX_UNIT_EXERCISES;
const MAX_NAME_LENGTH = 160;

type PlanFilePrescription = Omit<ExercisePrescription, 'note'>;
type PlanFileCustomExercise = Omit<CustomExerciseInput, 'note'> & { ref: string };
type PlanFileSuperset = { exerciseIndexes: number[]; roundRestSeconds: number };

export interface PlanFileDocument {
  format: typeof PLAN_FILE_FORMAT;
  version: 1 | typeof PLAN_FILE_VERSION;
  plan: {
    name: string;
    splitCount: SplitCount;
    sessions: {
      name: string;
      isDeload?: boolean;
      exercises: { ref: string; prescription: PlanFilePrescription }[];
      supersets?: PlanFileSuperset[];
    }[];
  };
  customExercises: PlanFileCustomExercise[];
}

export interface PlanFileRequirement {
  ref: string;
  name: string;
  kind: 'missing' | 'custom';
  matchingExerciseId?: string;
  canCreate: boolean;
  createBlockedReason?: string;
}

export interface PlanFilePreview {
  document: PlanFileDocument;
  requirements: PlanFileRequirement[];
  exerciseNames: Readonly<Record<string, string>>;
  catalog: ExerciseCatalog;
}

export type PlanFileResolutions = Readonly<Record<string, { kind: 'use'; exerciseId: string } | { kind: 'create' }>>;
export type PlanFileImportResult = { status: 'saved'; plan: TrainingPlan } | { status: 'blocked'; message: string };
type PreparedPlanFile = { status: 'ready'; plan: TrainingPlan; customExercises: CustomExercise[] } | Extract<PlanFileImportResult, { status: 'blocked' }>;

function record(value: unknown, keys: readonly string[], message: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some((key) => !keys.includes(key))) {
    throw new Error(message);
  }
  return value as Record<string, unknown>;
}

/** 在 JSON 原生解析前限制深度并拒绝重复键，含转义后等价的键。 */
function checkFileEnvelope(text: string) {
  let bytes = 0;
  for (const character of text) {
    const point = character.codePointAt(0)!;
    bytes += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
    if (bytes > PLAN_FILE_MAX_BYTES) throw new Error('计划文件不能超过 256 KB。');
  }
  const stack: (Set<string> | null)[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const token = text[index];
    if (token === '{' || token === '[') {
      stack.push(token === '{' ? new Set() : null);
      if (stack.length > MAX_DEPTH) throw new Error('计划文件的嵌套层数过多。');
    } else if (token === '}' || token === ']') {
      stack.pop();
    } else if (token === '"') {
      const start = index;
      index += 1;
      while (index < text.length && text[index] !== '"') index += text[index] === '\\' ? 2 : 1;
      if (index >= text.length) throw new Error('无法读取计划文件的 JSON 内容。');
      const keys = stack.at(-1);
      if (!keys) continue;
      let next = index + 1;
      while (next < text.length && /[\t\r\n ]/u.test(text[next]!)) next += 1;
      if (text[next] !== ':') continue;
      let key: string;
      try {
        key = JSON.parse(text.slice(start, index + 1)) as string;
      } catch {
        throw new Error('无法读取计划文件的 JSON 内容。');
      }
      if (keys.has(key)) throw new Error('计划文件包含重复字段。');
      keys.add(key);
    }
  }
}

function fileName(value: unknown, message: string): string {
  if (typeof value !== 'string') throw new Error(message);
  const name = value.trim();
  // 名称只能作为标题显示，拒绝整段绝对路径、URL 和控制字符。
  if (!name || name.length > MAX_NAME_LENGTH || /\p{Cc}/u.test(name)
    || /^(?:[a-z]:[\\/]|[/\\]|[a-z][a-z\d+.-]*:\/\/)/iu.test(name)) throw new Error(message);
  return name;
}

function prescriptionFromFile(value: unknown): PlanFilePrescription {
  const { sets, repMin, repMax, durationSeconds, restSeconds } = record(value, ['sets', 'repMin', 'repMax', 'durationSeconds', 'restSeconds'], '动作处方含有无法识别的字段。');
  if (typeof sets !== 'number' || [sets, repMin, repMax, durationSeconds, restSeconds].some((number) => number !== undefined && !Number.isSafeInteger(number))) {
    throw new Error('动作组数、次数、时长和休息必须是可精确记录的整数。');
  }
  const prescription = {
    sets,
    ...(typeof repMin === 'number' ? { repMin } : {}), ...(typeof repMax === 'number' ? { repMax } : {}),
    ...(typeof durationSeconds === 'number' ? { durationSeconds } : {}), ...(typeof restSeconds === 'number' ? { restSeconds } : {}),
  };
  const result = validatePrescription(prescription);
  if (!result.valid) throw new Error(`动作处方无效。${result.message ?? ''}`);
  return prescription;
}

function customDefinition(value: unknown): PlanFileCustomExercise {
  const { ref, chineseName, englishName, exerciseType, muscleId, equipment, laterality } = record(
    value, ['ref', 'chineseName', 'englishName', 'exerciseType', 'muscleId', 'equipment', 'laterality'], '自定义动作含有无法识别的字段。',
  );
  if (typeof ref !== 'string' || !/^custom:[1-9]\d{0,2}$/u.test(ref)) throw new Error('自定义动作文件内引用无效。');
  if (typeof exerciseType !== 'string' || typeof muscleId !== 'string' || typeof equipment !== 'string' || typeof laterality !== 'string') {
    throw new Error('自定义动作缺少类型、主肌群、器械或侧别。');
  }
  const input: PlanFileCustomExercise = {
    ref, chineseName: fileName(chineseName, '自定义动作中文名无效。'),
    ...(englishName === undefined ? {} : { englishName: fileName(englishName, '自定义动作英文名无效。') }),
    exerciseType: exerciseType as CustomExerciseInput['exerciseType'], muscleId, equipment, laterality: laterality as CustomExerciseInput['laterality'],
  };
  const issue = validateCustomExerciseInput(input);
  if (issue) throw new Error(issue.message);
  return input;
}

function supersetsFromFile(value: unknown, exerciseCount: number): PlanFileSuperset[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > Math.floor(exerciseCount / 2)) throw new Error('训练单元的超级组清单无效。');
  const groups = (value as unknown[]).map((raw) => {
    const { exerciseIndexes, roundRestSeconds } = record(raw, ['exerciseIndexes', 'roundRestSeconds'], '超级组含有无法识别的字段。');
    if (!Array.isArray(exerciseIndexes) || exerciseIndexes.length > exerciseCount || !exerciseIndexes.every(Number.isSafeInteger)
      || typeof roundRestSeconds !== 'number') throw new Error('超级组动作行或轮间休息格式无效。');
    return { exerciseIndexes: exerciseIndexes as number[], roundRestSeconds };
  });
  const validRows = Array.from({ length: exerciseCount }, (_, index) => String(index));
  if (groups.length && !isPlanSupersets(groups.map(({ exerciseIndexes, roundRestSeconds }) => ({
    exerciseIds: exerciseIndexes.map(String), restSeconds: roundRestSeconds,
  })), validRows)) throw new Error('超级组必须包含本单元内至少两个不同动作，每行只能归属一组，轮间休息须为非负整数。');
  return groups;
}

function readPlanFileDocument(value: Record<string, unknown>): PlanFileDocument {
  if (value.format !== PLAN_FILE_FORMAT) throw new Error('请选择力迹的单计划文件。整机备份请在数据备份中恢复。');
  const root = record(value, ['format', 'version', 'plan', 'customExercises'], '计划文件含有无法识别的字段。');
  const version = root.version;
  if (version !== 1 && version !== PLAN_FILE_VERSION) throw new Error('当前版本无法导入此计划文件，请使用支持该文件格式的版本。');
  const { name, splitCount, sessions } = record(root.plan, ['name', 'splitCount', 'sessions'], '计划内容格式无效。');
  if (typeof splitCount !== 'number' || !isSplitCount(splitCount) || !Array.isArray(sessions) || sessions.length !== splitCount) {
    throw new Error('分化必须为 3–7 练，并与训练单元数量一致。');
  }
  if (!Array.isArray(root.customExercises) || root.customExercises.length > MAX_CUSTOM_EXERCISES) {
    throw new Error('自定义动作清单无效或数量过多。');
  }
  const definitions = new Map<string, PlanFileCustomExercise>();
  for (const raw of root.customExercises as unknown[]) {
    const definition = customDefinition(raw);
    if (definitions.has(definition.ref)) throw new Error('文件内有重复的自定义动作引用。');
    definitions.set(definition.ref, definition);
  }
  const usedCustom = new Set<string>();
  const parsedSessions = (sessions as unknown[]).map((raw) => {
    const sessionFields = version === 1 ? ['name', 'isDeload', 'exercises'] : ['name', 'isDeload', 'exercises', 'supersets'];
    const { name: sessionName, isDeload, exercises, supersets } = record(raw, sessionFields, '训练单元含有无法识别的字段。');
    if (isDeload !== undefined && typeof isDeload !== 'boolean') throw new Error('训练单元类型无效。');
    if (!Array.isArray(exercises) || exercises.length === 0 || exercises.length > MAX_UNIT_EXERCISES) {
      throw new Error('每个训练单元必须有 1–64 个动作。');
    }
    const seen = new Set<string>();
    const rows = (exercises as unknown[]).map((entry) => {
      const { ref, prescription } = record(entry, ['ref', 'prescription'], '动作行含有无法识别的字段。');
      if (typeof ref !== 'string' || (!/^builtin:\d{4}$/u.test(ref) && !definitions.has(ref))) throw new Error('文件内动作引用无效或缺少自定义动作定义。');
      if (seen.has(ref)) throw new Error('同一训练单元包含重复动作引用。');
      seen.add(ref);
      if (definitions.has(ref)) usedCustom.add(ref);
      return { ref, prescription: prescriptionFromFile(prescription) };
    });
    const groups = supersetsFromFile(supersets, rows.length);
    return { name: fileName(sessionName, '训练单元名称无效。'), ...(isDeload ? { isDeload } : {}), exercises: rows,
      ...(groups.length ? { supersets: groups } : {}),
    };
  });
  if (usedCustom.size !== definitions.size) throw new Error('文件含有未被计划使用的自定义动作定义。');
  return {
    format: PLAN_FILE_FORMAT, version,
    plan: { name: fileName(name, '计划名称无效。'), splitCount, sessions: parsedSessions },
    customExercises: [...definitions.values()],
  };
}

export function parsePlanFile(text: string): PlanFileDocument {
  checkFileEnvelope(text);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/u, '')) as unknown;
  } catch {
    throw new Error('无法读取计划文件的 JSON 内容。');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('请选择力迹的单计划文件。');
  return readPlanFileDocument(parsed as Record<string, unknown>);
}

function publicDefinition({ chineseName, englishName, exerciseType, muscleId, equipment, laterality }: CustomExerciseInput) {
  return { chineseName, ...(englishName ? { englishName } : {}), exerciseType, muscleId, equipment, laterality };
}

function sameDefinition(left: CustomExerciseInput, right: CustomExerciseInput) {
  return left.chineseName === right.chineseName && left.englishName === right.englishName && left.exerciseType === right.exerciseType
    && left.muscleId === right.muscleId && left.equipment === right.equipment && left.laterality === right.laterality;
}

function publicPrescription({ sets, repMin, repMax, durationSeconds, restSeconds }: ExercisePrescription): PlanFilePrescription {
  return {
    sets, ...(repMin === undefined ? {} : { repMin }), ...(repMax === undefined ? {} : { repMax }),
    ...(durationSeconds === undefined ? {} : { durationSeconds }), ...(restSeconds === undefined ? {} : { restSeconds }),
  };
}

/** 文件引用只在本文件内有效，数组顺序是唯一的编排依据。 */
export function exportPlanFile(plan: TrainingPlan, catalog = exerciseCatalog()): string {
  const custom = new Map<string, PlanFileCustomExercise>();
  const sessions = plan.sessions.map((session, index) => {
    const ordered = [...session.exercises].sort((a, b) => a.order - b.order);
    const rows = ordered.map(({ exerciseId, prescription }) => {
      const definition = catalog.customById.get(exerciseId);
      if (!definition && !exerciseById.has(exerciseId)) throw new Error('计划包含无法导出的动作，请在计划中先替换该动作。');
      if (!definition) return { ref: `builtin:${exerciseId}`, prescription: publicPrescription(prescription) };
      const entry = custom.get(exerciseId) ?? { ref: `custom:${custom.size + 1}`, ...publicDefinition(definition) };
      custom.set(exerciseId, entry);
      return { ref: entry.ref, prescription: publicPrescription(prescription) };
    });
    const rowIds = ordered.map(({ id }) => id);
    const positions = new Map(rowIds.map((id, rowIndex) => [id, rowIndex]));
    if (session.supersets !== undefined && (positions.size !== rowIds.length || !isPlanSupersets(session.supersets, rowIds))) {
      throw new Error('计划的超级组引用或轮间休息无效，请先调整该单元。');
    }
    const supersets = session.supersets?.map(({ exerciseIds, restSeconds }) => ({
      exerciseIndexes: exerciseIds.map((id) => positions.get(id)), roundRestSeconds: restSeconds,
    }));
    return {
      name: session.name.trim() || `第 ${index + 1} 练`, ...(session.isDeload ? { isDeload: true } : {}),
      exercises: rows, ...(supersets?.length ? { supersets } : {}),
    };
  });
  const candidate = {
    format: PLAN_FILE_FORMAT, version: sessions.some((session) => session.supersets?.length) ? PLAN_FILE_VERSION : 1,
    plan: { name: plan.name, splitCount: plan.splitCount, sessions },
    customExercises: [...custom.values()],
  };
  // 确保导出的文件也符合当前版本的读入规约。
  const text = JSON.stringify(readPlanFileDocument(candidate), null, 2);
  checkFileEnvelope(text);
  return text;
}

export function previewPlanFile(document: PlanFileDocument, catalog = exerciseCatalog()): PlanFilePreview {
  const requirements: PlanFileRequirement[] = [];
  const exerciseNames: Record<string, string> = {};
  const definitions = new Map(document.customExercises.map((entry) => [entry.ref, entry]));
  const local = [...catalog.customById.values()];
  for (const { exercises } of document.plan.sessions) {
    for (const { ref } of exercises) {
      if (Object.hasOwn(exerciseNames, ref)) continue;
      const builtin = ref.startsWith('builtin:') ? exerciseById.get(ref.slice(8)) : undefined;
      const custom = definitions.get(ref);
      const name = builtin?.chineseName ?? custom?.chineseName ?? `未识别动作 ${ref.slice(8)}`;
      exerciseNames[ref] = name;
      if (builtin) continue;
      const matches = custom ? local.filter((item) => !item.archivedAt && sameDefinition(item, custom)) : [];
      const issue = custom ? validateCustomExerciseInput(custom, local) : null;
      const matching = matches.length === 1 ? matches[0] : undefined;
      requirements.push({
        ref, name, kind: custom ? 'custom' : 'missing', canCreate: !!custom && !issue,
        ...(matching ? { matchingExerciseId: matching.id } : {}),
        ...(issue ? { createBlockedReason: issue.message } : {}),
      });
    }
  }
  return { document, requirements, exerciseNames, catalog };
}

function sameSelection(before: CatalogExercise | undefined, after: CatalogExercise | undefined, previous: ExerciseCatalog, current: ExerciseCatalog) {
  if (!before || !after || before.id !== after.id) return false;
  if (!isCustomExerciseItem(before) || !isCustomExerciseItem(after)) return before === after;
  const left = previous.customById.get(before.id);
  const right = current.customById.get(after.id);
  return !!left && !!right && sameDefinition(left, right);
}

/** 确认时再次核对目录与替换。只返回完整新计划，持久化由调用方原子执行。 */
export function preparePlanFileImport(
  preview: PlanFilePreview, resolutions: PlanFileResolutions, { catalog, planId, now, createCustomExerciseId }: {
    catalog: ExerciseCatalog;
    planId: string;
    now: string;
    createCustomExerciseId: (ref: string) => string;
  },
): PreparedPlanFile {
  let document: PlanFileDocument;
  try {
    document = readPlanFileDocument(preview.document as unknown as Record<string, unknown>);
  } catch (error) {
    return { status: 'blocked', message: error instanceof Error ? error.message : '计划预览已失效，请重新打开。' };
  }
  const latest = previewPlanFile(document, catalog);
  const requiredRefs = new Set(latest.requirements.map(({ ref }) => ref));
  if (Object.keys(resolutions).some((ref) => !requiredRefs.has(ref))) return { status: 'blocked', message: '替换选项已变化，请重新预览。' };
  const resolved = new Map<string, string>();
  const additions: CustomExercise[] = [];
  const definitions = new Map(document.customExercises.map((entry) => [entry.ref, entry]));
  const local = [...catalog.customById.values()];
  const previousRequirements = new Map(preview.requirements.map((entry) => [entry.ref, entry]));
  for (const requirement of latest.requirements) {
    const { ref, name, matchingExerciseId } = requirement;
    const resolution = resolutions[ref];
    if (!resolution) {
      if (!matchingExerciseId || matchingExerciseId !== previousRequirements.get(ref)?.matchingExerciseId) {
        return { status: 'blocked', message: `请先处理「${name}」的动作引用。` };
      }
      resolved.set(ref, matchingExerciseId);
    } else if (resolution.kind === 'use') {
      const { exerciseId } = resolution;
      if (!sameSelection(preview.catalog.selectableById.get(exerciseId), catalog.selectableById.get(exerciseId), preview.catalog, catalog)) {
        return { status: 'blocked', message: `「${name}」的替换动作已变更，请重新选择。` };
      }
      resolved.set(ref, exerciseId);
    } else if (resolution.kind === 'create') {
      const definition = definitions.get(ref);
      if (!definition) return { status: 'blocked', message: `「${name}」没有可使用的动作定义，请选择替换动作。` };
      const issue = validateCustomExerciseInput(definition, [...local, ...additions]);
      if (issue) return { status: 'blocked', message: `「${name}」：${issue.message}请选择可复用的动作。` };
      const id = createCustomExerciseId(ref);
      if (!/^custom-[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(id) || catalog.byId.has(id) || additions.some((item) => item.id === id)) {
        return { status: 'blocked', message: '未能分配新动作标识，请重试。' };
      }
      additions.push({ ...publicDefinition(definition), id, createdAt: now, updatedAt: now });
      resolved.set(ref, id);
    } else {
      return { status: 'blocked', message: '替换选项无效，请重新选择。' };
    }
  }
  const sessions: PlanSession[] = document.plan.sessions.map(({ name, isDeload, exercises, supersets }, order) => {
    const id = `${planId}-unit-${order}`;
    const rows = exercises.map(({ ref, prescription }, index) => ({
      id: `${id}-exercise-${index}`, exerciseId: resolved.get(ref) ?? ref.slice(8), order: index, prescription,
    }));
    return {
      id, name, order, ...(isDeload ? { isDeload } : {}),
      exercises: rows,
      ...(supersets?.length ? { supersets: supersets.map(({ exerciseIndexes, roundRestSeconds }) => ({
        exerciseIds: exerciseIndexes.map((index) => rows[index]!.id), restSeconds: roundRestSeconds,
      })) } : {}),
    };
  });
  const known = new Set(additions.map(({ id }) => id));
  const error = validatePlanInput({ ...document.plan, sessions }, (id) => catalog.selectableById.has(id) || known.has(id));
  if (error) return { status: 'blocked', message: error };
  return {
    status: 'ready', customExercises: additions,
    plan: { id: planId, name: document.plan.name, splitCount: document.plan.splitCount, sessions,
      currentSessionIndex: 0, cycleNumber: 1, createdAt: now, updatedAt: now },
  };
}
