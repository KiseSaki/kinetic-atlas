import { toLocalDateKey } from '@/services/calendar-service';
import type { ExerciseCatalog } from '@/services/custom-exercise-service';
import { isWorkoutSetEffort, sameWorkoutSetEffort } from '@/services/workout-set-effort';
import { isPlanSupersets, prunePlanSupersets, samePlanSupersets, workoutSupersetRestSeconds } from '@/services/workout-superset-service';
import {
  canUseWorkoutSetSides, hasWorkoutSetSideInput, isCompletedWorkoutSetSplit, isWorkoutSetSplit, recordedWorkoutSetSides,
  recordedWorkoutSetSideValues, WORKOUT_SET_SIDES, workoutSetSplitSnapshot,
} from '@/services/workout-set-sides';
import type {
  ExercisePrescription,
  FreeWorkoutDraft,
  FreeWorkoutLog,
  PlanCreationInput,
  PlanExercise,
  PlanSession,
  PlanWorkoutDraft,
  PlanWorkoutLog,
  SplitCount,
  TrainingPlan,
  WorkoutDraft,
  WorkoutDraftExercise,
  WorkoutExerciseResult,
  WorkoutExerciseSetCommand,
  WorkoutExerciseSetScope,
  WorkoutExerciseSetState,
  WorkoutLog,
  WorkoutPrescriptionTargets,
  WorkoutSet,
  WorkoutSetDraft,
  WorkoutSetEdit,
  WorkoutSetSide,
  WorkoutSetSideEdit,
  WorkoutSetType,
  WorkoutSkip,
} from '@/types/training';

export const SPLIT_COUNTS: SplitCount[] = [3, 4, 5, 6, 7];
export const DEFAULT_REST_TARGET_SECONDS = 90;

export function isSplitCount(value: number): value is SplitCount {
  return Number.isInteger(value) && value >= 3 && value <= 7;
}

export function clampSplitCount(value: number): SplitCount {
  if (value < 3) return 3;
  if (value > 7) return 7;
  return value as SplitCount;
}

/** 完成一次训练后推进周期：最后一练回到第 1 练并增加周期号，否则推进到下一练。 */
export function advanceCycleIndex(currentSessionIndex: number, splitCount: SplitCount): {
  nextSessionIndex: number;
  nextCycleNumber: number;
  completedCycle: boolean;
} {
  if (currentSessionIndex + 1 >= splitCount) {
    return { nextSessionIndex: 0, nextCycleNumber: 1, completedCycle: true };
  }
  return { nextSessionIndex: currentSessionIndex + 1, nextCycleNumber: 0, completedCycle: false };
}

/** 保存草稿或勾选动作不得推进周期。 */
export function keepSession(plan: TrainingPlan): TrainingPlan {
  return { ...plan };
}

export interface ValidatePrescriptionResult {
  valid: boolean;
  message?: string;
  field?: PlanEditorNumberField;
}

export type PlanEditorNumberField = 'sets' | 'repMin' | 'repMax' | 'durationSeconds' | 'restSeconds';

export interface PlanEditorIssue {
  field: PlanEditorNumberField | 'name' | 'splitCount' | 'sessions' | 'exercises' | 'supersets';
  message: string;
  sessionIndex?: number;
  sessionId?: string;
  exerciseIndex?: number;
  exerciseId?: string;
}

/** 校验处方的组数、次数区间、时长和休息秒数。 */
export function validatePrescription(prescription: ExercisePrescription): ValidatePrescriptionResult {
  const { sets, repMin, repMax, durationSeconds, restSeconds } = prescription;
  if (!Number.isInteger(sets) || sets < 1 || sets > 20) {
    return { valid: false, field: 'sets', message: '组数需为 1–20 的整数' };
  }
  const hasReps = repMin !== undefined || repMax !== undefined;
  if (hasReps) {
    if (repMin === undefined || repMax === undefined) {
      return { valid: false, field: repMin === undefined ? 'repMin' : 'repMax', message: '请同时填写最小和最大次数' };
    }
    if (!Number.isInteger(repMin) || repMin < 1) return { valid: false, field: 'repMin', message: '次数需为正整数' };
    if (!Number.isInteger(repMax) || repMax < 1) return { valid: false, field: 'repMax', message: '次数需为正整数' };
    if (repMin > repMax) {
      return { valid: false, field: 'repMax', message: '次数最小值不能大于最大值' };
    }
  }
  if (durationSeconds !== undefined && (!Number.isInteger(durationSeconds) || durationSeconds < 1)) {
    return { valid: false, field: 'durationSeconds', message: '时长需为正整数秒' };
  }
  if (restSeconds !== undefined && (!Number.isInteger(restSeconds) || restSeconds < 0)) {
    return { valid: false, field: 'restSeconds', message: '组间休息需为非负整数秒' };
  }
  if (!hasReps && durationSeconds === undefined) {
    return { valid: false, field: 'repMin', message: '次数或时长至少配置一种' };
  }
  return { valid: true };
}

/** 校验新计划，返回首个可定位的问题。 */
export function validatePlanInput(input: PlanCreationInput, isKnownExercise: (id: string) => boolean): string | null {
  const sessions = input.sessions.map(({ name, exercises, supersets }) => ({ name, exercises, ...(supersets ? { supersets } : {}) }));
  return validatePlanInputIssue({ ...input, sessions }, isKnownExercise)?.message ?? null;
}

/** 创建、预览及保存使用同一规则，编辑器可定位到原单元和动作行。 */
export function validatePlanInputIssue(
  input: Pick<PlanCreationInput, 'name' | 'splitCount'> & { sessions: readonly (PlanCreationInput['sessions'][number] & { id?: string })[] },
  isKnownExercise: (id: string, sessionId: string | undefined, rowId: string) => boolean,
): PlanEditorIssue | null {
  if (!input.name.trim()) return { field: 'name', message: '请输入计划名称。' };
  if (!isSplitCount(input.splitCount)) return { field: 'splitCount', message: '请选择 3–7 分化。' };
  if (input.sessions.length !== input.splitCount) return { field: 'sessions', message: '训练单元数量必须和分化数一致。' };

  const unitIds = new Set<string>();
  for (const [index, session] of input.sessions.entries()) {
    const position = `第 ${index + 1} 练`;
    const name = session.name.trim();
    const label = name && name !== position ? `${position}「${name}」` : position;
    const location = { sessionIndex: index, ...(session.id === undefined ? {} : { sessionId: session.id }) };
    if (session.id !== undefined && (!session.id.trim() || unitIds.has(session.id))) return { ...location, field: 'sessions', message: `${label}的单元标识无效或重复。` };
    if (session.id !== undefined) unitIds.add(session.id);
    if (session.exercises.length === 0) return { ...location, field: 'exercises', message: `${label}至少需要一个动作。` };
    const seen = new Set<string>();
    const rowIds = new Set<string>();
    for (const [exerciseIndex, { id, exerciseId, prescription }] of session.exercises.entries()) {
      const row = { ...location, exerciseIndex, exerciseId: id };
      if (!isKnownExercise(exerciseId, session.id, id)) return { ...row, field: 'exercises', message: `${label}包含动作库中找不到的动作。` };
      if (seen.has(exerciseId)) return { ...row, field: 'exercises', message: `${label}包含重复动作。` };
      if (!id.trim() || rowIds.has(id)) return { ...row, field: 'exercises', message: `${label}的动作行标识无效或重复。` };
      seen.add(exerciseId);
      rowIds.add(id);
      const validation = validatePrescription(prescription);
      if (!validation.valid) return { ...row, field: validation.field ?? 'exercises', message: `${label}：${validation.message}。` };
    }
    if (!isPlanSupersets(session.supersets, [...rowIds])) {
      return { ...location, field: 'supersets', message: `${label}的超级组需含至少两个不同动作，每个动作仅可加入一组，并填写非负整数轮休秒数。` };
    }
  }
  return null;
}

/** 训练单元保存前必须包含至少一个有效动作。 */
export function hasValidExercises(session: PlanSession): boolean {
  return session.exercises.length > 0;
}

/** 同一训练单元不允许重复添加同一动作。 */
export function isDuplicateExercise(session: PlanSession, exerciseId: string): boolean {
  return session.exercises.some((item) => item.exerciseId === exerciseId);
}

export class WorkoutDraftConflictError extends Error {
  constructor(readonly draftId: string) {
    super('此操作会影响进行中的训练，请先继续训练或明确放弃草稿。');
  }
}

export function workoutLogForDraft(logs: readonly WorkoutLog[], draftId: string): WorkoutLog | undefined {
  return logs.find((log) => log.sourceDraftId === draftId);
}

/** 由训练单元生成草稿快照，目标字段复制，实际训练字段留空；动作名称由调用方从动作库解析后快照。 */
export function createDraftExercises(
  session: PlanSession,
  resolveName: (exerciseId: string) => { chineseName: string; englishName: string },
): WorkoutExerciseResult[] {
  return session.exercises
    .slice()
    .sort((a, b) => a.order - b.order)
    .map((planExercise) => {
      const name = resolveName(planExercise.exerciseId);
      return {
        planExerciseId: planExercise.id,
        exerciseId: planExercise.exerciseId,
        chineseNameSnapshot: name.chineseName,
        englishNameSnapshot: name.englishName,
        completed: false,
        sets: createInitialSets(planExercise),
      };
    });
}

export function completedCount(exercises: WorkoutExerciseResult[]): number {
  return completedWorkoutExercises(exercises).length;
}

export function completedWorkoutExercises(exercises: readonly WorkoutExerciseResult[]): WorkoutExerciseResult[] {
  return exercises.filter(isRecordedWorkoutExercise);
}

