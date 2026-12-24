import { calendarOpeningDate } from '@/services/calendar-service';
import type { ExerciseCatalog } from '@/services/custom-exercise-service';
import { hasComparableWorkoutWeight, isComparableWorkoutSet } from '@/services/personal-record-service';
import {
  applyWorkoutDraftSetCommand, readRecordedExercise, workoutLogWasBefore, workoutSetId, workoutSetSequence,
} from '@/services/training-cycle-service';
import { currentWorkoutFocus } from '@/services/workout-focus-service';
import { isWorkoutTargetSet, sameWorkoutTargetPrescription, workoutTargetPrescriptionEvidence } from '@/services/workout-goal-service';
import type { WorkoutLogHistory } from '@/services/workout-log-revision-service';
import { compareWorkoutTargetSuperset, sessionWorkoutTargetBasis, type WorkoutTargetOrigin, type WorkoutTargetSetScope } from '@/services/workout-target-service';
import type {
  PlanWorkoutDraft, PlanWorkoutLog, TrainingPlan, WorkoutDraft, WorkoutDraftExercise, WorkoutExerciseResult,
  WorkoutTargetPrescriptionEvidence, WorkoutTargetRow,
} from '@/types/training';

export interface WorkoutTrialContext {
  history: WorkoutLogHistory;
  plans: readonly TrainingPlan[];
  catalog: ExerciseCatalog;
  activeWorkout: WorkoutDraft | null;
  activePlanId: string | null;
  now: string;
}

export interface WorkoutTrialValues {
  weightKg: number;
  reps: number;
}

export interface WorkoutTrialSource extends WorkoutTargetOrigin, WorkoutTrialValues {
  logId: string;
  headId: string | null;
  localDate: string;
  sourceDraftId: string;
  exerciseInstanceId: string;
  setId: string;
  /** 从初建组 ID 读取，零起。热身和重排不改变原序。 */
  sequence: number;
  originalSets: number;
  customCreatedAt?: string;
}

export interface WorkoutTrialAdoption extends WorkoutTargetSetScope {
  previous: Partial<WorkoutTrialValues>;
}

export interface WorkoutTrial {
  source: WorkoutTrialSource;
  target: WorkoutTrialValues;
  adoption?: WorkoutTrialAdoption;
  skippedDraftId?: string;
}

export interface WorkoutTrialChoice {
  exerciseNumber: number;
  setNumber: number;
  exerciseName: string;
  source?: WorkoutTrialSource;
  reason?: string;
  prescriptionUnknown?: true;
}

export interface WorkoutTrialPosition {
  logId: string;
  exerciseNumber: number;
  setNumber: number;
  setId: string;
}

export interface WorkoutTrialResult extends WorkoutTrialPosition, WorkoutTrialValues {
  localDate: string;
  headId: string | null;
}

export interface WorkoutTrialAssessment {
  status: 'waiting' | 'ready' | 'adopted' | 'skipped' | 'unused' | 'result' | 'review';
  message: string;
  canUndo: boolean;
  scope?: WorkoutTargetSetScope;
  sourcePosition?: WorkoutTrialPosition;
  result?: WorkoutTrialResult;
  /** 旧资料可以本人手动设约定，带入前需核对未保存的开练处方。 */
  prescriptionUnknown?: true;
}

export type WorkoutTrialChange =
  | { status: 'changed'; trial: WorkoutTrial; draft?: WorkoutDraft }
  | { status: 'blocked'; message: string };

function fields(value: unknown, allowed: readonly string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).every((key) => allowed.includes(key));
}

function id(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim();
}

function positiveCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function validValues(value: Record<string, unknown>): value is Record<string, unknown> & WorkoutTrialValues {
  return typeof value.weightKg === 'number' && Number.isFinite(value.weightKg) && value.weightKg > 0 && positiveCount(value.reps);
}

