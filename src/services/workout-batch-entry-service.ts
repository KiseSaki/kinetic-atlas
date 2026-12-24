import {
  applyWorkoutDraftSetCommand, isGeneratedWarmupSet, validateWorkoutSetForConfirmation, workoutExerciseSetProgress,
  workoutSetId, workoutSetSequence,
} from '@/services/training-cycle-service';
import { exerciseCatalog, type ExerciseCatalog } from '@/services/custom-exercise-service';
import { currentWorkoutFocus } from '@/services/workout-focus-service';
import { parseTrainingIntegerText, parseWorkoutNumberInput, type WorkoutNumberInputResult } from '@/services/workout-number-input';
import { isWorkoutSetEffort, parseWorkoutSetEffort, sameWorkoutSetEffort } from '@/services/workout-set-effort';
import type { WorkoutDraft, WorkoutDraftExercise, WorkoutExerciseSetScope, WorkoutSetDraft, WorkoutSetEffort } from '@/types/training';

export const WORKOUT_BATCH_ENTRY_MAX_LENGTH = 240;
export const WORKOUT_BATCH_ENTRY_MAX_SETS = 12;

export interface WorkoutBatchEntryValue {
  /** null 表示这组没有记录重量，不能沿用上次或转成零。 */
  weightKg: number | null;
  reps: number;
  /** 省略保留原评分，只有明确清除才传 null。 */
  effort?: WorkoutSetEffort | null;
}

export type WorkoutBatchEntryParse =
  | { status: 'ready'; values: WorkoutBatchEntryValue[] }
  | { status: 'invalid' | 'confirm-unit'; message: string; position: number };

export interface WorkoutBatchEntryRow {
  readonly setId: string;
  readonly setNumber: number;
  readonly before?: WorkoutSetDraft;
  readonly after: WorkoutSetDraft;
  readonly appended: boolean;
  readonly overwrites: boolean;
  readonly effortConflict: boolean;
}

export interface WorkoutBatchEntryPreview extends WorkoutExerciseSetScope {
  readonly exerciseName: string;
  readonly confirmedCount: number;
  readonly rows: readonly WorkoutBatchEntryRow[];
}

export type WorkoutBatchEntryUndo = WorkoutExerciseSetScope;
type Blocked = { status: 'blocked'; message: string };
type PreviewResult = { status: 'ready'; preview: WorkoutBatchEntryPreview } | Blocked;
type ApplyResult = { status: 'changed'; draft: WorkoutDraft; undo: WorkoutBatchEntryUndo } | Blocked;
type UndoResult = { status: 'changed'; draft: WorkoutDraft } | Blocked;
type BatchExercise = Pick<WorkoutDraftExercise, 'exerciseId' | 'chineseNameSnapshot' | 'englishNameSnapshot'>;

function normalizeWidth(text: string) {
  return text.replace(/[！-～]/gu, (character) => String.fromCharCode(character.charCodeAt(0) - 0xfee0)).replaceAll('。', '.');
}

function arabicNumber(text: string) {
  if (!/^[零〇一二两三四五六七八九十百]+$/u.test(text)) return text;
  return text === '零' || text === '〇' ? '0' : String(parseTrainingIntegerText(text));
}

/** 批量录入不接受保存后会显示成另一个数的重量，行内改值也走同一判断。 */
export function parseWorkoutBatchNumber(raw: string, field: 'weightKg' | 'reps'): WorkoutNumberInputResult {
  const input = normalizeWidth(raw.trim());
  const chinese = field === 'weightKg' && /^([零〇一二两三四五六七八九十百]+)点([零〇一二三四五六七八九]+)$/u.exec(input);
  const text = chinese
    ? arabicNumber(chinese[1]!) + '.' + chinese[2]!.replace(/./gu, (digit) => arabicNumber(digit))
    : arabicNumber(input);
  const parsed = parseWorkoutNumberInput(text, field);
  if (parsed.kind !== 'value' || field !== 'weightKg') return parsed;
  const [integer = '', fraction = ''] = text.split(/[.,]/u);
  const decimal = fraction.replace(/0+$/u, '');
  const canonical = (integer.replace(/^0+/u, '') || '0') + (decimal ? '.' + decimal : '');
  const saved = String(parsed.value).replace(/^(\d)(?:\.(\d+))?e-(\d+)$/u,
    (_, first: string, tail: string | undefined, exponent: string) => '0.' + '0'.repeat(Number(exponent) - 1) + first + (tail ?? ''));
  if (parsed.value > Number.MAX_SAFE_INTEGER || saved !== canonical) return { kind: 'invalid', reason: '重量超出可精确保存的范围，请减少位数。' };
  return parsed;
}