/** 按训练日排序。同日有真实完成时刻的记录优先，补录以稳定 ID 处理平局。 */
export function compareWorkoutOccurrence(left: Pick<WorkoutLog, 'localDate' | 'completedAt'>, right: Pick<WorkoutLog, 'localDate' | 'completedAt'>): number {
  const byDate = right.localDate.localeCompare(left.localDate);
  if (byDate) return byDate;
  const leftTime = left.completedAt ? Date.parse(left.completedAt) : NaN;
  const rightTime = right.completedAt ? Date.parse(right.completedAt) : NaN;
  return (Number.isFinite(rightTime) ? rightTime : -Infinity) - (Number.isFinite(leftTime) ? leftTime : -Infinity) || 0;
}

export function newestWorkoutLogs(logs: readonly WorkoutLog[]): WorkoutLog[] {
  return [...logs].sort(compareWorkoutLogs);
}

export function compareWorkoutLogs(left: WorkoutLog, right: WorkoutLog): number {
  return compareWorkoutOccurrence(left, right) || left.id.localeCompare(right.id);
}

/** 补录同日缺少时刻，不能判定发生在实时训练开始前。 */
export function workoutLogWasBefore(log: WorkoutLog, iso: string): boolean {
  const at = new Date(iso);
  if (!Number.isFinite(at.getTime())) return false;
  const day = toLocalDateKey(at);
  return log.source === 'manual' ? log.localDate < day : log.localDate <= day && Date.parse(log.completedAt) <= at.getTime();
}

export interface WorkoutReferenceWindow {
  before?: string | undefined;
  pendingLogId?: string | undefined;
  excludeDraftId?: string | undefined;
}

/** 只限制开练参考。统计、日历和更正仍能看到同日补录或待修复的旧日期。 */
export function workoutReferenceLogs(
  logs: readonly WorkoutLog[], { before = new Date().toISOString(), pendingLogId, excludeDraftId }: WorkoutReferenceWindow = {},
) {
  return newestWorkoutLogs(logs.filter((log) => log.id !== pendingLogId
    && (excludeDraftId === undefined || log.sourceDraftId !== excludeDraftId) && workoutLogWasBefore(log, before)));
}

/** 由目标组次生成初始逐组行：至少一行，所有计划组均带入目标次数作为默认值。 */
export function createInitialSets(planExercise: Pick<PlanExercise, 'prescription'>): WorkoutSet[] {
  const prescription = planExercise.prescription;
  const planned = prescription.sets >= 1 ? prescription.sets : 1;
  return Array.from({ length: planned }, (_, index) => createEmptySet(index, planned, prescription));
}

function createEmptySet(index: number, planned: number, prescription: ExercisePrescription): WorkoutSet {
  const isTimed = typeof prescription.durationSeconds === 'number' && prescription.durationSeconds > 0;
  if (isTimed) {
    return {
      id: `ws-${index}-${Date.now().toString(36)}`,
      type: 'timed',
      ...(typeof prescription.durationSeconds === 'number' ? { durationSeconds: prescription.durationSeconds } : {}),
    };
  }
  return {
    id: `ws-${index}-${Date.now().toString(36)}`,
    type: 'working',
    ...(typeof prescription.repMin === 'number' ? { reps: prescription.repMin } : {}),
  };
}

/** 从某动作最近一次完成的记录中，带出上一次的逐组数据作为参考；返回可供修改的副本。 */
export function recallLastSets(
  previous: Pick<WorkoutExerciseResult, 'sets'> | undefined,
  targetCount: number,
  fallback: WorkoutSet[],
): WorkoutSet[] {
  const source = previous?.sets ?? [];
  if (!source.length) return fallback.map(cloneSet);
  return Array.from({ length: targetCount }, (_, index) => {
    const reference = source[index] ?? source[source.length - 1];
    return reference ? cloneSet(reference) : cloneSet(fallback[index]!);
  });
}

function cloneSet({ id, type, reps, weightKg, durationSeconds }: WorkoutSet): WorkoutSet {
  return { id: `${id}-ref-${Date.now().toString(36)}`, type,
    ...(reps === undefined ? {} : { reps }), ...(weightKg === undefined ? {} : { weightKg }),
    ...(durationSeconds === undefined ? {} : { durationSeconds }),
  };
}

type ExerciseSummary = Pick<WorkoutExerciseResult, 'actualSets' | 'actualReps' | 'actualWeightKg'>;

function isEffectiveSet(set: WorkoutSet): boolean {
  return set.type === 'working' || set.type === 'drop';
}

function isRepCount(value: number | undefined): value is number {
  return value !== undefined && Number.isInteger(value) && value > 0;
}

function isRecordedWeight(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value >= 0;
}

export interface RecordedVolumeGap {
  set: WorkoutSet;
  side?: WorkoutSetSide;
  field: 'reps' | 'weightKg';
  reps?: number;
  weightKg?: number;
}

function volumeOfEffectiveSets(
  sets: readonly WorkoutSet[], reportGap?: (gap: RecordedVolumeGap) => void,
): { volumeKg: number | null; volumeComplete: boolean } {
  let volumeKg: number | null = null;
  let volumeComplete = true;
  function measure(set: WorkoutSet, side?: WorkoutSetSide) {
    const { reps, weightKg } = side ? set.split![side] : set;
    const knownReps = isRepCount(reps);
    const knownWeight = isRecordedWeight(weightKg);
    if (knownReps && knownWeight) {
      volumeKg = (volumeKg ?? 0) + reps * weightKg;
      return;
    }
    volumeComplete = false;
    if (!reportGap) return;
    const row = { set, ...(side ? { side } : {}) };
    if (!knownWeight) reportGap({ ...row, field: 'weightKg', ...(knownReps ? { reps } : {}) });
    if (!knownReps) reportGap({ ...row, field: 'reps', ...(knownWeight ? { weightKg } : {}) });
  }
  for (const set of sets) {
    if (!set.split) measure(set);
    else {
      if (!set.split.left.confirmed && !set.split.right.confirmed) volumeComplete = false;
      for (const side of WORKOUT_SET_SIDES) if (set.split[side].confirmed) measure(set, side);
    }
  }
  return { volumeKg, volumeComplete };
}

function summarizeEffectiveSets(workedSets: readonly WorkoutSet[]): ExerciseSummary {
  const summary: ExerciseSummary = {};
  if (workedSets.length) summary.actualSets = workedSets.length;
  const withWeight = workedSets.filter((set): set is WorkoutSet & { weightKg: number } => isRecordedWeight(set.weightKg));
  if (withWeight.length) {
    const heaviest = withWeight.reduce((a, b) => (a.weightKg >= b.weightKg ? a : b));
    summary.actualWeightKg = heaviest.weightKg;
    if (isRepCount(heaviest.reps)) summary.actualReps = heaviest.reps;
  } else {
    const reps = workedSets.map((set) => set.reps).filter(isRepCount);
    if (reps.length) summary.actualReps = Math.max(...reps);
  }
  return summary;
}

type WorkoutSetValues = Omit<WorkoutSet, 'id'>;
type WorkoutSetValidationIssue = 'invalid-reps' | 'invalid-weight' | 'invalid-duration';
type WorkoutSetCommandIssue = WorkoutSetValidationIssue | 'wrong-exercise' | 'missing-set' | 'invalid-order'
  | 'confirmed-set' | 'invalid-time' | 'no-confirmed-sets' | 'has-confirmed-sets' | 'invalid-effort'
  | 'side-not-supported' | 'side-input-exists' | 'side-required' | 'unfinished-side';
type WorkoutSetCommandResult =
  | { status: 'changed' | 'unchanged'; state: WorkoutExerciseSetState }
  | { status: 'blocked'; state: WorkoutExerciseSetState; reason: WorkoutSetCommandIssue };

function editableWorkoutSetValues(type: WorkoutSetType, { reps, weightKg, durationSeconds, effort }: WorkoutSetEdit): WorkoutSetValues {
  const values = type === 'timed'
    ? { type, ...(durationSeconds == null ? {} : { durationSeconds }) }
    : { type, ...(reps == null ? {} : { reps }), ...(weightKg == null ? {} : { weightKg }) };
  return effort == null ? values : { ...values, effort: { unit: effort.unit, value: effort.value } };
}

export function workoutSetId({ draftId, exerciseInstanceId }: WorkoutExerciseSetScope, sequence: number): string {
  return `ws-${JSON.stringify([draftId, exerciseInstanceId, sequence])}`;
}

export const GENERATED_WARMUP_SET_PREFIX = 'warmup-generated:';

export function generatedWarmupSetId(scope: WorkoutExerciseSetScope, sequence: number): string {
  return `${GENERATED_WARMUP_SET_PREFIX}${workoutSetId(scope, sequence)}`;
}

export function workoutSetSequence(scope: WorkoutExerciseSetScope, setId: string): number | null {
  const id = setId.startsWith(GENERATED_WARMUP_SET_PREFIX) ? setId.slice(GENERATED_WARMUP_SET_PREFIX.length) : setId;
  const prefix = workoutSetId(scope, 0).slice(0, -2);
  if (!id.startsWith(prefix) || !id.endsWith(']')) return null;
  const sequence = Number(id.slice(prefix.length, -1));
  return Number.isSafeInteger(sequence) && sequence >= 0 && workoutSetId(scope, sequence) === id ? sequence : null;
}

export function isGeneratedWarmupSet(scope: WorkoutExerciseSetScope, setId: string): boolean {
  return setId.startsWith(GENERATED_WARMUP_SET_PREFIX) && workoutSetSequence(scope, setId) !== null;
}

export function workoutExerciseInstanceId(planExerciseId: string, index: number): string {
  return JSON.stringify([planExerciseId, index]);
}