const sourceKeys = [
  'planId', 'planSessionId', 'planExerciseId', 'exerciseId', 'logId', 'headId', 'localDate', 'sourceDraftId', 'exerciseInstanceId',
  'setId', 'sequence', 'originalSets', 'customCreatedAt', 'weightKg', 'reps',
] as const;

function isTrialSource(value: unknown): value is WorkoutTrialSource {
  if (!fields(value, sourceKeys) || !validValues(value)) return false;
  const { planId, planSessionId, planExerciseId, exerciseId, logId, headId, localDate, sourceDraftId, exerciseInstanceId,
    setId, sequence, originalSets, customCreatedAt } = value;
  return id(planId) && id(planSessionId) && id(planExerciseId) && id(exerciseId) && id(logId) && (headId === null || id(headId))
    && id(localDate) && !!calendarOpeningDate(localDate, '') && id(sourceDraftId) && id(exerciseInstanceId)
    && positiveCount(originalSets) && originalSets <= 20 && typeof sequence === 'number' && Number.isSafeInteger(sequence)
    && sequence >= 0 && sequence < originalSets && setId === workoutSetId({ draftId: sourceDraftId, exerciseInstanceId }, sequence)
    && (exerciseId.startsWith('custom-') ? id(customCreatedAt) && Number.isFinite(Date.parse(customCreatedAt)) : customCreatedAt === undefined);
}

function isAdoption(value: unknown, source: WorkoutTrialSource): value is WorkoutTrialAdoption {
  if (!fields(value, ['draftId', 'exerciseInstanceId', 'setId', 'previous'])) return false;
  const { draftId, exerciseInstanceId, setId, previous } = value;
  return id(draftId) && draftId !== source.sourceDraftId && id(exerciseInstanceId)
    && setId === workoutSetId({ draftId, exerciseInstanceId }, source.sequence)
    && fields(previous, ['weightKg', 'reps']) && (previous.reps === undefined || positiveCount(previous.reps))
    && (previous.weightKg === undefined || (typeof previous.weightKg === 'number' && Number.isFinite(previous.weightKg) && previous.weightKg >= 0));
}

/** 版本和读取异常由本机存储处理。遇到未知字段或互相矛盾的身份，不降级成可带入的约定。 */
export function readWorkoutTrial(value: unknown): WorkoutTrial | undefined {
  if (!fields(value, ['source', 'target', 'adoption', 'skippedDraftId'])) return;
  const { source, target, adoption, skippedDraftId } = value;
  if (!isTrialSource(source) || !fields(target, ['weightKg', 'reps']) || !validValues(target)) return;
  if (adoption !== undefined && !isAdoption(adoption, source)) return;
  if (skippedDraftId !== undefined && (!id(skippedDraftId) || adoption || skippedDraftId === source.sourceDraftId)) return;
  return { source, target: { weightKg: target.weightKg, reps: target.reps },
    ...(adoption ? { adoption } : {}), ...(skippedDraftId ? { skippedDraftId } : {}) };
}

function reviewIssue(context: WorkoutTrialContext, logId: string) {
  const view = context.history.byLog.get(logId);
  if (!view) return '未找到这场训练，请核对本机记录。';
  if (view.duplicateLogId) return '训练记录标识重复，无法唯一定位。';
  if (view.branches.length > 1) return '这场训练有未解决的更正冲突，请先核对分支。';
  if (view.diagnostics.length) return '这场训练的更正记录不完整，请先核对。';
}

function prescriptionChange(before: WorkoutTargetPrescriptionEvidence, after: WorkoutTargetPrescriptionEvidence) {
  if (sameWorkoutTargetPrescription(before, after)) return;
  const changes: string[] = [];
  const reps = ({ repMin, repMax }: WorkoutTargetPrescriptionEvidence) => repMin === null ? '未设' : `${repMin}–${repMax} 次`;
  if (before.repMin !== after.repMin || before.repMax !== after.repMax) changes.push(`次数 ${reps(before)}→${reps(after)}`);
  if (before.durationSeconds !== after.durationSeconds) changes.push(`时长 ${before.durationSeconds ?? '未设'}→${after.durationSeconds ?? '未设'} 秒`);
  if (before.restSeconds !== after.restSeconds) changes.push(`组间休息 ${before.restSeconds}→${after.restSeconds} 秒`);
  return changes.join('，');
}