const weightToken = '([0-9.零〇一二两三四五六七八九十百点]+)';
const countToken = '([0-9零〇一二两三四五六七八九十百]+)';
const unitToken = '(kg|公斤|千克)';
const sharedWeight = new RegExp('^' + weightToken + '\\s*' + unitToken + '$', 'iu');
const repeatedSet = new RegExp('^' + weightToken + '\\s*' + unitToken + '?\\s*[×x*✕]\\s*' + countToken + '\\s*次?$', 'iu');
const countOnly = new RegExp('^' + countToken + '\\s*次?$', 'u');
const lastEffort = new RegExp('(?:[,、]\\s*)?(?:(?:最后(?:一组)?|末组)\\s*)?(?:RIR|余力)\\s*' + countToken + '\\s*次?\\s*$', 'iu');
const spokenStart = new RegExp('^(?:' + weightToken + '\\s*' + unitToken + '\\s*,?\\s*)?做了?\\s*(.+)$', 'iu');
const spokenGroups = new RegExp('^' + countToken + '\\s*组\\s*[,、:]?\\s*(每组(?:做了?)?|分别(?:是|做了)?)\\s*(.+)$', 'u');
const spokenReps = new RegExp('^' + countToken + '\\s*(次|个)?$', 'u');
const spokenEffort = new RegExp('[,、]?\\s*(?:(最后一组|末组)\\s*)?还(?:能|可以)(?:再)?做\\s*' + countToken + '\\s*(?:次|个)$', 'u');
const safeSpokenAliases: Readonly<Record<string, string>> = { 卧推: '0025' };
const invalid = (position: number, message: string): WorkoutBatchEntryParse => ({ status: 'invalid', position, message });

function exerciseNameKey(name: string) { return normalizeWidth(name).trim().toLowerCase(); }

function workoutBatchName(text: string, exercise: BatchExercise, catalog: ExerciseCatalog) {
  const { exerciseId, chineseNameSnapshot, englishNameSnapshot } = exercise;
  const current = catalog.byId.get(exerciseId);
  const aliases = Object.keys(safeSpokenAliases).filter((name) => safeSpokenAliases[name] === exerciseId);
  const candidates = [chineseNameSnapshot, englishNameSnapshot, current?.chineseName ?? '', current?.name ?? '', ...aliases]
    .map(exerciseNameKey).filter(Boolean).sort((left, right) => right.length - left.length);
  const name = candidates.find((candidate) => text.toLowerCase().startsWith(candidate));
  if (!name) return { body: text, prefixLength: 0 };
  const aliasOwner = safeSpokenAliases[name];
  if ((aliasOwner && aliasOwner !== exerciseId) || catalog.all.some((item) => item.id !== exerciseId
    && (exerciseNameKey(item.chineseName) === name || exerciseNameKey(item.name) === name))) {
    return undefined;
  }
  const body = text.slice(name.length).replace(/^[\s,:、]+/u, '');
  return { body, prefixLength: text.length - body.length };
}

/** 口述采用完整句式匹配，任何改口、附加动作、不确定的次数或单位都不落半批。 */
function parseSpokenSets(body: string, position: number): WorkoutBatchEntryParse {
  const text = body.trimEnd().replace(/[.!]$/u, '').trimEnd();
  const start = spokenStart.exec(text);
  if (!start) return invalid(position, '只支持当前动作。请明确用公斤或 kg 写重量和实做次数，或只写确认的次数。');
  const weight = start[1] ? parseWorkoutBatchNumber(start[1], 'weightKg') : { kind: 'empty' as const };
  if (weight.kind === 'invalid') return invalid(position, weight.reason);
  const weightKg = weight.kind === 'value' ? weight.value : null;
  const content = start[3]!;
  const effort = spokenEffort.exec(content);
  const sets = content.slice(0, effort?.index).trimEnd();
  const group = spokenGroups.exec(sets);
  const total = group && parseWorkoutBatchNumber(group[1]!, 'reps');
  if (total && (total.kind !== 'value' || total.value > WORKOUT_BATCH_ENTRY_MAX_SETS)) {
    return invalid(position, '组数须为 1 至 12 组。');
  }
  const perGroup = group?.[2]?.startsWith('每组');
  const repetitions = (group?.[3] ?? sets).split(/[,、]/u).map((item) => spokenReps.exec(item.trim()));
  if (repetitions.length > WORKOUT_BATCH_ENTRY_MAX_SETS) return invalid(position, '一次最多填写 12 组，请分批填写。');
  if (!repetitions.at(-1)?.[2] || repetitions.some((item) => !item)
    || (total?.kind === 'value' && (perGroup ? repetitions.length !== 1 : repetitions.length !== total.value))) {
    return invalid(position, '请核对每组的实做次数。组数不明确、多动作或改口时请手填。');
  }
  const values: WorkoutBatchEntryValue[] = [];
  for (const item of repetitions) {
    const reps = parseWorkoutBatchNumber(item![1]!, 'reps');
    if (reps.kind !== 'value') return invalid(position, '实做次数须为明确的正整数。');
    values.push({ weightKg, reps: reps.value });
  }
  if (perGroup && total?.kind === 'value') {
    while (values.length < total.value) values.push({ ...values[0]! });
  }
  if (effort) {
    const rating = parseWorkoutSetEffort(arabicNumber(effort[2]!), 'rir');
    if (rating.kind !== 'value' || (values.length > 1 && !effort[1])) {
      return invalid(position + text.length - content.length + effort.index, '余力须为 0 或正整数。多组时请明确写「末组还能再做几次」。');
    }
    values.at(-1)!.effort = rating.effort;
  }
  return { status: 'ready', values };
}