export function workoutPrescriptionTargets(prescription: WorkoutPrescriptionTargets | undefined): WorkoutPrescriptionTargets {
  const { repMin, repMax, durationSeconds } = prescription ?? {};
  return {
    ...(isRepCount(repMin) && isRepCount(repMax) && Number.isSafeInteger(repMin) && Number.isSafeInteger(repMax) && repMin <= repMax ? { repMin, repMax } : {}),
    ...(isRepCount(durationSeconds) && Number.isSafeInteger(durationSeconds) ? { durationSeconds } : {}),
  };
}

export type WorkoutReferenceSource = WorkoutExerciseReference | readonly WorkoutSet[] | undefined;

/** 可核验的原处方组按初建序号对齐。其余实做组按同组型、同模式排列，缺口不前移。 */
function referencePosition(previous: WorkoutReferenceSource, index: number, type: WorkoutSetType, split: boolean) {
  if (!previous || index < 0) return null;
  const reference = 'sets' in previous ? previous : undefined;
  const sets = 'sets' in previous ? previous.sets : previous;
  const planned = reference?.planned;
  let ordinal = 0;
  let matched = -1;
  let position = -1;
  for (let i = 0; i < sets.length; i++) {
    const set = sets[i];
    if (!set) { ordinal++; continue; }
    if (set.type !== type || !!set.split !== split) continue;
    const slot = planned ? planned.sequences[i] : ordinal++;
    if (slot == null || slot > index || slot <= position) continue;
    matched = i;
    position = slot;
    if (slot === index) break;
  }
  if (matched < 0 || (position !== index && index < (planned?.count ?? ordinal))) return null;
  const source = sets[matched]!;
  return {
    source,
    metadata: {
      kind: position === index ? 'original' as const : 'reused-last' as const,
      alignment: planned ? 'sequence' as const : 'order' as const,
      sourceIndex: reference?.sourceIndices?.[matched] ?? matched, sourceSetId: source.id,
    },
  };
}

type WorkoutSetNumbers = Pick<WorkoutSet, 'weightKg' | 'reps' | 'durationSeconds'>;

function recordedSetNumbers(source: WorkoutSet): WorkoutSetNumbers | undefined {
  if (source.type === 'timed') return isRepCount(source.durationSeconds) ? { durationSeconds: source.durationSeconds } : undefined;
  const values = {
    ...(isRepCount(source.reps) ? { reps: source.reps } : {}),
    ...(isRecordedWeight(source.weightKg) ? { weightKg: source.weightKg } : {}),
  };
  return values.reps === undefined && values.weightKg === undefined ? undefined : values;
}

/** 只将可编辑数值带入新草稿，源组身份不随输入复制。 */
export function workoutSetReference(previous: WorkoutReferenceSource, index: number, type: WorkoutSetType) {
  const match = referencePosition(previous, index, type, false);
  if (!match) return null;
  const values = recordedSetNumbers(match.source);
  return values ? { ...match.metadata, values: { type, ...values } } : null;
}

export function workoutSetSideReference(previous: WorkoutReferenceSource, index: number, type: WorkoutSetType, side: WorkoutSetSide) {
  const match = referencePosition(previous, index, type, true);
  if (!match) return null;
  const values = recordedWorkoutSetSides(match.source).find((entry) => entry.side === side);
  return values ? { ...match.metadata, values } : null;
}

/** 初建按当前处方生成。序号是本次动作单调分配的身份，不是行位置。 */
export function createWorkoutExerciseSetState(
  { draftId, exerciseInstanceId }: WorkoutExerciseSetScope,
  prescription: ExercisePrescription,
  previous?: WorkoutReferenceSource,
): WorkoutExerciseSetState {
  const scope = { draftId, exerciseInstanceId };
  const plannedSetCount = isRepCount(prescription.sets) ? prescription.sets : 1;
  const type = isRepCount(prescription.durationSeconds) ? 'timed' : 'working';
  const defaults = editableWorkoutSetValues(type, {
    ...(prescription.repMin === undefined ? {} : { reps: prescription.repMin }),
    ...(prescription.durationSeconds === undefined ? {} : { durationSeconds: prescription.durationSeconds }),
  });
  const sets = Array.from({ length: plannedSetCount }, (_, index) => ({
    ...defaults,
    ...workoutSetReference(previous, index, type)?.values,
    id: workoutSetId(scope, index),
  }));
  return { ...scope, sets, plannedSetCount, nextSetSequence: plannedSetCount };
}

function workoutSetValidationIssue(set: WorkoutSetValues, confirming: boolean): WorkoutSetValidationIssue | null {
  const { type, durationSeconds, reps, weightKg } = set;
  if (type === 'timed') {
    if (reps !== undefined) return 'invalid-reps';
    if (weightKg !== undefined) return 'invalid-weight';
    return (confirming || durationSeconds !== undefined) && !isRepCount(durationSeconds) ? 'invalid-duration' : null;
  }
  if (durationSeconds !== undefined) return 'invalid-duration';
  if ((confirming || reps !== undefined) && !isRepCount(reps)) return 'invalid-reps';
  if (weightKg !== undefined && !isRecordedWeight(weightKg)) return 'invalid-weight';
  return null;
}

export function validateWorkoutSetForConfirmation(set: WorkoutSetValues): WorkoutSetValidationIssue | null {
  if (set.split !== undefined) {
    if (set.type === 'timed' || set.reps !== undefined || set.weightKg !== undefined || set.durationSeconds !== undefined
      || !isWorkoutSetSplit(set.split) || !isCompletedWorkoutSetSplit(set.split)) return 'invalid-reps';
    return null;
  }
  return workoutSetValidationIssue(set, true);
}

function isConfirmedWorkoutSet(set: WorkoutSetDraft): set is WorkoutSetDraft & { confirmedAt: string } {
  return set.confirmedAt !== undefined && Number.isFinite(Date.parse(set.confirmedAt))
    && (set.confirmedFromLegacy === true || !validateWorkoutSetForConfirmation(set));
}

export interface WorkoutSetReuse {
  exerciseInstanceId: string;
  setId: string;
  type: WorkoutSetType;
  side?: WorkoutSetSide;
  sourceSetId: string;
  sourceNumber: number;
  values: Readonly<WorkoutSetNumbers>;
  /** 点击时核对两行仍是展示建议时的原件。 */
  source: WorkoutSetDraft;
  target: WorkoutSetDraft;
}

/** 只在最近可用组与当前输入有差异时提示，不能跳过同值组去取更早的成绩。 */
export function workoutSetReuse(exercise: WorkoutDraftExercise, setId: string, side?: WorkoutSetSide): WorkoutSetReuse | undefined {
  const { sets, exerciseInstanceId } = exercise;
  const index = sets.findIndex((set) => set.id === setId);
  const target = sets[index];
  if (!target || exercise.finish || target.confirmedAt !== undefined || !!target.split !== (side !== undefined)) return;
  if (side && (!target.split?.[side] || target.split[side].confirmed)) return;
  const input: WorkoutSetNumbers = side ? target.split![side] : target;
  for (let i = index - 1; i >= 0; i--) {
    const source = sets[i]!;
    if (source.type !== target.type || !!source.split !== !!target.split || !isConfirmedWorkoutSet(source)) continue;
    const values: WorkoutSetNumbers | undefined = side ? recordedWorkoutSetSideValues(source, side) : recordedSetNumbers(source);
    if (!values) continue;
    if ((values.weightKg === undefined || values.weightKg === input.weightKg)
      && (values.reps === undefined || values.reps === input.reps)
      && (values.durationSeconds === undefined || values.durationSeconds === input.durationSeconds)) return;
    return {
      exerciseInstanceId, setId, type: target.type, ...(side ? { side } : {}),
      sourceSetId: source.id, sourceNumber: i + 1, source, target, values,
    };
  }
}

export function countConfirmedWorkoutSets(exercises: readonly WorkoutDraftExercise[]): number {
  return exercises.reduce((count, { sets }) => count + sets.filter(isConfirmedWorkoutSet).length, 0);
}

function hasUnfinishedWorkoutSide(set: WorkoutSetDraft) {
  return !!set.split && !isConfirmedWorkoutSet(set) && recordedWorkoutSetSides(set).length > 0;
}

function workoutSideEdit(set: WorkoutSetDraft, side: WorkoutSetSide, patch: WorkoutSetSideEdit | undefined, confirm: boolean) {
  if (!set.split) return undefined;
  const current = set.split[side];
  const reps = patch?.reps === undefined ? current.reps : patch.reps;
  const weightKg = patch?.weightKg === undefined ? current.weightKg : patch.weightKg;
  const next = { ...set.split, [side]: {
    ...(reps == null ? {} : { reps }), ...(weightKg == null ? {} : { weightKg }), ...(confirm ? { confirmed: true } : {}),
  } };
  return isWorkoutSetSplit(next) ? next : undefined;
}