function checkTrialPrescription(
  target: WorkoutTargetRow, planned: WorkoutTargetPrescriptionEvidence, row: WorkoutExerciseResult | WorkoutDraftExercise,
) {
  const evidence = target.prescriptionEvidence;
  if (evidence) {
    const moved = prescriptionChange(evidence.original, planned);
    if (moved) return { reason: `原计划处方已变化。${moved}。请核对后重设。` };
    if (!evidence.target) return { reason: '开练记录缺少本组所选处方，请核对后重设。' };
    const adjusted = prescriptionChange(evidence.original, evidence.target);
    if (adjusted) return { reason: `开练所选处方已调整。${adjusted}。请核对后重设。` };
  }
  // 旧草稿可能只有部分实际目标。逐字段核对已知值，保留缺项为未知。
  if ('restTargetSeconds' in row || 'prescriptionTargets' in row) {
    const targets = 'prescriptionTargets' in row ? row.prescriptionTargets : undefined;
    const rest = 'restTargetSeconds' in row ? row.restTargetSeconds : undefined;
    const changed = prescriptionChange(planned, {
      repMin: targets?.repMin ?? planned.repMin, repMax: targets?.repMax ?? planned.repMax,
      durationSeconds: targets ? targets.durationSeconds ?? null : planned.durationSeconds,
      restSeconds: rest ?? planned.restSeconds,
    });
    if (changed) return { reason: `本组目标已变化。${changed}。请核对后重设。` };
  }
  return { prescriptionUnknown: !evidence };
}

type TrialCheck = 'planning' | 'settled';

/** 按原行核对计划与开练目标。手动约定只需要选中的正式组成立，不要求所有组都达标。 */
function originalRow(
  context: WorkoutTrialContext, workout: PlanWorkoutLog | PlanWorkoutDraft, row: WorkoutExerciseResult | WorkoutDraftExercise, check: TrialCheck,
) {
  const { planId, planSessionId, targetSnapshot } = workout;
  const { planExerciseId, exerciseId, exerciseInstanceId } = row;
  const matches = context.plans.filter((item) => item.id === planId);
  const plan = matches[0];
  const session = plan?.sessions.find((item) => item.id === planSessionId);
  if (!plan || matches.length !== 1 || plan.archivedAt || !session) return { reason: '原计划或训练单元不可用，请先核对。' };
  if (session.isDeload || targetSnapshot?.isDeload) return { reason: '减量单元不设置尝试。' };
  if (!targetSnapshot || !targetSnapshot.sessionIds.includes(planSessionId)) return { reason: '缺少开练时的原定目标。' };
  if (!planExerciseId || row.source || row.plannedSequenceLimit !== undefined) return { reason: '临时添加、替换或拆段的动作不设置尝试。' };
  if (!exerciseInstanceId || workout.exercises.filter((item) => item.planExerciseId === planExerciseId).length !== 1
    || workout.exercises.filter((item) => item.exerciseInstanceId === exerciseInstanceId).length !== 1) {
    return { reason: '无法唯一定位原动作行。' };
  }
  const original = session.exercises.find((item) => item.id === planExerciseId);
  const basis = original && sessionWorkoutTargetBasis(plan, session, original);
  const targets = targetSnapshot.rows.filter((item) => item.planExerciseId === planExerciseId);
  const target = targets[0];
  if (!target || targets.length !== 1 || !basis?.targetSnapshot || basis.exerciseId !== exerciseId
    || target.originalExerciseId !== exerciseId || target.exerciseId !== exerciseId
    || target.originalSets !== basis.prescription?.sets || target.targetSets !== row.plannedSetCount
    || target.targetSets < 1 || target.targetSets > target.originalSets) return { reason: '原动作或处方已改变，无法核对这一组。' };
  const prescription = check === 'planning' ? checkTrialPrescription(target, workoutTargetPrescriptionEvidence(basis.prescription), row) : undefined;
  if (prescription?.reason) return { reason: prescription.reason, prescriptionChanged: true };
  const superset = check === 'planning' ? compareWorkoutTargetSuperset(targetSnapshot, basis.targetSnapshot, planExerciseId) : undefined;
  if (superset?.status === 'different') return { reason: superset.reason, prescriptionChanged: true };
  if (check === 'planning' && targetSnapshot.supersetsChanged && targetSnapshot.supersets?.some(({ exerciseIds }) => exerciseIds.includes(planExerciseId))) {
    return { reason: '这场训练曾调整超级组，无法确认本行的组内顺序和轮休。请从可核对的原组重设。', prescriptionChanged: true };
  }
  if (check === 'planning' && !('completedAt' in workout) && (targetSnapshot.supersets || workout.supersets)) {
    const actual = compareWorkoutTargetSuperset(basis.targetSnapshot, { ...targetSnapshot, supersets: workout.supersets ?? [] }, planExerciseId);
    if (actual.status === 'different') return { reason: actual.reason, prescriptionChanged: true };
  }
  if (target.type !== 'working' || basis.prescription.durationSeconds !== undefined) return { reason: '计时组不设置负重尝试。' };
  if (!context.catalog.selectableById.has(exerciseId) || !hasComparableWorkoutWeight(exerciseId, context.catalog)) {
    return { reason: '动作不可用，或没有可对照的双侧负重。' };
  }
  return { target, exerciseInstanceId, planExerciseId, plan,
    prescriptionUnknown: prescription?.prescriptionUnknown === true || superset?.status === 'unknown' };
}