export function parseWorkoutBatchEntry(raw: string, kgConfirmed = false, exercise?: BatchExercise,
  catalog = exerciseCatalog()): WorkoutBatchEntryParse {
  if (raw.length > WORKOUT_BATCH_ENTRY_MAX_LENGTH) return invalid(WORKOUT_BATCH_ENTRY_MAX_LENGTH + 1, '最多输入 240 个字符，请分批填写。');
  const input = normalizeWidth(raw);
  const text = input.trimStart();
  if (!text) return invalid(1, '请填写明确的实做次数，已知重量也可一起填写。');
  const start = input.length - text.length;
  const named = exercise ? workoutBatchName(text, exercise, catalog) : { body: text, prefixLength: 0 };
  if (!named) return invalid(start + 1, '名称同时指向多个动作，请核对当前动作后只填写实做数据。');
  const offset = start + named.prefixLength;
  if (named.body.includes('做')) return parseSpokenSets(named.body, offset + 1);
  const parsed = parseNumericBatch(named.body, kgConfirmed);
  return parsed.status === 'ready' ? parsed : { ...parsed, position: parsed.position + offset };
}

/** 只接受一处共用重量加次数列表，或每组完整的重量乘次数。任何一段未解析都不提供半批结果。 */
function parseNumericBatch(text: string, kgConfirmed: boolean): WorkoutBatchEntryParse {
  const effort = lastEffort.exec(text);
  const parts = text.slice(0, effort?.index).split(/[,、]/u);
  const shared = sharedWeight.exec(parts[0]!.trim());
  const firstPosition = 1;
  const sharedKg = shared && parseWorkoutBatchNumber(shared[1]!, 'weightKg');
  if (sharedKg?.kind === 'invalid') return invalid(firstPosition, sharedKg.reason);
  const values: WorkoutBatchEntryValue[] = [];
  let unitMissing = false;
  let offset = 0;
  for (const [index, part] of parts.entries()) {
    const token = part.trim();
    const position = offset + part.length - part.trimStart().length + 1;
    offset += part.length + 1;
    if (!token) return invalid(Math.min(position, text.length || 1), '缺少一组内容，请检查分隔符。');
    if (shared && index === 0) continue;
    if (values.length === WORKOUT_BATCH_ENTRY_MAX_SETS) return invalid(position, '一次最多填写 12 组，请分批填写。');
    const pair = shared ? undefined : repeatedSet.exec(token);
    const repetitions = shared ? countOnly.exec(token)?.[1] : pair?.[3];
    const weight = shared?.[1] ?? pair?.[1];
    if (!repetitions || !weight) return invalid(position, shared
      ? '共用重量后请只填每组次数，或改成每组都写重量和次数。'
      : '请用「60 公斤，8、8、7」或逐组「60kg×8」填写，只支持当前动作。');
    const missing = !shared && !pair?.[2];
    if (values.length && unitMissing !== missing) return invalid(position, '请为每一组明确填写公斤或 kg。');
    unitMissing = missing;
    const kg = sharedKg ?? parseWorkoutBatchNumber(weight, 'weightKg');
    if (kg.kind !== 'value') return invalid(position, kg.kind === 'invalid' ? kg.reason : '缺少重量。');
    const reps = parseWorkoutBatchNumber(repetitions, 'reps');
    if (reps.kind !== 'value') return invalid(position + token.lastIndexOf(repetitions), reps.kind === 'invalid' ? reps.reason : '缺少次数。');
    values.push({ weightKg: kg.value, reps: reps.value });
  }
  const last = values.at(-1);
  if (!last) return invalid(text.length, '重量后还需要每组次数。');
  if (effort) {
    const rating = parseWorkoutSetEffort(arabicNumber(effort[1]!), 'rir');
    if (rating.kind !== 'value') return invalid(effort.index + 1, '末组余力须为 0 或正整数。');
    last.effort = rating.effort;
  }
  if (unitMissing && !kgConfirmed) return { status: 'confirm-unit', position: firstPosition, message: '未写重量单位。是否按公斤（kg）录入？' };
  return { status: 'ready', values };
}