/** 校验命令的草稿、动作和行身份；原地重试不消耗新的组序号。 */
export function applyWorkoutExerciseSetCommand(
  state: WorkoutExerciseSetState, command: WorkoutExerciseSetCommand, canEnableSides = false, nextSupersetRound?: number,
): WorkoutSetCommandResult {
  const unchanged = { status: 'unchanged', state } as const;
  const block = (reason: WorkoutSetCommandIssue): WorkoutSetCommandResult => ({ status: 'blocked', state, reason });
  const change = (next: WorkoutExerciseSetState, reopen = false): WorkoutSetCommandResult => {
    if (reopen) delete next.finish;
    return { status: 'changed', state: next };
  };
  if (state.draftId !== command.draftId || state.exerciseInstanceId !== command.exerciseInstanceId) return block('wrong-exercise');
  switch (command.kind) {
    case 'add': {
      if (command.sequence !== state.nextSetSequence) return unchanged;
      const id = workoutSetId(state, command.sequence);
      const supersetRound = command.type === 'warmup' ? undefined : nextSupersetRound;
      return change({ ...state, sets: [...state.sets, { id, type: command.type, ...(supersetRound === undefined ? {} : { supersetRound }) }],
        nextSetSequence: command.sequence + 1 }, true);
    }
    case 'reorder': {
      const byId = new Map(state.sets.map((set) => [set.id, set]));
      const reordered = command.setIds.map((id) => byId.get(id));
      if (new Set(command.setIds).size !== state.sets.length || reordered.length !== state.sets.length
        || !reordered.every((set) => set !== undefined)) return block('invalid-order');
      if (reordered.every((set, index) => set === state.sets[index])) return unchanged;
      const canMoveRound = (set: WorkoutSetDraft) => set.supersetRound !== undefined && set.confirmedAt === undefined && !hasUnfinishedWorkoutSide(set);
      const rounds = state.sets.filter(canMoveRound).map(({ supersetRound }) => supersetRound!).sort((a, b) => a - b);
      const sets = reordered.map((set) => canMoveRound(set) ? { ...set, supersetRound: rounds.shift()! } : set);
      return change({ ...state, sets });
    }
    case 'finish-partial': {
      if (state.sets.some(hasUnfinishedWorkoutSide)) return block('unfinished-side');
      const confirmed = state.sets.filter(isConfirmedWorkoutSet).length;
      if (!confirmed) return block('no-confirmed-sets');
      if (confirmed === state.sets.length || state.finish === 'partial') return unchanged;
      return change({ ...state, finish: 'partial' });
    }
    case 'skip':
      if (state.sets.some(hasUnfinishedWorkoutSide)) return block('unfinished-side');
      if (state.sets.some(isConfirmedWorkoutSet)) return block('has-confirmed-sets');
      return state.finish === 'skipped' ? unchanged : change({ ...state, finish: 'skipped' });
    case 'reopen':
      return state.finish === undefined ? unchanged : change({ ...state }, true);
  }

  const set = state.sets.find((item) => item.id === command.setId);
  if (!set) return command.kind === 'remove' ? unchanged : block('missing-set');
  const replace = (next: WorkoutSetDraft, reopen = false) =>
    change({ ...state, sets: state.sets.map((item) => item === set ? next : item) }, reopen);
  switch (command.kind) {
    case 'confirm': {
      if (isConfirmedWorkoutSet(set)) return unchanged;
      if (set.split) return block('side-required');
      if (command.patch?.effort != null && !isWorkoutSetEffort(command.patch.effort)) return block('invalid-effort');
      const values = command.patch ? editableWorkoutSetValues(set.type, { ...set, ...command.patch }) : set;
      const issue = validateWorkoutSetForConfirmation(values);
      if (issue) return block(issue);
      if (!Number.isFinite(Date.parse(command.confirmedAt))) return block('invalid-time');
      const confirmed: WorkoutSetDraft = { ...values, id: set.id, confirmedAt: command.confirmedAt,
        ...(set.supersetRound === undefined ? {} : { supersetRound: set.supersetRound }),
      };
      delete confirmed.prefilledByCombination;
      return replace(confirmed, true);
    }
    case 'undo': {
      if (set.split) return block('side-required');
      if (set.confirmedAt === undefined) return unchanged;
      const next = { ...set };
      delete next.confirmedAt;
      delete next.confirmedFromLegacy;
      return replace(next, true);
    }
    case 'remove': {
      if ((set.confirmedAt !== undefined || hasUnfinishedWorkoutSide(set)) && !command.allowConfirmed) return block('confirmed-set');
      return change({ ...state, sets: state.sets.filter((item) => item !== set) }, set.confirmedAt !== undefined);
    }
    case 'set-side-mode': {
      if (Boolean(set.split) === command.enabled) return unchanged;
      if (set.confirmedAt !== undefined) return block('confirmed-set');
      if (command.enabled && (!canEnableSides || set.type === 'timed')) return block('side-not-supported');
      if (!command.enabled && set.split && hasWorkoutSetSideInput(set.split)) return block('side-input-exists');
      return replace({ id: set.id, type: set.type, ...(set.effort ? { effort: set.effort } : {}),
        ...(set.supersetRound === undefined ? {} : { supersetRound: set.supersetRound }),
        ...(command.enabled ? { split: { left: {}, right: {} } } : {}),
      });
    }
    case 'edit-side':
    case 'confirm-side': {
      const { side } = command;
      if (!set.split || (side !== 'left' && side !== 'right')) return block('side-required');
      if (set.split[side].confirmed && command.kind === 'confirm-side') return unchanged;
      if (set.confirmedAt !== undefined || set.split[side].confirmed) return block('confirmed-set');
      const confirming = command.kind === 'confirm-side';
      const split = workoutSideEdit(set, side, command.patch, confirming);
      if (!split) return block('invalid-reps');
      if (confirming && !Number.isFinite(Date.parse(command.confirmedAt))) return block('invalid-time');
      if (!confirming && split[side].reps === set.split[side].reps && split[side].weightKg === set.split[side].weightKg) return unchanged;
      return replace({ ...set, split,
        ...(confirming && isCompletedWorkoutSetSplit(split) ? { confirmedAt: command.confirmedAt } : {}),
      }, state.finish === 'skipped' || (confirming && state.finish === 'partial'));
    }
    case 'finish-side': {
      const { side, confirmedAt } = command;
      if (!set.split || (side !== 'left' && side !== 'right')) return block('side-required');
      if (set.split.endedWith === side) return unchanged;
      if (set.confirmedAt !== undefined || !set.split[side].confirmed) return block('unfinished-side');
      if (!Number.isFinite(Date.parse(confirmedAt))) return block('invalid-time');
      return replace({ ...set, split: { ...set.split, endedWith: side }, confirmedAt }, true);
    }
    case 'reopen-sides':
    case 'undo-side': {
      const side = command.kind === 'undo-side' ? command.side : undefined;
      if (!set.split || (side !== undefined && side !== 'left' && side !== 'right')) return block('side-required');
      if (side === undefined ? !set.split.endedWith : !set.split[side].confirmed) return unchanged;
      const split = { ...set.split };
      delete split.endedWith;
      if (side) {
        split[side] = { ...split[side] };
        delete split[side].confirmed;
      }
      const next = { ...set, split };
      delete next.confirmedAt;
      return replace(next, true);
    }
    case 'edit': {
      const { effort, ...performance } = command.patch;
      if (effort != null && !isWorkoutSetEffort(effort)) return block('invalid-effort');
      if (effort !== undefined && Object.keys(performance).length === 0) {
        if (sameWorkoutSetEffort(set.effort, effort ?? undefined)) return unchanged;
        // 仅记录评分。保留训练表现、确认状态、休息和组合预填信息。
        const next = { ...set };
        if (effort === null) delete next.effort;
        else next.effort = { unit: effort.unit, value: effort.value };
        return replace(next);
      }
      if (set.confirmedAt !== undefined) return block('confirmed-set');
      if (set.split) return block('side-required');
      const next = editableWorkoutSetValues(command.patch.type ?? set.type, { ...set, ...command.patch });
      const issue = workoutSetValidationIssue(next, false);
      if (issue) return block(issue);
      if (next.type === set.type && next.reps === set.reps && next.weightKg === set.weightKg
        && next.durationSeconds === set.durationSeconds && sameWorkoutSetEffort(next.effort, set.effort)) return unchanged;
      const supersetRound = next.type === 'warmup' ? undefined : set.supersetRound ?? nextSupersetRound;
      return replace({ id: set.id, ...next, ...(supersetRound === undefined ? {} : { supersetRound }) }, state.finish === 'skipped');
    }
  }
}

export function workoutExerciseSetProgress(state: Pick<WorkoutExerciseSetState, 'sets' | 'finish'>) {
  const confirmedSets = state.sets.filter(isConfirmedWorkoutSet);
  const effectiveSets = confirmedSets.filter(isEffectiveSet);
  const hasPendingValues = state.sets.some((set) => !isConfirmedWorkoutSet(set) && (set.effort !== undefined
    || (set.split && hasWorkoutSetSideInput(set.split))
    || (!set.prefilledByCombination && (set.reps !== undefined || set.weightKg !== undefined || set.durationSeconds !== undefined))));
  const status = confirmedSets.length > 0
    ? confirmedSets.length === state.sets.length ? 'complete' : state.finish === 'partial' ? 'partial' : 'in-progress'
    : state.finish === 'skipped' ? 'skipped' : 'not-started';
  return {
    status,
    rowCount: state.sets.length,
    hasPendingValues,
    confirmedSets,
    effectiveSets,
    volumeKg: volumeOfEffectiveSets(effectiveSets).volumeKg,
    timedSeconds: confirmedSets.reduce((total, set) => total + (workoutHistorySetDuration(set) ?? 0), 0),
  };
}