type TrialSources = { choices: WorkoutTrialChoice[]; reason?: string };

export function workoutTrialSources(context: WorkoutTrialContext, logId: string): TrialSources {
  return readTrialSources(context, logId, 'planning');
}

function readTrialSources(context: WorkoutTrialContext, logId: string, check: TrialCheck): TrialSources {
  const issue = reviewIssue(context, logId);
  if (issue) return { choices: [], reason: issue };
  const { effective: log, headId } = context.history.byLog.get(logId)!;
  if (log.source !== 'plan' || !log.sourceDraftId) return { choices: [], reason: '仅支持有开练依据的计划训练记录。' };
  if (!workoutLogWasBefore(log, context.now) || !calendarOpeningDate(log.localDate, '')) {
    return { choices: [], reason: '请先核对训练日期。' };
  }
  const sourceDraftId = log.sourceDraftId;
  if (context.history.logs.some((item) => item !== log && item.sourceDraftId === sourceDraftId)) {
    return { choices: [], reason: '同一草稿对应多场训练，无法唯一核对来源。' };
  }
  const choices: WorkoutTrialChoice[] = [];
  log.exercises.forEach((row, index) => {
    const checked = originalRow(context, log, row, check);
    const recorded = row.setModel === 'confirmed' && readRecordedExercise(row);
    const custom = context.catalog.customById.get(row.exerciseId);
    row.sets?.forEach((set, i) => {
      const choice: WorkoutTrialChoice = { exerciseNumber: index + 1, setNumber: i + 1, exerciseName: row.chineseNameSnapshot };
      choices.push(choice);
      if (!checked.target) choice.reason = checked.reason;
      else if (!recorded || !recorded.sets.includes(set) || set.confirmedFromLegacy) choice.reason = '未找到本人确认的正式组。';
      else if (set.type !== 'working' || set.split) choice.reason = '仅支持未分侧的普通正式组。';
      else if (!isComparableWorkoutSet(set)) choice.reason = '需要已记录正重量和次数的正式组。';
      else {
        const { target, exerciseInstanceId, planExerciseId } = checked;
        const scope = { draftId: sourceDraftId, exerciseInstanceId };
        const sequence = workoutSetSequence(scope, set.id);
        if (sequence === null || !isWorkoutTargetSet(scope, set, target, target.targetSets)
          || row.sets!.filter((item) => item.id === set.id).length !== 1) {
          choice.reason = '热身、额外或原组序不明的组不能设置尝试。';
          return;
        }
        choice.source = {
          planId: log.planId, planSessionId: log.planSessionId, planExerciseId, exerciseId: row.exerciseId,
          logId, headId, localDate: log.localDate, sourceDraftId, exerciseInstanceId, setId: set.id,
          sequence, originalSets: target.originalSets, weightKg: set.weightKg, reps: set.reps,
          ...(custom ? { customCreatedAt: custom.createdAt } : {}),
        };
        if (checked.prescriptionUnknown) choice.prescriptionUnknown = true;
      }
    });
  });
  return choices.some(({ source }) => source) ? { choices } : {
    choices, reason: choices[0]?.reason ?? '没有可核对的计划正式组明细。',
  };
}