const blocked = (message: string): Blocked => ({ status: 'blocked', message });
const stale = '训练或组内容已变化，请重新预览。';

function ordinarySet(scope: WorkoutExerciseSetScope, set: WorkoutSetDraft) {
  return set.confirmedAt === undefined && set.type === 'working' && !set.split
    && set.supersetRound === undefined && !isGeneratedWarmupSet(scope, set.id);
}

function batchTarget(draft: WorkoutDraft, exerciseInstanceId: string) {
  if (draft.pausedAt) return blocked('请先继续训练。');
  const supersets = draft.source === 'plan' ? draft.supersets : undefined;
  const rows = draft.exercises.filter((item) => item.exerciseInstanceId === exerciseInstanceId);
  const exercise = rows[0];
  const focus = currentWorkoutFocus(draft.exercises, supersets);
  if (!exercise || rows.length !== 1 || exercise.finish || focus?.exerciseInstanceId !== exerciseInstanceId) {
    return blocked('只能填写当前动作尚未确认的正式组。');
  }
  if (focus.superset || supersets?.some((group) => exercise.planExerciseId && group.exerciseIds.includes(exercise.planExerciseId))) {
    return blocked('超级组请按轮次逐组填写。');
  }
  const scope = { draftId: draft.id, exerciseInstanceId };
  const start = focus.setNumber - 1;
  const { sets, nextSetSequence } = exercise;
  if (!ordinarySet(scope, sets[start]!)) return blocked('当前组不是普通正式组，请逐组填写。');
  if (!Number.isSafeInteger(nextSetSequence) || nextSetSequence < 0 || new Set(sets.map((set) => set.id)).size !== sets.length
    || sets.some((set) => !set.id || (!isGeneratedWarmupSet(scope, set.id) && (workoutSetSequence(scope, set.id) ?? -1) >= nextSetSequence))) {
    return blocked('无法唯一核对组号，请返回逐组填写。');
  }
  const indices = sets.flatMap((set, index) => index >= start && ordinarySet(scope, set) ? [index] : []);
  return { status: 'ready' as const, exercise, indices, scope };
}

export function workoutBatchEntryIssue(draft: WorkoutDraft, exerciseInstanceId: string): string | undefined {
  const target = batchTarget(draft, exerciseInstanceId);
  return target.status === 'blocked' ? target.message : undefined;
}

function copySet(set: WorkoutSetDraft): WorkoutSetDraft {
  return Object.freeze({ ...set, ...(set.effort ? { effort: Object.freeze({ ...set.effort }) } : {}) });
}

/** 预览和提交逐条执行相同的正式命令，整批有效才交给外层一次写入。 */
function projectBatch(draft: WorkoutDraft, exerciseInstanceId: string, values: readonly WorkoutBatchEntryValue[], now: string) {
  if (!values.length || values.length > WORKOUT_BATCH_ENTRY_MAX_SETS) return blocked('一次请填写 1 至 12 组。');
  const target = batchTarget(draft, exerciseInstanceId);
  if (target.status === 'blocked') return target;
  const { exercise, indices, scope } = target;
  const exerciseIndex = draft.exercises.indexOf(exercise);
  const rows: WorkoutBatchEntryRow[] = [];
  let next = draft;
  for (const [index, value] of values.entries()) {
    const { weightKg, reps, effort } = value;
    if ((weightKg !== null && (typeof weightKg !== 'number' || weightKg > Number.MAX_SAFE_INTEGER)) || !Number.isSafeInteger(reps)
      || validateWorkoutSetForConfirmation({ type: 'working', ...(weightKg === null ? {} : { weightKg }), reps }) || (effort != null && !isWorkoutSetEffort(effort))) {
      return blocked(`请核对第 ${index + 1} 行的重量、次数和主观难度。`);
    }
    const current = next.exercises[exerciseIndex]!;
    const position = indices[index] ?? current.sets.length;
    const before = current.sets[position];
    const sequence = current.nextSetSequence;
    const setId = before?.id ?? workoutSetId(scope, sequence);
    if (!before) {
      if (!Number.isSafeInteger(sequence + 1)) return blocked('无法再分配新的组号。');
      const add = applyWorkoutDraftSetCommand(next, { ...scope, kind: 'add', type: 'working', sequence }, now);
      if (add.status === 'blocked') return add;
      if (add.status !== 'changed' || add.draft.exercises[exerciseIndex]!.sets[position]?.id !== setId) return blocked(stale);
      next = add.draft;
    }
    const edit = applyWorkoutDraftSetCommand(next, {
      ...scope, kind: 'edit', setId, patch: { weightKg, reps, ...(effort === undefined ? {} : { effort }) },
    }, now);
    if (edit.status === 'blocked') return edit;
    next = edit.draft;
    const after = next.exercises[exerciseIndex]!.sets[position]!;
    const effortConflict = !!before?.effort && !sameWorkoutSetEffort(before.effort, after.effort);
    const overwrites = effortConflict || (before?.weightKg !== undefined && before.weightKg !== weightKg)
      || (before?.reps !== undefined && before.reps !== reps);
    rows.push(Object.freeze({
      setId, setNumber: position + 1, ...(before ? { before: copySet(before) } : {}), after: copySet(after),
      appended: !before, overwrites, effortConflict,
    }));
  }
  return { status: 'ready' as const, draft: next, exercise, rows, scope };
}