/** 整场结算拒绝静默忽略有成果但尚未结束的动作。返回的组快照不带入未确认的值。 */
export function projectWorkoutSetCompletion(states: readonly WorkoutExerciseSetState[]) {
  const exercises = [];
  const unfinishedWithConfirmed: string[] = [];
  let confirmedSetCount = 0;
  let effectiveSetCount = 0;
  let volumeKg: number | null = null;
  let timedSeconds = 0;
  for (const state of states) {
    const progress = workoutExerciseSetProgress(state);
    if (progress.status !== 'complete' && progress.status !== 'partial') {
      if (progress.confirmedSets.length || state.sets.some(hasUnfinishedWorkoutSide)) unfinishedWithConfirmed.push(state.exerciseInstanceId);
      continue;
    }
    exercises.push({
      exerciseInstanceId: state.exerciseInstanceId,
      status: progress.status,
      plannedSetCount: state.plannedSetCount,
      sets: progress.confirmedSets.map((set) => {
        const result = { ...set, ...(set.split ? { split: workoutSetSplitSnapshot(set.split) } : {}) };
        delete result.supersetRound;
        return result;
      }),
      ...summarizeEffectiveSets(progress.effectiveSets),
    });
    confirmedSetCount += progress.confirmedSets.length;
    effectiveSetCount += progress.effectiveSets.length;
    if (progress.volumeKg !== null) volumeKg = (volumeKg ?? 0) + progress.volumeKg;
    timedSeconds += progress.timedSeconds;
  }
  return {
    canComplete: exercises.length > 0 && unfinishedWithConfirmed.length === 0,
    exerciseCount: exercises.length,
    exercises,
    unfinishedWithConfirmed,
    confirmedSetCount,
    effectiveSetCount,
    volumeKg,
    timedSeconds,
  };
}

/** 生产草稿只存一份组，计划动作 ID 与本次动作实例分别保留。 */
export interface WorkoutExerciseReference {
  logId: string;
  sets: readonly WorkoutSet[];
  localDate?: WorkoutLog['localDate'];
  exerciseIndex?: number;
  exerciseInstanceId?: string;
  summary?: ExerciseSummary;
  sourceIndices?: readonly number[];
  planned?: { count: number; sequences: readonly (number | null)[] };
}

function referenceForExercise(log: WorkoutLog, exercise: WorkoutExerciseResult, exerciseIndex: number, recorded: RecordedExercise): WorkoutExerciseReference {
  const { sets, summary } = recorded;
  const { exerciseInstanceId } = exercise;
  const plannedSetCount = exercise.plannedSequenceLimit ?? exercise.plannedSetCount;
  const reference: WorkoutExerciseReference = {
    logId: log.id, localDate: log.localDate, exerciseIndex, sets,
    ...(exerciseInstanceId ? { exerciseInstanceId } : {}),
    ...(sets.length ? {} : { summary }),
  };
  if (!sets.length) return reference;
  if (sets.length !== exercise.sets?.length) reference.sourceIndices = sets.map((set) => exercise.sets!.indexOf(set));
  if (log.sourceDraftId && exerciseInstanceId && plannedSetCount !== undefined
    && (plannedSetCount > 0 || exercise.planExerciseId) && exercise.setModel === 'confirmed') {
    const scope = { draftId: log.sourceDraftId, exerciseInstanceId };
    const sequences = sets.map(({ id }) => workoutSetSequence(scope, id));
    if (sequences.some((sequence) => sequence !== null)) {
      reference.planned = {
        count: plannedSetCount,
        sequences: sequences.map((sequence, i) => sequence !== null && sequence < plannedSetCount
          && !isGeneratedWarmupSet(scope, sets[i]!.id) ? sequence : null),
      };
    }
  }
  return reference;
}

export function latestWorkoutExerciseReferences(logs: readonly WorkoutLog[], exerciseIds: readonly string[], window?: WorkoutReferenceWindow) {
  const remaining = new Set(exerciseIds);
  const references = new Map<string, WorkoutExerciseReference>();
  for (const log of workoutReferenceLogs(logs, window)) {
    for (const [exerciseIndex, exercise] of log.exercises.entries()) {
      if (!remaining.has(exercise.exerciseId)) continue;
      const recorded = readRecordedExercise(exercise);
      if (recorded) {
        remaining.delete(exercise.exerciseId);
        references.set(exercise.exerciseId, referenceForExercise(log, exercise, exerciseIndex, recorded));
      }
    }
    if (remaining.size === 0) break;
  }
  return references;
}

export function createWorkoutDraftExercises(
  draftId: string,
  session: PlanSession,
  resolveName: (exerciseId: string) => { chineseName: string; englishName: string },
  previous: ReadonlyMap<string, WorkoutExerciseReference>,
): WorkoutDraftExercise[] {
  const members = new Set(session.supersets?.flatMap(({ exerciseIds }) => exerciseIds));
  return [...session.exercises].sort((left, right) => left.order - right.order).map((planExercise, index) => {
    const { id: planExerciseId, exerciseId, prescription } = planExercise;
    const exerciseInstanceId = workoutExerciseInstanceId(planExerciseId, index);
    const { sets, plannedSetCount, nextSetSequence } = createWorkoutExerciseSetState(
      { draftId, exerciseInstanceId }, prescription, previous.get(exerciseId),
    );
    const { chineseName, englishName } = resolveName(exerciseId);
    const restTargetSeconds = prescription.restSeconds ?? DEFAULT_REST_TARGET_SECONDS;
    const scheduled = members.has(planExerciseId) ? sets.map((set, round) => ({ ...set, supersetRound: round })) : sets;
    return { planExerciseId, exerciseId, chineseNameSnapshot: chineseName, englishNameSnapshot: englishName,
      exerciseInstanceId, sets: scheduled, plannedSetCount, nextSetSequence, prescriptionTargets: workoutPrescriptionTargets(prescription),
      ...(Number.isSafeInteger(restTargetSeconds) && restTargetSeconds >= 0 ? { restTargetSeconds } : {}) };
  });
}

export function isWorkoutDraftExerciseCompleted(exercise: WorkoutDraftExercise): boolean {
  if (exercise.sets.length === 0) return exercise.legacyAggregate?.completed === true;
  const { status } = workoutExerciseSetProgress(exercise);
  return status === 'complete' || status === 'partial';
}

export function workoutDraftExerciseSummary(exercise: WorkoutDraftExercise): ExerciseSummary {
  return exercise.sets.length === 0 ? legacyWorkoutAggregateValues(exercise.legacyAggregate)
    : summarizeEffectiveSets(workoutExerciseSetProgress(exercise).effectiveSets);
}

function legacyWorkoutAggregateValues(values: ExerciseSummary | undefined): ExerciseSummary {
  return {
    ...(values?.actualSets === undefined ? {} : { actualSets: values.actualSets }),
    ...(values?.actualReps === undefined ? {} : { actualReps: values.actualReps }),
    ...(values?.actualWeightKg === undefined ? {} : { actualWeightKg: values.actualWeightKg }),
  };
}

export type WorkoutDraftEditResult =
  | { status: 'changed' | 'unchanged'; draft: WorkoutDraft }
  | { status: 'blocked'; message: string };

const workoutSetIssueMessages: Record<WorkoutSetCommandIssue, string> = {
  'invalid-reps': '次数须为正整数。',
  'invalid-weight': '重量须为非负有限数。',
  'invalid-duration': '时长须为正整数秒。',
  'invalid-effort': 'RPE 须为 1–10 的半步值，RIR 须为非负整数。',
  'side-not-supported': '该动作或组型不支持分侧记录。',
  'side-input-exists': '请先撤销并清空两侧输入，再关闭分侧。',
  'side-required': '请在本组按左右侧编辑或确认。',
  'unfinished-side': '请完成另一侧，或明确仅按已做的一侧结束本组。',
  'wrong-exercise': '这份训练草稿已变化。',
  'missing-set': '这一组已不在草稿中。',
  'invalid-order': '组行已变更，请重新检查顺序。',
  'confirmed-set': '请先撤销该组确认再编辑，或明确确认删除。',
  'invalid-time': '无法读取确认时间。',
  'no-confirmed-sets': '请至少确认一组。',
  'has-confirmed-sets': '此动作已有确认组，请先撤销或按已做组结束。',
};

function replaceDraftExercise(
  draft: WorkoutDraft, exercise: WorkoutDraftExercise, next: WorkoutDraftExercise, now: string,
): { status: 'changed'; draft: WorkoutDraft } {
  return { status: 'changed', draft: { ...draft, updatedAt: now, exercises: draft.exercises.map((item) => item === exercise ? next : item) } };
}

function findDraftExercise(draft: WorkoutDraft, scope: WorkoutExerciseSetScope) {
  return draft.id === scope.draftId ? draft.exercises.find((item) => item.exerciseInstanceId === scope.exerciseInstanceId) : undefined;
}

function withDraftSetState(exercise: WorkoutDraftExercise, state: WorkoutExerciseSetState): WorkoutDraftExercise {
  const { sets, nextSetSequence, finish } = state;
  const next = { ...exercise, sets, nextSetSequence };
  if (finish === undefined) delete next.finish;
  else next.finish = finish;
  return next;
}