function inspectSource(context: WorkoutTrialContext, source: WorkoutTrialSource, check: TrialCheck = 'planning') {
  const view = context.history.byLog.get(source.logId);
  if (!view || view.duplicateLogId) return { reason: '来源已丢失或标识重复，请核对后重设。' };
  const log = view.effective;
  const rows = log.exercises.filter((row) => row.exerciseInstanceId === source.exerciseInstanceId);
  const row = rows[0];
  const matches = row?.sets?.filter((set) => set.id === source.setId);
  if (log.source !== 'plan' || log.sourceDraftId !== source.sourceDraftId || log.planId !== source.planId
    || log.planSessionId !== source.planSessionId || rows.length !== 1 || !row || row.planExerciseId !== source.planExerciseId
    || row.exerciseId !== source.exerciseId || matches?.length !== 1) {
    return { reason: '原组已无法定位，请核对后重设。' };
  }
  const position: WorkoutTrialPosition = {
    logId: log.id, exerciseNumber: log.exercises.indexOf(row) + 1, setNumber: row.sets!.indexOf(matches[0]!) + 1, setId: source.setId,
  };
  const { choices, reason } = readTrialSources(context, source.logId, check);
  const choice = choices.find((item) => item.exerciseNumber === position.exerciseNumber && item.setNumber === position.setNumber);
  const current = choice?.source;
  if (!current || !sourceKeys.every((key) => current[key] === source[key])) {
    return { position, reason: choice?.reason ?? reason ?? '来源记录或动作已变化，请核对后重设。' };
  }
  return { position, current, prescriptionUnknown: choice?.prescriptionUnknown === true };
}

const blocked = (message: string): WorkoutTrialChange => ({ status: 'blocked', message });

export function createWorkoutTrial(context: WorkoutTrialContext, source: WorkoutTrialSource, target: WorkoutTrialValues): WorkoutTrialChange {
  const checked = inspectSource(context, source);
  if (!checked.current) return blocked(checked.reason);
  const trial = readWorkoutTrial({ source: checked.current, target });
  return trial ? { status: 'changed', trial } : blocked('请填写大于零的重量和正整数次数。');
}

function status(status: WorkoutTrialAssessment['status'], message: string): WorkoutTrialAssessment {
  return { status, message, canUndo: false };
}