// 凭据只在当前操作存活，原文和撤销信息都不进入草稿。写入失败时可对同一份原稿重试。
type Binding = { draft: WorkoutDraft; exercise: WorkoutDraftExercise; snapshot: string };
const previews = new WeakMap<WorkoutBatchEntryPreview, Binding>();
const undos = new WeakMap<WorkoutBatchEntryUndo, Binding & { before: WorkoutDraftExercise }>();

function bind(draft: WorkoutDraft, exercise: WorkoutDraftExercise): Binding {
  return { draft, exercise, snapshot: JSON.stringify([exercise.exerciseId, exercise.nextSetSequence, exercise.sets]) };
}

function current(draft: WorkoutDraft, scope: WorkoutExerciseSetScope, binding: Binding | undefined) {
  if (!binding || binding.draft !== draft || draft.id !== scope.draftId || draft.pausedAt) return false;
  const exercise = draft.exercises.find((item) => item.exerciseInstanceId === scope.exerciseInstanceId);
  return exercise === binding.exercise && bind(draft, exercise).snapshot === binding.snapshot;
}

export function previewWorkoutBatchEntry(
  draft: WorkoutDraft, exerciseInstanceId: string, values: readonly WorkoutBatchEntryValue[],
): PreviewResult {
  const projected = projectBatch(draft, exerciseInstanceId, values, draft.updatedAt);
  if (projected.status === 'blocked') return projected;
  const { scope, exercise, rows } = projected;
  const preview = Object.freeze({
    ...scope, exerciseName: exercise.chineseNameSnapshot, rows: Object.freeze(rows),
    confirmedCount: workoutExerciseSetProgress(exercise).confirmedSets.length,
  });
  previews.set(preview, bind(draft, exercise));
  return { status: 'ready', preview };
}

export function applyWorkoutBatchEntry(draft: WorkoutDraft, preview: WorkoutBatchEntryPreview, nowIso: string): ApplyResult {
  if (!current(draft, preview, previews.get(preview))) return blocked(stale);
  const values = preview.rows.map(({ after }) => ({ weightKg: after.weightKg ?? null, reps: after.reps!, effort: after.effort ?? null }));
  const projected = projectBatch(draft, preview.exerciseInstanceId, values, nowIso);
  if (projected.status === 'blocked') return projected;
  if (projected.draft === draft) return blocked('各组内容与现有输入相同，无需再填。');
  const { draft: next, scope, exercise } = projected;
  const undo = Object.freeze(scope);
  undos.set(undo, { ...bind(next, next.exercises[draft.exercises.indexOf(exercise)]!), before: exercise });
  return { status: 'changed', draft: next, undo };
}

export function undoWorkoutBatchEntry(draft: WorkoutDraft, undo: WorkoutBatchEntryUndo, nowIso: string): UndoResult {
  const binding = undos.get(undo);
  if (!binding || !current(draft, undo, binding)) return blocked('训练或输入已变化，无法撤销本次填写。');
  // 还原原有组和预填标记，已经用过的追加序号不得再次分配。
  const restored = { ...binding.before, nextSetSequence: binding.exercise.nextSetSequence };
  return { status: 'changed', draft: {
    ...draft, updatedAt: nowIso, exercises: draft.exercises.map((exercise) => exercise === binding.exercise ? restored : exercise),
  } };
}