export function applyWorkoutDraftSetCommand(
  draft: WorkoutDraft, command: WorkoutExerciseSetCommand, now: string, prescribedRestSeconds?: number, catalog?: ExerciseCatalog,
): WorkoutDraftEditResult {
  if (draft.pausedAt) return { status: 'blocked', message: '继续训练后可确认下一组或打卡。' };
  const exercise = findDraftExercise(draft, command);
  if (!exercise) return { status: 'blocked', message: workoutSetIssueMessages['wrong-exercise'] };
  if (exercise.sets.length === 0 && exercise.legacyAggregate?.completed) {
    return { status: 'blocked', message: '请先取消旧动作的完成标记，再添加或修改逐组记录。' };
  }
  const targetSet = 'setId' in command ? exercise.sets.find(({ id }) => id === command.setId) : undefined;
  const allowSides = command.kind === 'set-side-mode' && command.enabled && !!targetSet && canUseWorkoutSetSides(exercise.exerciseId, targetSet.type, catalog);
  const planExerciseId = exercise.planExerciseId;
  const inSuperset = draft.source === 'plan' && planExerciseId !== undefined
    && draft.supersets?.some(({ exerciseIds }) => exerciseIds.includes(planExerciseId));
  const needsRound = inSuperset && (command.kind === 'add' && command.type !== 'warmup'
    || command.kind === 'edit' && command.patch.type !== undefined && command.patch.type !== 'warmup' && targetSet?.type === 'warmup');
  const nextRound = needsRound ? draft.exercises.reduce((maximum, item) => item.planExerciseId === planExerciseId
    ? item.sets.reduce((round, set) => Math.max(round, (set.supersetRound ?? -1) + 1), maximum) : maximum, 0) : undefined;
  if (nextRound !== undefined && !Number.isSafeInteger(nextRound)) return { status: 'blocked', message: '此动作无法再分配新的超级组轮次。' };
  const result = applyWorkoutExerciseSetCommand({ ...exercise, draftId: draft.id }, command, allowSides, nextRound);
  if (result.status === 'blocked') return { status: 'blocked', message: workoutSetIssueMessages[result.reason] };
  if (result.status === 'unchanged') return { status: 'unchanged', draft };
  const changed = replaceDraftExercise(draft, exercise, withDraftSetState(exercise, result.state), now);
  const updated = changed.draft;
  const hasNextSet = () => updated.exercises.some((item) => item.finish === undefined && item.sets.some(({ confirmedAt }) => confirmedAt === undefined));
  if (command.kind === 'confirm' || command.kind === 'finish-side' || (command.kind === 'confirm-side'
    && result.state.sets.some(({ id, confirmedAt }) => id === command.setId && confirmedAt !== undefined))) {
    // 下一次成功确认结算上一段，随后才按本组处方决定是否启动。
    const settled = settleWorkoutRest(updated, now);
    const target = workoutSupersetRestSeconds(settled, exercise.exerciseInstanceId, command.setId)
      ?? exercise.restTargetSeconds ?? prescribedRestSeconds ?? DEFAULT_REST_TARGET_SECONDS;
    return { status: 'changed', draft: hasNextSet() ? startWorkoutRest(settled, now, target, {
      ...workoutRestIdentity(exercise), sourceSetId: command.setId,
    }) : settled };
  }
  const rest = updated.rest;
  const restOwner = workoutRestOwner(draft);
  const roundRestEnded = rest?.sourceSetId && restOwner
    && workoutSupersetRestSeconds(draft, restOwner.exerciseInstanceId, rest.sourceSetId)
    && !workoutSupersetRestSeconds(updated, restOwner.exerciseInstanceId, rest.sourceSetId);
  if (rest && (
    ((command.kind === 'undo' || command.kind === 'remove' || command.kind === 'undo-side' || command.kind === 'reopen-sides') && rest.sourceSetId === command.setId) ||
    (command.kind === 'skip' && workoutRestOwner(updated)?.exerciseInstanceId === exercise.exerciseInstanceId) ||
    ((command.kind === 'finish-partial' || command.kind === 'skip' || command.kind === 'remove') && !hasNextSet()) || roundRestEnded
  )) return { status: 'changed', draft: settleWorkoutRest(updated, now) };
  return changed;
}

/** 旧打卡页只保留整动作按钮；校验整项后一次写入，错误时保留所有现有输入。 */
export function setWholeWorkoutDraftExerciseCompletion(
  draft: WorkoutDraft, scope: WorkoutExerciseSetScope, completed: boolean, now: string,
): WorkoutDraftEditResult {
  if (draft.pausedAt) return { status: 'blocked', message: '继续训练后可确认下一组或打卡。' };
  const exercise = findDraftExercise(draft, scope);
  if (!exercise) return { status: 'blocked', message: workoutSetIssueMessages['wrong-exercise'] };
  if (exercise.sets.length === 0) {
    const legacy = exercise.legacyAggregate;
    if (legacy) {
      return legacy.completed === completed ? { status: 'unchanged', draft }
        : replaceDraftExercise(draft, exercise, { ...exercise, legacyAggregate: { ...legacyWorkoutAggregateValues(legacy), completed } }, now);
    }
    return completed ? { status: 'blocked', message: '请至少添加一组并填写有效数据。' } : { status: 'unchanged', draft };
  }
  const initial = { ...exercise, draftId: draft.id };
  let next: WorkoutExerciseSetState = initial;
  for (const [index, row] of initial.sets.entries()) {
    const command = completed ? { ...scope, kind: 'confirm' as const, setId: row.id, confirmedAt: now }
      : { ...scope, kind: 'undo' as const, setId: row.id };
    const result = applyWorkoutExerciseSetCommand(next, command);
    if (result.status === 'blocked') return { status: 'blocked', message: `第 ${index + 1} 组：${workoutSetIssueMessages[result.reason]}` };
    next = result.state;
  }
  if (next === initial) return { status: 'unchanged', draft };
  const source = draft.rest?.sourceSetId;
  const resting = !completed && source && exercise.sets.some(({ id }) => id === source) ? settleWorkoutRest(draft, now) : draft;
  return replaceDraftExercise(resting, exercise, withDraftSetState(exercise, next), now);
}

/** 保留动作顺序、名称和备注，只将已结束动作的确认组写入历史。 */
export function projectWorkoutDraftForCompletion(draft: WorkoutDraft) {
  const { unfinishedWithConfirmed, exercises: confirmed } = projectWorkoutSetCompletion(draft.exercises.map((exercise) => ({ ...exercise, draftId: draft.id })));
  const byInstance = new Map(confirmed.map((exercise) => [exercise.exerciseInstanceId, exercise]));
  const exercises = draft.exercises.map((exercise): WorkoutExerciseResult => {
    const { planExerciseId, exerciseId, chineseNameSnapshot, englishNameSnapshot, note, exerciseInstanceId, source } = exercise;
    const identity = { exerciseId, chineseNameSnapshot, englishNameSnapshot, exerciseInstanceId,
      ...(planExerciseId === undefined ? {} : { planExerciseId }), ...(source ? { source } : {}), ...(note === undefined ? {} : { note }) };
    const result = byInstance.get(exercise.exerciseInstanceId);
    if (result) {
      const limit = exercise.plannedSequenceLimit;
      return {
        ...identity, completed: true, setModel: 'confirmed', sets: result.sets, plannedSetCount: result.plannedSetCount,
        ...(draft.source === 'plan' && draft.targetSnapshot && planExerciseId && limit !== undefined && limit > result.plannedSetCount
          ? { plannedSequenceLimit: limit } : {}),
      };
    }
    if (draft.source === 'plan' && !exercise.sets.length && exercise.legacyAggregate?.completed) {
      return { ...identity, completed: true, ...legacyWorkoutAggregateValues(exercise.legacyAggregate) };
    }
    return { ...identity, completed: false, ...(exercise.finish === 'skipped' ? { skipped: true } : {}) };
  });
  return { exercises, unfinishedWithConfirmed, unfinishedSideSetCount: countUnfinishedWorkoutSideSets(draft.exercises) };
}

export function countUnfinishedWorkoutSideSets(exercises: readonly WorkoutDraftExercise[]): number {
  return exercises.reduce((count, exercise) => count + exercise.sets.filter(hasUnfinishedWorkoutSide).length, 0);
}

interface WorkoutFinishReviewContext {
  session?: PlanSession;
  references: ReadonlyMap<string, WorkoutExerciseReference>;
}

function hasWorkoutInputForReview(
  draft: Pick<WorkoutDraft, 'id'>, exercise: WorkoutDraftExercise, set: WorkoutSetDraft, index: number, context?: WorkoutFinishReviewContext,
) {
  if (set.effort !== undefined) return true;
  if (set.split) return hasWorkoutSetSideInput(set.split);
  if (set.prefilledByCombination) return false;
  if (set.weightKg !== undefined) return true;
  const value = set.type === 'timed' ? set.durationSeconds : set.reps;
  if (value === undefined) return false;
  if (!context) return true;
  const scope = { draftId: draft.id, exerciseInstanceId: exercise.exerciseInstanceId };
  const sequence = workoutSetSequence(scope, set.id) ?? index;
  const prescribed = exercise.prescriptionTargets ?? context.session?.exercises.find(({ id }) => id === exercise.planExerciseId)?.prescription;
  if (sequence >= (exercise.plannedSequenceLimit ?? exercise.plannedSetCount) || !prescribed) return true;
  const reference = workoutSetReference(context.references.get(exercise.exerciseId), sequence, set.type);
  const defaultValue = set.type === 'timed' ? prescribed.durationSeconds : prescribed.repMin;
  return reference !== null || value !== defaultValue;
}

/** 预览只读；组数来自同一份逐组确认投影，并将保留的旧汇总单独标识。 */
export function reviewWorkoutDraftCompletion(draft: Pick<WorkoutDraft, 'id' | 'source' | 'exercises' | 'pausedAt'>, context?: WorkoutFinishReviewContext) {
  const unfinishedSideSetCount = countUnfinishedWorkoutSideSets(draft.exercises);
  const rows = draft.exercises.map((exercise) => {
    const progress = workoutExerciseSetProgress(exercise);
    const legacy = draft.source === 'plan' && exercise.sets.length === 0 && exercise.legacyAggregate?.completed ? exercise.legacyAggregate : undefined;
    const skipped = progress.status === 'skipped';
    const pendingSetCount = skipped ? 0 : exercise.sets.filter((set, index) => !isConfirmedWorkoutSet(set)
      && hasWorkoutInputForReview(draft, exercise, set, index, context)).length;
    const confirmedSetCount = progress.confirmedSets.length;
    const status = legacy || progress.status === 'complete' ? 'complete'
      : confirmedSetCount ? 'partial' : skipped ? 'skipped' : pendingSetCount ? 'unconfirmed' : 'not-started';
    return {
      exerciseInstanceId: exercise.exerciseInstanceId,
      name: exercise.chineseNameSnapshot,
      status,
      confirmedSetCount,
      pendingSetCount,
      effectiveSetCount: progress.effectiveSets.length + (legacy?.actualSets ?? 0),
      timedSeconds: progress.timedSeconds,
      legacyAggregate: legacy !== undefined,
    } as const;
  });
  return {
    rows,
    confirmedSetCount: rows.reduce((sum, row) => sum + row.confirmedSetCount, 0),
    effectiveSetCount: rows.reduce((sum, row) => sum + row.effectiveSetCount, 0),
    timedSeconds: rows.reduce((sum, row) => sum + row.timedSeconds, 0),
    unfinishedSideSetCount,
    canComplete: !draft.pausedAt && !unfinishedSideSetCount && rows.some((row) => row.status === 'complete' || row.status === 'partial'),
  };
}