/** 结果只从本次实际带入的三个身份反查。读取当下生效成绩，不把更正写回约定。 */
function settledTrial(context: WorkoutTrialContext, source: WorkoutTrialSource, adoption: WorkoutTrialAdoption): WorkoutTrialAssessment | undefined {
  const logs = context.history.logs.filter((item) => item.sourceDraftId === adoption.draftId);
  const log = logs[0];
  if (!log) return;
  if (logs.length !== 1) return status('review', '同一草稿有多场记录，请先核对。');
  const issue = reviewIssue(context, log.id);
  if (issue) return status('review', issue);
  if (log.source !== 'plan' || log.planId !== source.planId || log.planSessionId !== source.planSessionId) {
    return status('review', '本次记录的计划单元与约定不一致。');
  }
  const rows = log.exercises.filter((row) => row.exerciseInstanceId === adoption.exerciseInstanceId);
  const row = rows[0];
  const sets = row?.sets?.filter((set) => set.id === adoption.setId);
  const set = sets?.[0];
  if (rows.length > 1 || (sets && sets.length > 1)) return status('review', '本次记录的组标识重复，请先核对。');
  if (!row || !set || row.planExerciseId !== source.planExerciseId || row.exerciseId !== source.exerciseId
    || row.setModel !== 'confirmed' || !readRecordedExercise(row)?.sets.includes(set) || set.confirmedFromLegacy
    || set.type !== 'working' || set.split) return status('unused', '本次没有确认约定的原组，未计结果。');
  const checked = originalRow(context, log, row, 'settled');
  if (!checked.target || source.sequence >= checked.target.targetSets) return status('unused', '本次原组已变更，未计结果。');
  if (set.weightKg === undefined || set.reps === undefined) return status('review', '实做重量或次数未记全，请先打开本次记录核对。');
  const headId = context.history.byLog.get(log.id)!.headId;
  return {
    ...status('result', headId ? '实做按当前生效的更正显示。' : '已找到本次确认的原组。'),
    result: {
      logId: log.id, headId, localDate: log.localDate, exerciseNumber: log.exercises.indexOf(row) + 1,
      setNumber: row.sets!.indexOf(set) + 1, setId: set.id, weightKg: set.weightKg, reps: set.reps,
    },
  };
}

function liveTrial(context: WorkoutTrialContext, trial: WorkoutTrial, sourcePrescriptionUnknown: boolean): WorkoutTrialAssessment {
  const { source, adoption, skippedDraftId, target } = trial;
  const draft = context.activeWorkout;
  if (adoption && draft?.id !== adoption.draftId) return status('unused', '未找到已带入的训练或已保存结果。');
  if (draft?.source !== 'plan' || context.activePlanId !== source.planId || draft.planId !== source.planId
    || draft.planSessionId !== source.planSessionId) return status('waiting', '等到原计划的对应单元再尝试。');
  if (context.history.logs.some((log) => log.sourceDraftId === draft.id)) return status('review', '本次训练已有打卡记录，请先核对。');
  const log = context.history.byLog.get(source.logId)!.effective;
  if (!workoutLogWasBefore(log, draft.startedAt) || Date.parse(draft.startedAt) > Date.parse(context.now)) {
    return status('waiting', '请在来源记录之后的训练中尝试。');
  }
  const row = draft.exercises.find((item) => item.planExerciseId === source.planExerciseId);
  const unavailable = status(adoption ? 'unused' : 'waiting', '本次原组已省略、替换或结束，未计结果。');
  if (!row || row.finish || row.exerciseId !== source.exerciseId) return unavailable;
  const checked = originalRow(context, draft, row, 'planning');
  if (!checked.target) return checked.prescriptionChanged ? status('review', checked.reason) : unavailable;
  if (source.sequence >= checked.target.targetSets
    || checked.plan.sessions[checked.plan.currentSessionIndex]?.id !== draft.planSessionId
    || checked.plan.cycleNumber !== draft.cycleNumber) return unavailable;
  const identity = { draftId: draft.id, exerciseInstanceId: row.exerciseInstanceId };
  const scope = { ...identity, setId: workoutSetId(identity, source.sequence) };
  const matches = row.sets.filter((item) => item.id === scope.setId);
  const set = matches[0];
  if (!set || matches.length !== 1 || set.type !== 'working' || set.split) return unavailable;
  if (skippedDraftId === draft.id) return { ...status('skipped', '本次已略过，约定留到下次。'), scope };
  const focus = currentWorkoutFocus(draft.exercises, draft.supersets);
  const current = !draft.pausedAt && !set.confirmedAt && focus?.exerciseInstanceId === scope.exerciseInstanceId && focus.setId === scope.setId;
  if (adoption) {
    if (adoption.exerciseInstanceId !== scope.exerciseInstanceId || adoption.setId !== set.id) return unavailable;
    return {
      ...status('adopted', set.confirmedAt ? '已确认，打卡成功后查看实做。' : '已带入，确认并打卡后才有结果。'),
      scope, canUndo: current && set.weightKg === target.weightKg && set.reps === target.reps,
    };
  }
  if (set.confirmedAt) return status('waiting', '本组已确认，约定留到下次。');
  if (!current) return status('waiting', draft.pausedAt ? '继续训练后再尝试。' : '轮到约定的正式组时可带入。');
  const prescriptionUnknown = sourcePrescriptionUnknown || checked.prescriptionUnknown;
  const message = prescriptionUnknown ? '来源或本次的开练处方证据不全。请先核对次数、时长和休息安排，再决定是否带入本组。'
    : '仅带入本组，实做后请自行确认。';
  return { ...status('ready', message), scope, ...(prescriptionUnknown ? { prescriptionUnknown: true } : {}) };
}

export function assessWorkoutTrial(context: WorkoutTrialContext, trial: WorkoutTrial): WorkoutTrialAssessment {
  // 已打卡的采用记录只核对当时的身份和生效实做，后来更改处方不应抹掉结果。
  const settled = trial.adoption ? settledTrial(context, trial.source, trial.adoption) : undefined;
  const checked = inspectSource(context, trial.source, settled ? 'settled' : 'planning');
  const assessment = checked.current ? settled ?? liveTrial(context, trial, checked.prescriptionUnknown) : status('review', checked.reason);
  return checked.position ? { ...assessment, sourcePosition: checked.position } : assessment;
}

function editTrialGroup(
  context: WorkoutTrialContext, scope: WorkoutTargetSetScope, values: Partial<WorkoutTrialValues>, trial: WorkoutTrial,
): WorkoutTrialChange {
  const edited = applyWorkoutDraftSetCommand(context.activeWorkout!, {
    ...scope, kind: 'edit', patch: { weightKg: values.weightKg ?? null, reps: values.reps ?? null },
  }, context.now);
  if (edited.status === 'blocked') return blocked(edited.message);
  // 已预填相同数字时，仍以用户此刻的明确操作记录采用。
  return { status: 'changed', trial, draft: edited.draft };
}

export function applyWorkoutTrial(context: WorkoutTrialContext, trial: WorkoutTrial): WorkoutTrialChange {
  const check = assessWorkoutTrial(context, trial);
  const { scope } = check;
  if (check.status !== 'ready' || !scope) return blocked(check.message);
  const row = context.activeWorkout!.exercises.find((item) => item.exerciseInstanceId === scope.exerciseInstanceId)!;
  const { weightKg, reps } = row.sets.find((set) => set.id === scope.setId)!;
  const previous = { ...(weightKg === undefined ? {} : { weightKg }), ...(reps === undefined ? {} : { reps }) };
  return editTrialGroup(context, scope, trial.target, { source: trial.source, target: trial.target, adoption: { ...scope, previous } });
}

export function undoWorkoutTrial(context: WorkoutTrialContext, trial: WorkoutTrial): WorkoutTrialChange {
  const check = assessWorkoutTrial(context, trial);
  if (!check.canUndo || !check.scope || !trial.adoption) return blocked('本组或输入已变化，不能覆盖现有记录。');
  return editTrialGroup(context, check.scope, trial.adoption.previous, { source: trial.source, target: trial.target });
}

export function skipWorkoutTrial(context: WorkoutTrialContext, trial: WorkoutTrial): WorkoutTrialChange {
  const check = assessWorkoutTrial(context, trial);
  if (check.status !== 'ready' || !check.scope) return blocked(check.message);
  return { status: 'changed', trial: { source: trial.source, target: trial.target, skippedDraftId: check.scope.draftId } };
}