/** 只投影部分结束后的结果。暂停中也可查看目标进度，是否允许打卡由草稿状态决定。 */
export function finishReviewedWorkoutDraft(draft: WorkoutDraft): WorkoutDraft {
  const exercises = draft.exercises.map((exercise) => {
    const result = applyWorkoutExerciseSetCommand({ ...exercise, draftId: draft.id }, {
      draftId: draft.id, exerciseInstanceId: exercise.exerciseInstanceId, kind: 'finish-partial',
    });
    return result.status === 'changed' ? withDraftSetState(exercise, result.state) : exercise;
  });
  return { ...draft, exercises };
}

/** 草稿仍可显示已填的逐组数据。历史读取须检查动作是否完成。 */
export function computeExerciseSummary(exercise: WorkoutExerciseResult): ExerciseSummary {
  return summarizeEffectiveSets((exercise.sets ?? []).filter(isEffectiveSet));
}

export interface RecordedExercise {
  sets: WorkoutSet[];
  summary: ExerciseSummary;
  totalSets: number;
  groupCountsKnown: boolean;
  volumeKg: number | null;
  volumeComplete: boolean;
  timedSeconds: number;
}

/** 计时仅来自实际计时组，无法从场次耗时或休息时间补齐。 */
export function workoutHistorySetDuration(set: WorkoutSet): number | undefined {
  return set.type === 'timed' && isRepCount(set.durationSeconds) ? set.durationSeconds : undefined;
}

/** 同一实际动作可拆成多行。只匹配实做组型和确认的侧别，附加热身不改变比较条件。 */
export function workoutExerciseModes(records: readonly RecordedExercise[]): string | null {
  const modes = new Set<string>();
  for (const { sets } of records) {
    if (!sets.length) return null;
    for (const set of sets) {
      if (set.type === 'warmup') continue;
      if (set.type === 'timed') {
        if (workoutHistorySetDuration(set) === undefined) return null;
        modes.add('time');
      } else if (set.split) {
        const sides = recordedWorkoutSetSides(set);
        if (!sides.length) return null;
        modes.add(sides.map(({ side }) => side).join('+'));
      } else modes.add('ordinary');
    }
  }
  return modes.size ? [...modes].sort().join('/') : null;
}

export function isRecordedWorkoutExercise(exercise: WorkoutExerciseResult): boolean {
  if (exercise.skipped) return false;
  if (exercise.setModel === 'manual') return exercise.completed && exercise.sets?.some((set) => !validateWorkoutSetForConfirmation(set)) === true;
  return exercise.completed && (exercise.setModel !== 'confirmed' || exercise.sets?.some(isConfirmedWorkoutSet) === true);
}

/** 旧日志按动作级语义，新日志按确认组读取；两者共享实际组和容量投影。 */
export function readRecordedExercise(exercise: WorkoutExerciseResult, reportGap?: (gap: RecordedVolumeGap) => void): RecordedExercise | null {
  if (!isRecordedWorkoutExercise(exercise)) return null;
  const { actualSets, actualReps, actualWeightKg } = exercise;
  const sets = exercise.setModel === 'manual' ? exercise.sets?.filter((set) => !validateWorkoutSetForConfirmation(set))
    : exercise.setModel === 'confirmed' ? exercise.sets?.filter(isConfirmedWorkoutSet) : exercise.sets;
  if (!sets?.length) {
    const summary: ExerciseSummary = {};
    if (actualSets !== undefined && Number.isInteger(actualSets) && actualSets >= 0) summary.actualSets = actualSets;
    if (isRepCount(actualReps)) summary.actualReps = actualReps;
    if (isRecordedWeight(actualWeightKg)) summary.actualWeightKg = actualWeightKg;
    return {
      sets: [], summary, totalSets: summary.actualSets ?? 0, groupCountsKnown: summary.actualSets !== undefined,
      volumeKg: null, volumeComplete: false, timedSeconds: 0,
    };
  }
  const effectiveSets = sets.filter(isEffectiveSet);
  return {
    sets, summary: summarizeEffectiveSets(effectiveSets), totalSets: effectiveSets.length, groupCountsKnown: true,
    ...volumeOfEffectiveSets(effectiveSets, reportGap), timedSeconds: sets.reduce((total, set) => total + (workoutHistorySetDuration(set) ?? 0), 0),
  };
}

export function summarizeWorkoutLogWithVolumeCoverage(log: Pick<WorkoutLog, 'exercises'>) {
  let exerciseCount = 0;
  let totalSets = 0;
  let groupCountsKnown = true;
  let hasKnownGroupCount = false;
  let timedSeconds = 0;
  let totalVolumeKg: number | null = null;
  let volumeComplete = true;
  for (const exercise of log.exercises) {
    const recorded = readRecordedExercise(exercise);
    if (!recorded) continue;
    exerciseCount += 1;
    totalSets += recorded.totalSets;
    groupCountsKnown &&= recorded.groupCountsKnown;
    hasKnownGroupCount ||= recorded.groupCountsKnown;
    timedSeconds += recorded.timedSeconds;
    volumeComplete &&= recorded.volumeComplete;
    if (recorded.volumeKg !== null) totalVolumeKg = (totalVolumeKg ?? 0) + recorded.volumeKg;
  }
  return { exerciseCount, totalSets, groupCountsKnown, hasKnownGroupCount, totalVolumeKg, volumeComplete, timedSeconds };
}

export function summarizeWorkoutLog(log: Pick<WorkoutLog, 'exercises'>) {
  const { exerciseCount, totalSets, totalVolumeKg } = summarizeWorkoutLogWithVolumeCoverage(log);
  return { exerciseCount, totalSets, totalVolumeKg };
}

export function roundTrainingVolumeKg(volumeKg: number | null): number | null {
  return volumeKg === null ? null : Math.round(volumeKg * 10) / 10;
}

/** 规范化逐组数据：无逐组记录的旧动作回填初始组行，有逐组记录时回算聚合字段。 */
export function normalizeExerciseSets(exercise: WorkoutExerciseResult, planExercise?: Pick<PlanExercise, 'prescription'>): WorkoutExerciseResult {
  const hasSets = Array.isArray(exercise.sets) && exercise.sets.length > 0;
  const next = { ...exercise };
  if (!hasSets) {
    next.sets = createInitialSets(planExercise ?? { prescription: { sets: 1 } });
    return next;
  }
  return { ...next, ...computeExerciseSummary(next) };
}

export const WORKOUT_CLOCK_REVERSED_MESSAGE = '系统时间早于上次记录。时间恢复后可继续训练。';

/** 暂停期间仅经过时间和暂停累计增长。发生回拨时保留暂停起点，等待用户核对系统时间。 */
export function workoutClock(draft: WorkoutDraft, nowIso: string) {
  const now = Date.parse(nowIso);
  const start = Date.parse(draft.startedAt);
  const elapsedMs = Number.isFinite(now - start) ? Math.max(0, now - start) : 0;
  const frozen = draft.pausedAt ? Date.parse(draft.pausedAt) : now;
  const previous = draft.pausedMs ?? 0;
  const duration = frozen - start - previous;
  const currentPause = draft.pausedAt ? Math.max(0, now - frozen) : 0;
  const pausedMs = previous + (Number.isFinite(currentPause) ? currentPause : 0);
  const durationMs = Number.isFinite(duration) ? Math.max(0, duration) : 0;
  const clockReversed = !Number.isSafeInteger(pausedMs) || !Number.isFinite(now) || !Number.isFinite(duration)
    || duration < 0 || now < frozen || now < Date.parse(draft.updatedAt) || !!(draft.rest && frozen < Date.parse(draft.rest.startedAt));
  return { elapsedMs, pausedMs, durationMs, clockReversed };
}

export function pauseWorkoutDraft(draft: WorkoutDraft, nowIso: string): WorkoutDraft {
  if (draft.pausedAt || workoutClock(draft, nowIso).clockReversed) return draft;
  return { ...draft, pausedAt: nowIso, updatedAt: nowIso };
}

export function resumeWorkoutDraft(draft: WorkoutDraft, nowIso: string): WorkoutDraft {
  if (!draft.pausedAt) return draft;
  const { pausedMs, clockReversed } = workoutClock(draft, nowIso);
  if (clockReversed) return draft;
  const { pausedAt, rest, ...running } = draft;
  const resumed: WorkoutDraft = { ...running, updatedAt: nowIso, pausedMs };
  if (rest) {
    // 只平移本次暂停的毫秒数，保留原段、来源组、加时和暂停前的不足一秒。
    const delay = Date.parse(nowIso) - Date.parse(pausedAt);
    resumed.rest = { ...rest, startedAt: new Date(Date.parse(rest.startedAt) + delay).toISOString() };
  }
  return resumed;
}

/** 先按毫秒扣除暂停，再将两端独立显示为整秒。补录无训练时钟。 */
export function workoutDuration(log: WorkoutLog) {
  const elapsed = log.source === 'manual' ? NaN : Date.parse(log.completedAt) - Date.parse(log.startedAt);
  const paused = log.pausedMs ?? 0;
  if (!Number.isFinite(elapsed) || elapsed < paused) return { elapsedSeconds: null, pausedSeconds: null, durationSeconds: null };
  return { elapsedSeconds: Math.floor(elapsed / 1000), pausedSeconds: Math.floor(paused / 1000), durationSeconds: Math.floor((elapsed - paused) / 1000) };
}

function restElapsedSeconds(restStartedAt: string | null, nowIso: string): number {
  if (!restStartedAt) return 0;
  const elapsed = (Date.parse(nowIso) - Date.parse(restStartedAt)) / 1000;
  return Number.isFinite(elapsed) ? Math.max(0, Math.floor(elapsed)) : 0;
}

/** 累计训练期间组间休息秒数，包含当前段。 */
export function totalRestSeconds(restSeconds: number | undefined, restStartedAt: string | null, nowIso: string): number {
  return (restSeconds ?? 0) + restElapsedSeconds(restStartedAt, nowIso);
}

export function workoutRestTiming(draft: Pick<WorkoutDraft, 'rest' | 'restSeconds' | 'pausedAt'>, nowIso: string) {
  const { rest } = draft;
  const elapsedSeconds = restElapsedSeconds(rest?.startedAt ?? null, draft.pausedAt ?? nowIso);
  return {
    elapsedSeconds,
    remainingSeconds: rest ? Math.max(0, rest.targetSeconds + rest.addedSeconds - elapsedSeconds) : 0,
    cumulativeSeconds: (draft.restSeconds ?? 0) + elapsedSeconds,
  };
}

/** 结算当前段并清除它，可安全重复执行。 */
export function settleWorkoutRest(draft: WorkoutDraft, nowIso: string): WorkoutDraft {
  if (!draft.rest || draft.pausedAt) return draft;
  const { rest, ...settled } = draft;
  return {
    ...settled,
    restSeconds: totalRestSeconds(draft.restSeconds, rest.startedAt, nowIso),
    updatedAt: nowIso,
  };
}

export function workoutRestIdentity({ exerciseInstanceId, planExerciseId }: WorkoutDraftExercise) {
  return { exerciseInstanceId, ...(planExerciseId === undefined ? {} : { planExerciseId }) };
}

export function workoutRestOwner({ rest, exercises }: Pick<WorkoutDraft, 'rest' | 'exercises'>) {
  if (!rest) return undefined;
  if (rest.exerciseInstanceId !== undefined) return exercises.find(({ exerciseInstanceId }) => exerciseInstanceId === rest.exerciseInstanceId);
  if (rest.sourceSetId !== undefined) return exercises.find(({ sets }) => sets.some(({ id }) => id === rest.sourceSetId));
  return rest.planExerciseId === undefined ? undefined : exercises.find(({ planExerciseId }) => planExerciseId === rest.planExerciseId);
}

/** 同一草稿只保留当前段，手动和自动启动共用秒值校验及结算口径。 */
export function startWorkoutRest(
  draft: WorkoutDraft, nowIso: string, targetSeconds: number,
  source: Pick<NonNullable<WorkoutDraft['rest']>, 'planExerciseId' | 'exerciseInstanceId' | 'sourceSetId'>,
): WorkoutDraft {
  if (draft.pausedAt || !Number.isFinite(Date.parse(nowIso)) || !Number.isSafeInteger(targetSeconds) || targetSeconds < 1) return draft;
  return {
    ...settleWorkoutRest(draft, nowIso),
    updatedAt: nowIso,
    rest: {
      id: `rest-${draft.id}-${nowIso}-${Math.random().toString(36).slice(2, 8)}`,
      startedAt: nowIso,
      targetSeconds,
      addedSeconds: 0,
      ...source,
    },
  };
}

/** 将累计秒数格式化为可读的 H 时 M 分 / M 分 S 秒，不改变原始数据。 */
export function formatDuration(totalSeconds: number): string {
  const total = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours} 时 ${minutes} 分`;
  if (minutes > 0) return `${minutes} 分 ${seconds} 秒`;
  return `${seconds} 秒`;
}

/** 倒计时保持分、秒两项，便于识别不足一分钟的剩余时间。 */
export function formatRestCountdown(remainingSeconds: number): string {
  const total = Math.max(0, Math.floor(remainingSeconds));
  const minutes = Math.floor(total / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return `${minutes} 分 ${seconds} 秒`;
}

/** 完成打卡至少需要一个勾选完成的动作。 */
export function hasAtLeastOneCompleted(exercises: WorkoutExerciseResult[]): boolean {
  return completedCount(exercises) >= 1;
}

function workoutLogData(draft: WorkoutDraft, nowIso: string, localDate: string, exercises: WorkoutExerciseResult[]) {
  return {
    id: `log-${draft.id}`,
    sourceDraftId: draft.id,
    localDate, startedAt: draft.startedAt, completedAt: nowIso, exercises,
    ...(draft.pausedMs ? { pausedMs: draft.pausedMs } : {}),
    ...(typeof draft.restSeconds === 'number' && draft.restSeconds > 0 ? { restSeconds: draft.restSeconds } : {}),
  };
}

export function createWorkoutLog(
  draft: PlanWorkoutDraft, plan: TrainingPlan, session: PlanSession, nowIso: string, localDate: string, completedCycle: boolean,
  exercises = projectWorkoutDraftForCompletion(draft).exercises,
): PlanWorkoutLog {
  const { targetSnapshot } = draft;
  const refinedTarget = targetSnapshot?.supersets && !samePlanSupersets(targetSnapshot.supersets, draft.supersets)
    ? { ...targetSnapshot, supersetsChanged: true as const }
    : targetSnapshot;
  return {
    ...workoutLogData(draft, nowIso, localDate, exercises),
    source: 'plan',
    planId: plan.id,
    planNameSnapshot: draft.planSnapshot?.planName ?? plan.name,
    planSessionId: session.id,
    sessionNameSnapshot: draft.planSnapshot?.sessionName ?? session.name,
    sessionOrderSnapshot: draft.planSnapshot?.sessionOrder ?? session.order,
    ...(refinedTarget ? { targetSnapshot: refinedTarget } : {}),
    cycleNumber: draft.cycleNumber,
    completedCycle,
  };
}

export function createFreeWorkoutLog(
  draft: FreeWorkoutDraft, nowIso: string, localDate: string,
  exercises = projectWorkoutDraftForCompletion(draft).exercises,
): FreeWorkoutLog {
  return { ...workoutLogData(draft, nowIso, localDate, exercises), source: 'free' };
}

export const WORKOUT_SET_TYPE_LABELS: Record<WorkoutSetType, string> = {
  warmup: '热身',
  working: '正式',
  drop: '递减',
  timed: '计时',
};

/** 深拷贝一份计划（复制训练单元与动作），重置进度与生命周期字段，保持同一动作不重复复制。 */
export function clonePlan(plan: TrainingPlan, nowIso: string, id = `plan-${nowIso}-${Math.random().toString(36).slice(2, 8)}`): TrainingPlan {
  const sessions: PlanSession[] = plan.sessions.map((session, sessionIndex) => {
    const clone: PlanSession = {
      id: `${id}-unit-${sessionIndex}`,
      name: session.name,
      order: sessionIndex,
      exercises: session.exercises.map((exercise, index) => ({
        id: `${id}-unit-${sessionIndex}-row-${index}`,
        exerciseId: exercise.exerciseId,
        order: index,
        prescription: { ...exercise.prescription },
      })),
    };
    if (session.isDeload) clone.isDeload = true;
    if (session.supersets?.length) {
      const rowIds = new Map(session.exercises.map((exercise, index) => [exercise.id, clone.exercises[index]!.id]));
      const groups = prunePlanSupersets(session.supersets, [...rowIds.keys()]);
      if (groups.length) clone.supersets = groups.map((group) => ({
        restSeconds: group.restSeconds, exerciseIds: group.exerciseIds.map((member) => rowIds.get(member)!),
      }));
    }
    return clone;
  });
  return {
    id,
    name: `${plan.name}（副本）`,
    splitCount: plan.splitCount,
    sessions,
    currentSessionIndex: 0,
    cycleNumber: 1,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/** 手动调整下一练：必须落在合法下标（0 到 sessions.length-1），返回调整后的计划。 */
export function adjustCurrentSession(plan: TrainingPlan, nextIndex: number): TrainingPlan {
  if (!Number.isInteger(nextIndex) || nextIndex < 0 || nextIndex >= plan.sessions.length) {
    return plan;
  }
  return { ...plan, currentSessionIndex: nextIndex };
}

/** 生成带原因的跳过记录；跳过不推进周期、不生成训练日志。 */
export function createSkipRecord(
  plan: TrainingPlan,
  session: PlanSession,
  reason: string,
  nowIso: string,
  localDate: string,
): WorkoutSkip {
  return {
    id: `skip-${nowIso}-${Math.random().toString(36).slice(2, 8)}`,
    planId: plan.id,
    planNameSnapshot: plan.name,
    planSessionId: session.id,
    sessionNameSnapshot: session.name,
    sessionOrderSnapshot: session.order,
    cycleNumber: plan.cycleNumber,
    localDate,
    reason: reason.trim() || '未填写原因',
    createdAt: nowIso,
  };
}

/** 当前训练单元标记为减量/主动恢复后，保持进度不变，仅提示训练强度降低。 */
export function toggleSessionDeload(session: PlanSession): PlanSession {
  return { ...session, isDeload: !session.isDeload };
}

export const SKIP_REASON_OPTIONS = [
  '身体疲劳',
  '时间不足',
  '肌肉酸痛',
  '临时受伤',
  '其他',
] as const;

export type SkipReason = (typeof SKIP_REASON_OPTIONS)[number];
