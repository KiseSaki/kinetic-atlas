import { checkAchievements } from '@/services/achievement-service';
import { redactAIChatHistory } from '@/services/ai-chat-privacy';
import { aiConnection } from '@/services/ai-connection';
import { DEEPSEEK_ENDPOINT, redactAIEndpoint } from '@/services/ai-endpoint';
import { aiCredential } from '@/services/ai-credential';
import { isAIPlanChangeCurrent, reviewAIPlanChanges, type AIPlanChangeProposal } from '@/services/ai-plan-change-service';
import { redactAISecret } from '@/services/ai-secret';
import { applyBarbellLoadToDraft, type BarbellLoadChoice, type BarbellPlateInput } from '@/services/barbell-plate-service';
import { exportBackup, parseBackup, restoreCustomExerciseNotes, summarizeBackup, type BackupFile, type BackupSummary } from '@/services/backup-service';
import { BackupImportStaleError, planBackupIncrement, type BackupImportMode, type BackupImportPreview } from '@/services/backup-import-service';
import { describeBackupHealth, type BackupHealth } from '@/services/backup-health-service';
import { mergeBodyWeightDeletions, overwriteBodyWeightData, retainBodyWeightRecords, reviseBodyWeight } from '@/services/body-weight-sync-service';
import { toLocalDateKey } from '@/services/calendar-service';
import { mergeChatSessionDeletions, retainChatSessions } from '@/services/chat-deletion-service';
import { MAX_COMPARE_EXERCISES, normalizeCompareIds } from '@/services/compare-selection';
import { exerciseCatalog, normalizeCustomExerciseInput, validateCustomExerciseInput, type CustomExerciseSaveResult } from '@/services/custom-exercise-service';
import { dailyBackupStorage, type DailyBackupInfo } from '@/services/daily-backup-storage';
import { createManualWorkoutLog } from '@/services/manual-workout-service';
import {
  hasPlanEditChanges, planEditAffectsDraft, previewPlanEdit, validatePlanEditor, type PlanEditorInput, type PlanEditPreview, type PlanEditSaveResult,
} from '@/services/plan-editor-service';
import { preparePlanFileImport, type PlanFileImportResult, type PlanFilePreview, type PlanFileResolutions } from '@/services/plan-file-service';
import { RecoveryPointChangedError, recoveryPointStorage, type RecoveryPointInfo, type RecoveryPointReason } from '@/services/recovery-point-storage';
import { trainingLogsForDate } from '@/services/statistics-service';
import {
  appendPendingChatMessages, appendUnique, applyMergeSync, mergeTopLevelFields,
  type FetchLike, type ResolveSyncDraft, type SyncConfig, type SyncDraftOptions,
} from '@/services/sync-service';
import {
  readTrainingAdjustmentPreview, trainingAdjustmentConditions, trainingAdjustmentPlanInput, trainingAdjustmentVenue,
  trainingAdjustmentWorkout, type TrainingAdjustmentPreview,
} from '@/services/training-adjustment-service';
import {
  adjustCurrentSession, advanceCycleIndex, applyWorkoutDraftSetCommand, clonePlan, createSkipRecord, createWorkoutDraftExercises,
  createFreeWorkoutLog, createWorkoutLog, DEFAULT_REST_TARGET_SECONDS, finishReviewedWorkoutDraft, hasAtLeastOneCompleted, latestWorkoutExerciseReferences,
  pauseWorkoutDraft, projectWorkoutDraftForCompletion, resumeWorkoutDraft, settleWorkoutRest, setWholeWorkoutDraftExerciseCompletion,
  startWorkoutRest, validatePlanInput, validatePrescription, workoutClock, WorkoutDraftConflictError, workoutLogForDraft,
  workoutPrescriptionTargets, workoutRestIdentity, workoutRestOwner, workoutSetId, WORKOUT_CLOCK_REVERSED_MESSAGE, type WorkoutDraftEditResult, type WorkoutSetReuse,
} from '@/services/training-cycle-service';
import {
  addWorkoutPickerExercises, dissolveWorkoutSuperset, moveUnstartedFreeWorkoutExercise, moveWorkoutExerciseToEnd, removeUnstartedFreeWorkoutExercise, replaceWorkoutDraftExercise,
} from '@/services/workout-adjustment-service';
import { applyWorkoutSetReuseToDraft } from '@/services/workout-focus-service';
import {
  applyWorkoutBatchEntry, undoWorkoutBatchEntry, type WorkoutBatchEntryPreview, type WorkoutBatchEntryUndo,
} from '@/services/workout-batch-entry-service';
import {
  createWorkoutCombinationDraft, mergeWorkoutCombinationDeletions, previewWorkoutCombination, retainWorkoutCombinations, workoutCombinationNameKey,
} from '@/services/workout-combination-service';
import { createRepeatedWorkoutDraft, discardRepeatWorkout, repeatWorkoutIssue, type RepeatWorkoutPreview } from '@/services/workout-repeat-service';
import { workoutAdditionEligibility, workoutReplacementEligibility } from '@/services/workout-exercise-eligibility';
import { createWorkoutTargetSnapshot } from '@/services/workout-goal-service';
import {
  nextPlanUpdatedAt, prepareWorkoutPlanSync, uniqueWorkoutPlan, type WorkoutPlanSyncPreview, type WorkoutPlanSyncResult, type WorkoutPlanSyncSelection,
} from '@/services/workout-plan-sync-service';
import { findWorkoutPlan, workoutDraftForEntry, workoutSessionForPlan } from '@/services/workout-entry-service';
import {
  prepareWorkoutLogRevision, resolveWorkoutLogHistory, type WorkoutLogHistory, type WorkoutLogRevisionRequest, type WorkoutLogRevisionSaveResult,
} from '@/services/workout-log-revision-service';
import type { WorkoutSummaryReceipt } from '@/services/workout-summary-service';
import { applyWorkoutTargetToDraft, sameWorkoutOriginalTargets, type WorkoutTargetReference, type WorkoutTargetSetScope } from '@/services/workout-target-service';
import {
  applyWorkoutTrial, createWorkoutTrial, readWorkoutTrial, skipWorkoutTrial, undoWorkoutTrial,
  type WorkoutTrial, type WorkoutTrialContext, type WorkoutTrialSource, type WorkoutTrialValues,
} from '@/services/workout-trial-service';
import { applyWorkoutWarmupsToDraft, type WorkoutWarmupInput } from '@/services/workout-warmup-service';
import type { AchievementId } from '@/types/achievements';
import type { AIRequestScenario, AISettings, ChatRole, ChatSession } from '@/types/ai';
import { defaultAISettings } from '@/types/ai';
import type { BodyWeightData, BodyWeightRecord, WeightSource } from '@/types/body-weight';
import type { CustomExercise, CustomExerciseInput } from '@/types/exercise';
import type { UserProfile } from '@/types/profile';
import type {
  LocalDateKey, ManualWorkoutDraft, ManualWorkoutSaveResult, PlanCreationInput, PlanSession, PlanWorkoutDraft, TrainingPlan, WorkoutCombination, WorkoutCombinationDeletion, WorkoutCombinationResult, WorkoutCompletionResult, WorkoutDraft, WorkoutDraftExercise, WorkoutExerciseSetCommand,
  WorkoutExerciseSetScope, WorkoutLog, WorkoutLogRevisionEntry, WorkoutSetDraft, WorkoutSetEdit, WorkoutSetType, WorkoutStartOptions, WorkoutStartResult,
} from '@/types/training';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create, type StateCreator } from 'zustand';
import { persist } from 'zustand/middleware';
import {
    cleanCredentialCopies,
    createUserStateStorage,
    defaultProfile,
    migratePersistedState,
    partializeUserState,
    safeAIModelId,
    sanitizedAIFields,
    type LocalBackupWrite,
    type LocalWorkoutInputWrite,
    type PersistedUserState,
    USER_STATE_CHANGED_IN_ANOTHER_TAB,
    USER_STATE_STORAGE_KEY,
    USER_STATE_VERSION,
} from './user-persistence';
import { isTrainingVenueCurrent } from './training-venue-store';
import { createWebUserStateRecovery } from './web-user-state-recovery';
import { selectWorkoutTargetRule, useWorkoutTargetRules } from './workout-target-rules';

export interface BackupRollbackPreview {
  createdAt: string;
  reason: RecoveryPointReason | 'daily';
  backup: BackupFile;
  hasLocalDraft: boolean;
  chatRemovals: number;
  bodyWeightRemovals: number;
  combinationRemovals: number;
  issue: string | null;
}

function workoutEditBlock(draft: WorkoutDraft, nowIso?: string): string | undefined {
  const state = useUserStore.getState();
  if (state.persistenceError) return state.persistenceError;
  if (workoutInputWrite) return '正在保存训练输入，请稍候。';
  if (applyingBackup) return '正在应用备份，请稍候。';
  if (workoutEntryWrite) return '正在保存训练动作，请稍候。';
  if (pauseWrite) return '正在保存训练计时状态，请稍候。';
  if (state.pendingWorkoutPauseSaveId === draft.id) return '训练计时状态尚未保存，请先重试保存。';
  if (draft.pausedAt) return '训练已暂停，继续训练后可确认下一组或打卡。';
  if (workoutClock(draft, nowIso ?? new Date().toISOString()).clockReversed) {
    return WORKOUT_CLOCK_REVERSED_MESSAGE;
  }
  return undefined;
}

function changeActiveWorkout(change: (draft: WorkoutDraft) => WorkoutDraftEditResult): WorkoutDraftEditResult {
  const state = useUserStore.getState();
  const draft = state.activeWorkout;
  if (!draft) return { status: 'blocked', message: '这份训练草稿已不存在。' };
  const blocked = workoutEditBlock(draft);
  if (blocked) return { status: 'blocked', message: blocked };
  const result = change(draft);
  // 恢复省略行和直接确认该行都会重新启用动作，须遵守本次器械与设施条件。
  if (result.status === 'changed' && draft.conditions) {
    for (const item of draft.exercises) {
      if (item.finish !== 'skipped') continue;
      const active = result.draft.exercises.find((row) => row.exerciseInstanceId === item.exerciseInstanceId);
      if (!active || active.finish === 'skipped') continue;
      const eligibility = workoutAdditionEligibility({
        candidateExerciseId: active.exerciseId, profile: state.profile, conditions: draft.conditions,
      }, exerciseCatalog(state.customExercises));
      if (!eligibility.eligible) return { status: 'blocked', message: eligibility.reason };
    }
  }
  if (result.status === 'changed') useUserStore.setState({ activeWorkout: result.draft });
  return result;
}

/** 旧界面传入显示中草稿和动作的身份，延迟触发的事件不能命中另一份草稿。 */
function changeWorkoutExerciseFromControl(
  planExerciseId: string | undefined, expected: WorkoutExerciseSetScope | undefined,
  change: (draft: WorkoutDraft, scope: WorkoutExerciseSetScope, exercise: WorkoutDraftExercise, now: string) => WorkoutDraftEditResult,
): WorkoutDraftEditResult {
  return changeActiveWorkout((draft) => {
    if (!expected && planExerciseId === undefined) return { status: 'blocked', message: '这份训练草稿已变化。' };
    const exercise = draft.exercises.find((item) => item.planExerciseId === planExerciseId
      && (!expected || expected.exerciseInstanceId === item.exerciseInstanceId));
    if (!exercise || (expected && expected.draftId !== draft.id)) return { status: 'blocked', message: '这份训练草稿已变化。' };
    return change(draft, { draftId: draft.id, exerciseInstanceId: exercise.exerciseInstanceId }, exercise, new Date().toISOString());
  });
}

function workoutPlanPrescription(plans: TrainingPlan[], draft: WorkoutDraft, planExerciseId: string | undefined) {
  if (draft.source !== 'plan' || planExerciseId === undefined) return undefined;
  return plans.find(({ id }) => id === draft.planId)?.sessions.find(({ id }) => id === draft.planSessionId)
    ?.exercises.find(({ id }) => id === planExerciseId)?.prescription;
}

type EditablePlanFields = Partial<Pick<TrainingPlan, 'name' | 'sessions' | 'currentSessionIndex' | 'cycleNumber' | 'reminderEnabled'>>;
type PendingWorkoutSave = { draft: WorkoutDraft; logId: string; receipt?: WorkoutSummaryReceipt };
type WorkoutPauseResult = { status: 'saved' | 'unchanged'; message?: string } | { status: 'blocked' | 'pending-save'; message: string };
type PauseCommand = 'pause' | 'resume' | 'retry';
type WorkoutPauseWrite = { expected: WorkoutDraft; command: PauseCommand; promise?: Promise<WorkoutPauseResult> };
type PendingPlanFileImport = { preview: PlanFilePreview; plan: TrainingPlan; customExercises: CustomExercise[]; promise?: Promise<PlanFileImportResult> };
type WorkoutEntrySelection = { profile: UserProfile; customExercises: readonly CustomExercise[] };
type PendingWorkoutEntry = {
  previous: WorkoutDraft | null;
  draft: WorkoutDraft;
  preview?: TrainingAdjustmentPreview;
  completeOnboarding?: boolean;
  staged: boolean;
  promise?: Promise<WorkoutStartResult>;
};

function resolveDraftConflict(draft: WorkoutDraft | null, affected: boolean, discardDraftId?: string): { activeWorkout?: null } {
  if (applyingBackup) throw new Error('正在应用备份，请稍候。');
  if (workoutInputWrite && affected) throw new Error('正在保存训练输入，请稍候。');
  if (draft?.source !== 'plan' || !affected) return {};
  if (draft.id !== discardDraftId) throw new WorkoutDraftConflictError(draft.id);
  return { activeWorkout: null };
}

let workoutWrite: Promise<WorkoutCompletionResult> | null = null;
let pauseWrite: WorkoutPauseWrite | null = null;
let savingPlanDraftId: string | null = null;
let planEditorWrite: { id: string; promise?: Promise<PlanEditSaveResult> } | null = null;
let savingWorkoutCombination = false;
let applyingBackup: LocalBackupWrite | null = null;
type ChatDeletionResult = { status: 'deleted'; count: number } | { status: 'blocked'; message: string };
let chatDeletionWrite: Promise<ChatDeletionResult> | null = null;
let discardingWorkout = false;
let revisionWrite: Promise<WorkoutLogRevisionSaveResult> | null = null;
let manualWorkoutWrite: { entryId: string; promise: Promise<ManualWorkoutSaveResult> } | null = null;
let customExerciseWrite: { previous: CustomExercise[]; promise?: Promise<CustomExerciseSaveResult> } | null = null;
let planFileImportWrite: PendingPlanFileImport | null = null;
const importedPlanFiles = new WeakMap<PlanFilePreview, PlanFileImportResult>();
let workoutEntryWrite: PendingWorkoutEntry | null = null;
type WorkoutInputBlocked = { status: 'blocked'; message: string };
type WorkoutInputResult = { status: 'saved' } | WorkoutInputBlocked;
type WorkoutBatchEntryResult = { status: 'saved'; undo: WorkoutBatchEntryUndo } | WorkoutInputBlocked;
type WorkoutTrialCommand =
  | { kind: 'save'; expected: WorkoutTrial | null; source: WorkoutTrialSource; target: WorkoutTrialValues }
  | { kind: 'apply' | 'skip' | 'undo'; expected: WorkoutTrial; draft: WorkoutDraft }
  | { kind: 'clear'; expected: WorkoutTrial };
type PendingWorkoutInput = LocalWorkoutInputWrite & (
  | { kind: 'trial'; command: WorkoutTrialCommand; promise?: Promise<WorkoutInputResult> }
  | { kind: 'batch'; preview: WorkoutBatchEntryPreview; promise?: Promise<WorkoutBatchEntryResult> }
  | { kind: 'undo'; undo: WorkoutBatchEntryUndo; promise?: Promise<WorkoutInputResult> }
);
let workoutInputWrite: PendingWorkoutInput | null = null;
const appliedAdjustments = new WeakMap<TrainingAdjustmentPreview, string>();
const savedAdjustments = new WeakMap<TrainingAdjustmentPreview, Promise<PlanEditSaveResult>>();
const savedAIPlanChanges = new WeakMap<AIPlanChangeProposal, Promise<PlanEditSaveResult>>();

function customExerciseMutationError(expected?: CustomExercise): string | undefined {
  const state = useUserStore.getState();
  if (!useUserStore.persist.hasHydrated() || state.persistenceError || applyingBackup || customExerciseWrite || planFileImportWrite || workoutInputWrite) {
    return '训练数据正在读取或保存，请稍后重试。';
  }
  if (expected && !state.customExercises.includes(expected)) return '动作资料已变化，请重新打开。';
  return undefined;
}

/** 单项保存失败只回退本次资料，已开练的动作、计划和其他用户输入保持原状。 */
function writeCustomExercise(next: CustomExercise, expected?: CustomExercise): Promise<CustomExerciseSaveResult> {
  const previous = useUserStore.getState().customExercises;
  const transaction: NonNullable<typeof customExerciseWrite> = { previous };
  customExerciseWrite = transaction;
  const persistence = useUserStore.setState({
    customExercises: expected ? previous.map((item) => item === expected ? next : item) : [...previous, next],
  });
  const promise = Promise.resolve(persistence).then((): CustomExerciseSaveResult => ({ status: 'saved', exercise: next }), async (): Promise<CustomExerciseSaveResult> => {
    await Promise.resolve(useUserStore.setState((state) => ({
      customExercises: expected ? state.customExercises.map((item) => item === next ? expected : item) : state.customExercises.filter((item) => item !== next),
    }))).catch(() => undefined);
    return { status: 'blocked', message: '动作资料尚未保存，请重试。' };
  }).finally(() => { if (customExerciseWrite === transaction) customExerciseWrite = null; });
  transaction.promise = promise;
  return promise;
}

async function setCustomExerciseArchive(expected: CustomExercise, archive: boolean): Promise<CustomExerciseSaveResult> {
  const error = customExerciseMutationError(expected);
  if (error) return { status: 'blocked', message: error };
  if (Boolean(expected.archivedAt) === archive) return { status: 'unchanged', exercise: expected };
  const updatedAt = nextPlanUpdatedAt(expected.updatedAt, new Date().toISOString());
  const next = { ...expected, updatedAt };
  if (archive) next.archivedAt = updatedAt;
  else delete next.archivedAt;
  return writeCustomExercise(next, expected);
}

function pendingManualWorkoutWrite(): Promise<ManualWorkoutSaveResult> | undefined {
  return manualWorkoutWrite?.promise;
}

function pendingPlanEditorWrite(): Promise<PlanEditSaveResult> | undefined {
  return planEditorWrite?.promise;
}

function pendingCustomExerciseWrite(): Promise<CustomExerciseSaveResult> | undefined {
  return customExerciseWrite?.promise;
}

function pendingPlanFileImportWrite(): Promise<PlanFileImportResult> | undefined {
  return planFileImportWrite?.promise;
}

function pendingWorkoutEntryWrite(): Promise<WorkoutStartResult> | undefined {
  return workoutEntryWrite?.promise;
}

function assertPlanNotSaving(planId: string | null) {
  if (applyingBackup) throw new Error('正在应用备份，请稍候。');
  if (workoutInputWrite) throw new Error('正在保存训练输入，请稍候。');
  if (planEditorWrite?.id === planId) throw new Error('该计划正在保存，请稍后再试。');
}

function newPlanId(plans: readonly TrainingPlan[], now: string): string {
  const base = `plan-${now}-${Math.random().toString(36).slice(2, 8)}`;
  const ids = new Set(plans.map(({ id }) => id));
  if (planFileImportWrite) ids.add(planFileImportWrite.plan.id);
  let id = base;
  for (let suffix = 1; ids.has(id); suffix += 1) id = `${base}-${suffix}`;
  return id;
}

function newCustomExerciseId(ids: Set<string>, now: Date): string {
  const base = `custom-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 12) || '0'}`;
  let id = base;
  for (let suffix = 1; ids.has(id); suffix += 1) id = `${base}-${suffix}`;
  ids.add(id);
  return id;
}

/** 导入计划及其依赖动作使用一份持久快照，写入完成后才同时发布给界面。 */
function appendPlanFileImport(
  state: Pick<PersistedUserState, 'plans' | 'customExercises'>,
  batch: { plan: TrainingPlan; customExercises: CustomExercise[] },
) {
  return {
    plans: [...state.plans, batch.plan],
    customExercises: batch.customExercises.length ? [...state.customExercises, ...batch.customExercises] : state.customExercises,
  };
}

function newPlan(input: PlanCreationInput, plans: readonly TrainingPlan[], now: string): TrainingPlan {
  const id = newPlanId(plans, now);
  const sessions = input.sessions.map((session, index) => ({
    ...session, id: `${id}-unit-${index}`, name: session.name.trim() || `第 ${index + 1} 练`, order: index,
    exercises: session.exercises.map((exercise, order) => ({ ...exercise, order })),
  }));
  return { id, name: input.name.trim(), splitCount: input.splitCount, sessions, currentSessionIndex: 0, cycleNumber: 1, createdAt: now, updatedAt: now };
}

/** 本机场地只用于核验预览，已开始的草稿只读取当时的无名条件。 */
export function isTrainingAdjustmentCurrent(preview: TrainingAdjustmentPreview, state: UserState = useUserStore.getState()): boolean {
  const venue = trainingAdjustmentVenue(preview);
  return !state.pendingWorkoutSave && (preview.kind === 'template' || !state.activeWorkout)
    && (!venue || isTrainingVenueCurrent(venue))
    && readTrainingAdjustmentPreview(preview, state.profile, state.plans, state.activePlanId, state.customExercises);
}

/** 保存编辑器快照失败时只回退本次替换，保留并行的其他计划或后来开启的草稿。 */
function writePlanEditorChange(
  plan: TrainingPlan, base: TrainingPlan | undefined, discard: boolean, activateOnCreate = true, adjustment?: TrainingAdjustmentPreview,
): Promise<PlanEditSaveResult> {
  const before = useUserStore.getState();
  const transaction: { id: string; promise?: Promise<PlanEditSaveResult> } = { id: plan.id };
  planEditorWrite = transaction;
  const persistence = useUserStore.setState((state) => ({
    plans: base ? state.plans.map((item) => item === base ? plan : item) : [...state.plans, plan],
    ...(!base && activateOnCreate ? { activePlanId: plan.id } : {}),
    ...(discard ? { activeWorkout: null } : {}),
  }));
  const rollback = async (message: string): Promise<PlanEditSaveResult> => {
    await Promise.resolve(useUserStore.setState((state) => ({
      plans: base ? state.plans.map((item) => item === plan ? base : item) : state.plans.filter((item) => item !== plan),
      ...(!base && state.activePlanId === plan.id ? { activePlanId: before.activePlanId } : {}),
      ...(discard && state.activeWorkout === null ? { activeWorkout: before.activeWorkout } : {}),
    }))).catch(() => undefined);
    return { status: 'blocked', message };
  };
  const result = Promise.resolve(persistence).then((): PlanEditSaveResult | Promise<PlanEditSaveResult> => {
    const latest = useUserStore.getState();
    if (adjustment && !isTrainingAdjustmentCurrent(adjustment, latest)) {
      return rollback('保存期间场地或训练资料已变化，请重新预览。');
    }
    return { status: 'saved', plan };
  }, () => rollback('计划尚未保存，编辑内容和原训练已保留。请重试。'))
    .finally(() => { if (planEditorWrite === transaction) planEditorWrite = null; });
  transaction.promise = result;
  return result;
}

function createPlanWorkoutDraft(
  state: UserState, plan: TrainingPlan, session: PlanSession, now: string, targetSnapshot: PlanWorkoutDraft['targetSnapshot'],
): PlanWorkoutDraft {
  const catalog = exerciseCatalog(state.customExercises);
  const baseId = `wd-${now}-${Math.random().toString(36).slice(2, 8)}`;
  const usedIds = new Set(state.workoutLogs.map(({ sourceDraftId }) => sourceDraftId));
  usedIds.add(state.activeWorkout?.id);
  let id = baseId;
  for (let suffix = 1; usedIds.has(id); suffix += 1) id = `${baseId}-${suffix}`;
  const references = latestWorkoutExerciseReferences(selectEffectiveWorkoutLogs(state), session.exercises.map(({ exerciseId }) => exerciseId), {
    before: now, excludeDraftId: id,
  });
  const exercises = createWorkoutDraftExercises(id, session, (exerciseId) => {
    const exercise = catalog.byId.get(exerciseId);
    return { chineseName: exercise?.chineseName ?? '未知动作', englishName: exercise?.name ?? exerciseId };
  }, references);
  return {
    id, source: 'plan', planId: plan.id, planSessionId: session.id, cycleNumber: plan.cycleNumber,
    startedAt: now, updatedAt: now, exercises,
    ...(targetSnapshot ? { targetSnapshot } : {}),
    ...(session.supersets?.length ? { supersets: session.supersets.map((group) => ({ ...group, exerciseIds: [...group.exerciseIds] })) } : {}),
    nextExerciseSequence: 0,
    planSnapshot: { planName: plan.name, sessionName: session.name.trim() || `第 ${session.order + 1} 练`, sessionOrder: session.order },
  };
}

/** 用原计划行承接本次处方，替代快照与跳过状态只落在草稿。 */
function buildAdjustedWorkoutDraft(state: UserState, preview: TrainingAdjustmentPreview): PlanWorkoutDraft | undefined {
  const plan = preview.basePlan;
  const session = plan && workoutSessionForPlan(plan);
  const rows = trainingAdjustmentWorkout(preview);
  if (!plan || !session || !rows?.length) return undefined;
  const originals = new Map(session.exercises.map((row) => [row.id, row]));
  const catalog = exerciseCatalog(state.customExercises);
  const bySource = new Map(rows.map((row) => [row.sourceRowId, row]));
  if (bySource.size !== rows.length || new Set(rows.map(({ exerciseId }) => exerciseId)).size !== rows.length
    || rows.some((row) => !row.sourceRowId || !originals.has(row.sourceRowId)
      || !catalog.selectableById.has(row.exerciseId) || !validatePrescription(row.prescription).valid)) return undefined;
  if (session.supersets?.some(({ exerciseIds }) => exerciseIds.some((id) => bySource.has(id))
    && exerciseIds.some((id) => !bySource.has(id)))) return undefined;

  const now = new Date().toISOString();
  // 先按原行与最终确认的处方留存两份组数，临时单元只用于生成本次训练组。
  const targetSnapshot = createWorkoutTargetSnapshot(plan, session, rows);
  const temporarySession: PlanSession = {
    ...session,
    exercises: session.exercises.map((row) => {
      const prescription = bySource.get(row.id)?.prescription;
      return prescription ? { ...row, prescription: { ...row.prescription, ...prescription } } : row;
    }),
  };
  // 未安排的超级组成员仍留在草稿，恢复动作时沿用原轮序与轮休。
  let draft: PlanWorkoutDraft = {
    ...createPlanWorkoutDraft(state, plan, temporarySession, now, targetSnapshot),
    conditions: trainingAdjustmentConditions(preview),
  };
  const references = latestWorkoutExerciseReferences(selectEffectiveWorkoutLogs(state), rows.map(({ exerciseId }) => exerciseId), {
    before: draft.startedAt, excludeDraftId: draft.id,
  });
  for (const exercise of draft.exercises) {
    const row = bySource.get(exercise.planExerciseId);
    if (!row) {
      draft = { ...draft, exercises: draft.exercises.map((item) => item === exercise ? { ...item, finish: 'skipped' } : item) };
      continue;
    }
    if (row.exerciseId === exercise.exerciseId) continue;
    const candidate = catalog.selectableById.get(row.exerciseId);
    if (!candidate) return undefined;
    const replaced = replaceWorkoutDraftExercise(draft, exercise, candidate, {
      transferRemaining: false, targets: workoutPrescriptionTargets(row.prescription),
      restTargetSeconds: row.prescription.restSeconds ?? DEFAULT_REST_TARGET_SECONDS,
      previous: references.get(row.exerciseId),
    }, now);
    if (replaced.status !== 'changed' || replaced.draft.source !== 'plan') return undefined;
    draft = replaced.draft;
  }
  return draft;
}

type WorkoutHistoryInput = Pick<UserState, 'workoutLogs' | 'workoutLogRevisions' | 'pendingWorkoutSave' | 'pendingWorkoutLogRevisionId' | 'pendingManualWorkoutSaveId'>;

let cachedWorkoutHistory: {
  logs: readonly WorkoutLog[];
  revisions: readonly WorkoutLogRevisionEntry[];
  pendingLogId?: string | undefined;
  pendingRevisionId: string | null;
  value: WorkoutLogHistory;
} | undefined;

/** 历史组件和派生计算共用稳定的生效视图，尚未完成保存的更正不会流到其他入口。 */
export function selectWorkoutLogHistory(state: WorkoutHistoryInput): WorkoutLogHistory {
  const { workoutLogs: logs, workoutLogRevisions: revisions, pendingWorkoutLogRevisionId: pendingRevisionId } = state;
  const pendingLogId = state.pendingWorkoutSave?.logId ?? state.pendingManualWorkoutSaveId ?? undefined;
  const cached = cachedWorkoutHistory;
  if (cached && cached.logs === logs && cached.revisions === revisions && cached.pendingLogId === pendingLogId && cached.pendingRevisionId === pendingRevisionId) return cached.value;
  const visible = pendingRevisionId ? revisions.filter(({ id }) => id !== pendingRevisionId) : revisions;
  const value = resolveWorkoutLogHistory(logs, visible, pendingLogId);
  cachedWorkoutHistory = { logs, revisions, pendingLogId, pendingRevisionId, value };
  return value;
}

export function selectEffectiveWorkoutLogs(state: WorkoutHistoryInput): WorkoutLog[] {
  return selectWorkoutLogHistory(state).logs;
}

const backupHealthCache = new WeakMap<WorkoutLogHistory, BackupHealth>();

export function selectBackupHealth(state: WorkoutHistoryInput): BackupHealth {
  const history = selectWorkoutLogHistory(state);
  const cached = backupHealthCache.get(history);
  if (cached) return cached;
  const health = describeBackupHealth(history);
  backupHealthCache.set(history, health);
  return health;
}

type CombinationFields = Pick<PersistedUserState, 'workoutCombinations' | 'workoutCombinationDeletions'>;

async function writeWorkoutCombinations(
  before: CombinationFields, next: CombinationFields, combination?: WorkoutCombination,
): Promise<WorkoutCombinationResult> {
  if (applyingBackup) return { status: 'blocked', message: '正在应用备份，请稍候。' };
  if (savingWorkoutCombination) return { status: 'blocked', message: '训练组合正在保存，请稍后重试。' };
  savingWorkoutCombination = true;
  try {
    await useUserStore.setState(next);
    return { status: 'saved', ...(combination ? { combination } : {}) };
  } catch {
    const current = useUserStore.getState();
    // 只回退本次组合变更，保留写入期间的训练和已应用的更新。
    if (current.workoutCombinations === next.workoutCombinations && current.workoutCombinationDeletions === next.workoutCombinationDeletions) {
      await Promise.resolve(useUserStore.setState({
        workoutCombinations: before.workoutCombinations, workoutCombinationDeletions: before.workoutCombinationDeletions,
      })).catch(() => undefined);
    }
    return { status: 'blocked', message: '训练组合尚未保存，请重试。' };
  } finally {
    savingWorkoutCombination = false;
  }
}

function acknowledgeWorkoutSave(pending: PendingWorkoutSave, persistence: unknown, clearPending: () => void): Promise<WorkoutCompletionResult> {
  // Persist 包裹的 set 返回本次写盘任务。重试只写已有状态，不再结算。
  const result = Promise.resolve(persistence).then(() => {
    if (useUserStore.getState().pendingWorkoutSave === pending) {
      clearPending();
    }
    return { status: 'completed', logId: pending.logId } as const;
  }, () => ({ status: 'pending-save', logId: pending.logId, message: '打卡尚未成功保存到设备。训练输入已保留，请重试保存。' } as const))
    .finally(() => { if (workoutWrite === result) workoutWrite = null; });
  workoutWrite = result;
  return result;
}

/** 同一次点按共用写入。失败保留内存中的时钟，重试不读取当前时间。 */
function writeWorkoutPause(expected: WorkoutDraft, command: PauseCommand, onFailure: () => void): Promise<WorkoutPauseResult> {
  const blocked = (message: string) => Promise.resolve({ status: 'blocked', message } as const);
  if (pauseWrite?.expected === expected && pauseWrite.command === command && pauseWrite.promise) return pauseWrite.promise;
  const state = useUserStore.getState();
  const draft = state.activeWorkout;
  if (!useUserStore.persist.hasHydrated() || state.persistenceError || applyingBackup || discardingWorkout
    || workoutEntryWrite || workoutInputWrite || pauseWrite || savingPlanDraftId || state.pendingWorkoutSave) return blocked('训练数据正在恢复或保存，请稍候。');
  if (!draft || draft.id !== expected.id || draft !== expected || workoutLogForDraft(state.workoutLogs, draft.id)) {
    return blocked('这份训练草稿已变化，请核对后重试。');
  }
  let next = draft;
  if (command === 'retry') {
    if (state.pendingWorkoutPauseSaveId !== draft.id) return Promise.resolve({ status: 'unchanged' });
  } else {
    if (state.pendingWorkoutPauseSaveId === draft.id) return blocked('训练计时状态尚未保存，请先重试保存。');
    if (Boolean(draft.pausedAt) === (command === 'pause')) return Promise.resolve({ status: 'unchanged' });
    const now = new Date().toISOString();
    next = command === 'pause' ? pauseWorkoutDraft(draft, now) : resumeWorkoutDraft(draft, now);
    if (next === draft) return blocked(WORKOUT_CLOCK_REVERSED_MESSAGE);
  }
  const transaction: WorkoutPauseWrite = { expected, command };
  pauseWrite = transaction;
  const promise = Promise.resolve(useUserStore.setState({ activeWorkout: next })).then(() => ({ status: 'saved' } as const), () => {
    if (useUserStore.getState().activeWorkout === next) onFailure();
    return { status: 'pending-save', message: '训练计时状态尚未保存到设备。当前状态已保留，请重试保存。' } as const;
  }).finally(() => { if (pauseWrite === transaction) pauseWrite = null; });
  transaction.promise = promise;
  return promise;
}

export interface UserState extends PersistedUserState {
  createCustomExercise: (input: CustomExerciseInput) => Promise<CustomExerciseSaveResult>;
  updateCustomExercise: (expected: CustomExercise, input: CustomExerciseInput) => Promise<CustomExerciseSaveResult>;
  archiveCustomExercise: (expected: CustomExercise) => Promise<CustomExerciseSaveResult>;
  restoreCustomExercise: (expected: CustomExercise) => Promise<CustomExerciseSaveResult>;
  toggleFavorite: (id: string) => void;
  addRecentViewed: (id: string) => void;
  addRecentSearch: (query: string) => void;
  clearRecentSearches: () => void;
  toggleCompare: (id: string) => void;
  clearCompare: () => void;
  updateProfile: (patch: Partial<UserProfile>) => void;
  updateBodyDetails: (details: Pick<UserProfile, 'heightCm' | 'age' | 'gender'>) => void;
  addBodyWeight: (weightKg: number, source?: WeightSource) => void;
  updateBodyWeight: (expected: BodyWeightRecord, weightKg: number) => Promise<boolean>;
  deleteBodyWeight: (id: string, expected?: BodyWeightRecord) => Promise<boolean>;
  updateProfileHeight: (heightCm: number) => void;
  completeOnboarding: () => void;
  updateAISettings: (patch: Partial<Omit<AISettings, 'sceneConsent' | 'apiKey'>>) => void;
  credentialCleanupError: string | null;
  retryCredentialCleanup: () => Promise<void>;
  setAIConsent: (accepted: boolean) => void;
  setAIScenarioConsent: (scenario: AIRequestScenario, accepted: boolean) => void;
  createChatSession: () => string;
  addChatMessage: (sessionId: string, role: ChatRole, content: string) => void;
  pendingChatDeletionIds: readonly string[];
  deleteChatSession: (sessionId: string) => Promise<ChatDeletionResult>;
  clearAllChatSessions: (expectedIds?: readonly string[]) => Promise<ChatDeletionResult>;
  createPlan: (input: PlanCreationInput, options?: { activate?: boolean; discardDraftId?: string }) => TrainingPlan;
  saveNewPlan: (input: PlanEditorInput, expectedDraft?: WorkoutDraft) => Promise<PlanEditSaveResult>;
  savePlanEdit: (preview: PlanEditPreview, expectedDraft?: WorkoutDraft) => Promise<PlanEditSaveResult>;
  saveAdjustedPlan: (preview: TrainingAdjustmentPreview, name: string) => Promise<PlanEditSaveResult>;
  saveAIPlanChanges: (proposal: AIPlanChangeProposal, selectedIds: readonly string[], asCopy: boolean) => Promise<PlanEditSaveResult>;
  importPlanFile: (preview: PlanFilePreview, resolutions: PlanFileResolutions) => Promise<PlanFileImportResult>;
  pendingPlanFileImport: boolean;
  updatePlan: (planId: string, patch: EditablePlanFields, discardDraftId?: string) => void;
  deletePlan: (planId: string, discardDraftId?: string) => void;
  activatePlan: (planId: string | null, discardDraftId?: string) => void;
  duplicatePlan: (planId: string) => TrainingPlan | null;
  archivePlan: (planId: string, discardDraftId?: string) => void;
  restorePlan: (planId: string) => void;
  setNextSession: (planId: string, nextIndex: number, discardDraftId?: string) => void;
  toggleDeloadSession: (planId: string, sessionId: string, discardDraftId?: string) => void;
  skipWorkout: (planId: string, reason: string) => void;
  toggleReminder: (planId: string) => void;
  createBackup: () => string;
  importBackup: (json: string, confirmedDraft?: WorkoutDraft | null, syncMeta?: { now: string; remoteModified: string | null }) => Promise<BackupSummary>;
  previewBackupImport: (json: string) => BackupImportPreview;
  applyBackupImport: (preview: BackupImportPreview, mode: BackupImportMode) => Promise<BackupSummary>;
  previewBackupRollback: () => Promise<BackupRollbackPreview | null>;
  previewDailyBackupRollback: (point: DailyBackupInfo) => Promise<BackupRollbackPreview>;
  applyBackupRollback: (preview: BackupRollbackPreview) => Promise<BackupSummary>;
  checkDailyBackup: () => Promise<void>;
  monitorDailyBackupWrites: () => () => void;
  mergeRemoteBackup: (
    config: SyncConfig, fetchImpl?: FetchLike, resolveDraft?: ResolveSyncDraft,
    options?: Pick<SyncDraftOptions, 'isCurrent' | 'expectedRaw' | 'expectedVersion' | 'confirmMerge'>,
  ) => Promise<{ hasNewLocalChanges: boolean }>;
  startWorkout: (planId?: string, options?: WorkoutStartOptions) => WorkoutStartResult;
  startAdjustedWorkout: (preview: TrainingAdjustmentPreview) => Promise<WorkoutStartResult>;
  startFreeWorkout: (options?: WorkoutStartOptions) => WorkoutStartResult;
  startFreeWorkoutWithExercises: (ids: readonly string[], expected: WorkoutEntrySelection & { completeOnboarding?: boolean }) => Promise<WorkoutStartResult>;
  startRepeatedFreeWorkout: (preview: RepeatWorkoutPreview, rows: readonly number[]) => Promise<WorkoutStartResult>;
  addWorkoutEntryExercise: (draft: WorkoutDraft, id: string, expected: WorkoutEntrySelection) => Promise<WorkoutDraftEditResult>;
  saveWorkoutCombination: (logId: string, name: string, rows: readonly number[]) => Promise<WorkoutCombinationResult>;
  renameWorkoutCombination: (combination: WorkoutCombination, name: string) => Promise<WorkoutCombinationResult>;
  deleteWorkoutCombination: (combination: WorkoutCombination) => Promise<WorkoutCombinationResult>;
  startWorkoutCombination: (combination: WorkoutCombination, replacements: Readonly<Record<number, string>>, options?: WorkoutStartOptions) => WorkoutStartResult;
  applyWorkoutSetCommand: (command: WorkoutExerciseSetCommand) => WorkoutDraftEditResult;
  applyWorkoutSetReuse: (scope: WorkoutExerciseSetScope, proposal: WorkoutSetReuse) => WorkoutDraftEditResult;
  pendingWorkoutBatchEntry: boolean;
  applyWorkoutBatchEntry: (preview: WorkoutBatchEntryPreview) => Promise<WorkoutBatchEntryResult>;
  undoWorkoutBatchEntry: (undo: WorkoutBatchEntryUndo) => Promise<WorkoutInputResult>;
  applyBarbellLoad: (scope: WorkoutExerciseSetScope & { setId: string }, expectedSet: WorkoutSetDraft, input: BarbellPlateInput, choice: BarbellLoadChoice) => WorkoutDraftEditResult;
  applyWorkoutWarmups: (scope: WorkoutExerciseSetScope, expectedExercise: WorkoutDraftExercise, input: WorkoutWarmupInput) => WorkoutDraftEditResult;
  applyWorkoutTargetReference: (scope: WorkoutTargetSetScope, proposed: WorkoutTargetReference) => WorkoutDraftEditResult;
  workoutTrial: WorkoutTrial | null;
  workoutTrialReadError: string | null;
  pendingWorkoutTrial: boolean;
  saveWorkoutTrial: (expected: WorkoutTrial | null, source: WorkoutTrialSource, target: WorkoutTrialValues) => Promise<WorkoutInputResult>;
  applyWorkoutTrial: (expected: WorkoutTrial, draft: WorkoutDraft) => Promise<WorkoutInputResult>;
  skipWorkoutTrial: (expected: WorkoutTrial, draft: WorkoutDraft) => Promise<WorkoutInputResult>;
  undoWorkoutTrial: (expected: WorkoutTrial, draft: WorkoutDraft) => Promise<WorkoutInputResult>;
  clearWorkoutTrial: (expected: WorkoutTrial) => Promise<WorkoutInputResult>;
  updateWorkoutExercise: (planExerciseId: string | undefined, patch: { completed: boolean }, scope?: WorkoutExerciseSetScope) => WorkoutDraftEditResult;
  updateWorkoutSet: (planExerciseId: string | undefined, setId: string, patch: WorkoutSetEdit, scope?: WorkoutExerciseSetScope) => WorkoutDraftEditResult;
  addWorkoutSet: (planExerciseId: string | undefined, type: WorkoutSetType, scope?: WorkoutExerciseSetScope) => WorkoutDraftEditResult;
  removeWorkoutSet: (planExerciseId: string | undefined, setId: string, scope?: WorkoutExerciseSetScope, allowConfirmed?: boolean) => WorkoutDraftEditResult;
  updateWorkoutNote: (planExerciseId: string | undefined, note: string | undefined, scope?: WorkoutExerciseSetScope) => void;
  replaceWorkoutExercise: (options: {
    draftId: string; exercise: WorkoutDraftExercise; exerciseId: string; transferRemaining?: boolean; manual?: true;
  }) => WorkoutDraftEditResult;
  addWorkoutExercise: (draftId: string, expectedExerciseSequence: number, exerciseId: string) => WorkoutDraftEditResult;
  addWorkoutExercises: (draftId: string, expectedExerciseSequence: number, exerciseIds: readonly string[]) => WorkoutDraftEditResult;
  moveWorkoutExercise: (scope: WorkoutExerciseSetScope) => WorkoutDraftEditResult;
  dissolveWorkoutSuperset: (draftId: string, exerciseInstanceId: string) => WorkoutDraftEditResult;
  moveFreeWorkoutExercise: (scope: WorkoutExerciseSetScope, direction: 'up' | 'down') => WorkoutDraftEditResult;
  removeFreeWorkoutExercise: (scope: WorkoutExerciseSetScope) => WorkoutDraftEditResult;
  syncWorkoutPlan: (preview: WorkoutPlanSyncPreview, selections: readonly WorkoutPlanSyncSelection[]) => Promise<WorkoutPlanSyncResult>;
  setWorkoutPaused: (expectedDraft: WorkoutDraft, paused: boolean) => Promise<WorkoutPauseResult>;
  retryWorkoutPauseSave: (expectedDraft: WorkoutDraft) => Promise<WorkoutPauseResult>;
  pendingWorkoutPauseSaveId: string | null;
  startRestTimer: (options?: { scope?: WorkoutExerciseSetScope; planExerciseId?: string; targetSeconds?: number; nowIso?: string }) => void;
  stopRestTimer: (options?: { restId?: string; nowIso?: string }) => void;
  extendRestTimer: (seconds: number, restId?: string, nowIso?: string) => void;
  discardWorkout: (draftId?: string, confirmedDraft?: WorkoutDraft) => Promise<boolean>;
  completeWorkout: (options?: { draftId?: string; bodyWeightKg?: number; reviewedDraft?: WorkoutDraft }) => Promise<WorkoutCompletionResult>;
  saveWorkoutLogRevision: (request: WorkoutLogRevisionRequest, expectedBefore?: WorkoutLog) => Promise<WorkoutLogRevisionSaveResult>;
  pendingWorkoutLogRevisionId: string | null;
  saveManualWorkout: (draft: ManualWorkoutDraft, expectedExistingIds?: readonly string[]) => Promise<ManualWorkoutSaveResult>;
  pendingManualWorkoutSaveId: string | null;
  pendingWorkoutSave: PendingWorkoutSave | null;
  workoutSummaryReceipt: WorkoutSummaryReceipt | null;
  setSyncMeta: (lastSyncedAt: string | null, lastRemoteModified: string | null,
    combinationDeletions?: readonly WorkoutCombinationDeletion[], chatDeletions?: readonly string[],
    bodyWeights?: { before: BodyWeightData; uploaded: BodyWeightData }) => Promise<void>;
  clearSyncMeta: () => void;
  unlockAchievement: (achievementId: AchievementId) => void;
  /** 待展示的成就解锁提示队列；由页面订阅并消费，不随持久化保存。 */
  achievementToastQueue: string[];
  clearAchievementToast: () => void;
  persistenceError: string | null;
  browserStorageConflict: boolean;
  checkBrowserDataFreshness: () => void;
  dataWriteFailed: boolean;
  backupRestoreRevision: number;
  backupRecoveryWarning: string | null;
  dailyBackupStatus: 'idle' | 'saving' | 'saved' | 'present' | 'empty' | 'disabled' | 'cleared' | 'error';
  dailyBackupIssue: string | null;
  retryDataWrite: () => Promise<boolean>;
}

/** 只让持久化快照先移除目标，写成后再发布。失败时原会话及等待期间的其他编辑均仍在内存。 */
function deleteKnownChats(ids: readonly string[], publish: (patch: Partial<UserState>) => void): Promise<ChatDeletionResult> {
  const state = useUserStore.getState();
  if (!useUserStore.persist.hasHydrated() || state.persistenceError || applyingBackup || chatDeletionWrite || state.pendingChatDeletionIds.length) {
    return Promise.resolve({ status: 'blocked', message: '数据正在读取或保存，请稍后重试删除。' });
  }
  const wanted = new Set(ids);
  const targets = [...new Set(state.chatSessions.map(({ id }) => id).filter((id) => wanted.has(id)))];
  if (!targets.length) return Promise.resolve({ status: 'deleted', count: 0 });
  const task = Promise.resolve(useUserStore.setState({ pendingChatDeletionIds: targets })).then(() => {
    const latest = useUserStore.getState();
    const chatSessionDeletions = mergeChatSessionDeletions(latest.chatSessionDeletions, targets);
    publish({ pendingChatDeletionIds: [], chatSessionDeletions, chatSessions: retainChatSessions(latest.chatSessions, chatSessionDeletions) });
    return { status: 'deleted', count: targets.length } as const;
  }, async () => {
    // 已排队的训练写入可能也带上了临时删除，最后按最新原文纠正。
    await Promise.resolve(useUserStore.setState({ pendingChatDeletionIds: [] })).catch(() => undefined);
    return { status: 'blocked', message: '删除尚未保存，已保留原会话。请重试。' } as const;
  }).finally(() => { chatDeletionWrite = null; });
  chatDeletionWrite = task;
  return task;
}

function emptyFreeWorkout(now: string): WorkoutDraft {
  return {
    id: `wd-${now}-${Math.random().toString(36).slice(2, 8)}`, source: 'free',
    startedAt: now, updatedAt: now, exercises: [], nextExerciseSequence: 0,
  };
}

/** 调整开练和带动作入口共用一次暂存。写回成功且来源仍有效，才发布草稿和首用完成状态。 */
function writeWorkoutEntry(
  pending: PendingWorkoutEntry, publish: (patch: Partial<UserState>) => void, issue: (state: UserState) => string | undefined,
): Promise<WorkoutStartResult> {
  workoutEntryWrite = pending;
  const save = () => useUserStore.setState((current) => current);
  const rollback = async (message: string): Promise<WorkoutStartResult> => {
    pending.staged = false;
    await Promise.resolve(save()).catch(() => undefined);
    return { status: 'blocked', message };
  };
  const result = Promise.resolve().then(save).then((): WorkoutStartResult | Promise<WorkoutStartResult> => {
    const message = issue(useUserStore.getState());
    if (message) return rollback(message);
    pending.staged = false;
    publish({ activeWorkout: pending.draft, ...(pending.completeOnboarding ? { onboardingCompleted: true } : {}) });
    if (pending.preview) appliedAdjustments.set(pending.preview, pending.draft.id);
    return { status: pending.previous ? 'continued' : 'started', draftId: pending.draft.id };
  }, () => rollback('本次训练尚未保存，原计划和进度已保留。请重试。'))
    .finally(() => { if (workoutEntryWrite === pending) workoutEntryWrite = null; });
  pending.promise = result;
  return result;
}

async function saveEntryExercises(
  previous: WorkoutDraft | null, ids: readonly string[], expected: WorkoutEntrySelection,
  publish: (patch: Partial<UserState>) => void, completeOnboarding = false,
): Promise<WorkoutDraftEditResult> {
  const state = useUserStore.getState();
  if (workoutEntryWrite || workoutInputWrite || applyingBackup || discardingWorkout || customExerciseWrite || planFileImportWrite || planEditorWrite || savingPlanDraftId) {
    return { status: 'blocked', message: '训练数据正在保存，请稍后重试。' };
  }
  const { profile, customExercises } = expected;
  const sequence = previous?.nextExerciseSequence;
  const issue = (latest: UserState) => {
    if (!useUserStore.persist.hasHydrated() || latest.persistenceError) return '请先完成本机训练数据恢复。';
    if (latest.pendingWorkoutSave) return '打卡尚未保存，请先继续保存打卡。';
    if (latest.activeWorkout !== previous || latest.activeWorkout?.nextExerciseSequence !== sequence) {
      return '当前训练草稿或动作已变化，请重新选择。';
    }
    if (completeOnboarding && latest.onboardingCompleted) return '首次设置已完成，请从首页重新开始。';
    if (latest.profile !== profile) return '训练偏好已变化，请重新选择动作。';
    if (latest.customExercises !== customExercises) return '自建动作已更新或归档，请重新选择。';
    return undefined;
  };
  const blocked = issue(state) ?? (previous ? workoutEditBlock(previous) : undefined);
  if (blocked) return { status: 'blocked', message: blocked };
  if (previous && workoutLogForDraft(state.workoutLogs, previous.id)) return { status: 'blocked', message: '这份训练已打卡，请查看原记录。' };
  if (previous?.exercises.some(({ exerciseId }) => ids.includes(exerciseId))) {
    return { status: 'blocked', message: '本次训练已有该动作，请回到本次动作。' };
  }
  const now = new Date().toISOString();
  const added = addWorkoutPickerExercises(previous ?? emptyFreeWorkout(now), ids, profile, now, exerciseCatalog(customExercises));
  if (added.status !== 'changed') return added;
  const result = await writeWorkoutEntry({ previous, draft: added.draft, completeOnboarding, staged: true }, publish, issue);
  return result.status === 'blocked' ? result : added;
}

function canMergeBackup(state: UserState) {
  return useUserStore.persist.hasHydrated() && !state.persistenceError && !state.pendingWorkoutSave && !applyingBackup
    && !chatDeletionWrite && !state.pendingChatDeletionIds.length && !savingWorkoutCombination
    && !pauseWrite && !state.pendingWorkoutPauseSaveId && !workoutInputWrite && !savingPlanDraftId
    && !discardingWorkout && !revisionWrite && !manualWorkoutWrite && !planEditorWrite && !customExerciseWrite && !planFileImportWrite && !workoutEntryWrite;
}

/** 只读主存储外层的本机约定，普通导入和同步不能提供该字段。 */
function restoreWorkoutTrial(raw: unknown) {
  if (raw === undefined) return { workoutTrial: null, workoutTrialReadError: null };
  const envelope = raw && typeof raw === 'object' ? raw as Record<string, unknown> : undefined;
  const workoutTrial = envelope?.version === 1 && Object.keys(envelope).length === 2 ? readWorkoutTrial(envelope.value) : undefined;
  if (workoutTrial) return { workoutTrial, workoutTrialReadError: null };
  const newer = typeof envelope?.version === 'number' && envelope.version > 1;
  return { workoutTrial: null, workoutTrialReadError: newer
    ? '这份约定来自较新版本，原数据已保留，请在新版中查看。'
    : '本机约定无法读取，原数据已保留，其他训练不受影响。' };
}

/** 保存完成前仍展示原稿。待写期间只共享同一个操作，不提前发布训练输入。 */
function persistWorkoutInput<T extends { status: 'saved' }>(
  pending: PendingWorkoutInput, publish: (patch: Partial<UserState>) => void, saved: T, nextTrial?: WorkoutTrial | null,
): Promise<T | WorkoutInputBlocked> {
  const flag = pending.kind === 'trial' ? 'pendingWorkoutTrial' : 'pendingWorkoutBatchEntry';
  if (nextTrial !== undefined) pending.workoutTrial = nextTrial ? { version: 1, value: nextTrial } : undefined;
  workoutInputWrite = pending;
  const result = Promise.resolve(useUserStore.setState((current) => current)).then(() => {
    workoutInputWrite = null;
    publish({
      [flag]: false, ...(pending.draft ? { activeWorkout: pending.draft } : {}),
      ...(nextTrial === undefined ? {} : { workoutTrial: nextTrial }),
    });
    return saved;
  }, (): WorkoutInputBlocked => {
    workoutInputWrite = null;
    publish({ [flag]: false });
    const message = pending.kind === 'trial' ? '本次约定操作未保存，原约定和输入已保留。请重试。' : '本次操作未保存，已保留原输入。请重试。';
    return { status: 'blocked', message };
  });
  pending.promise = result;
  publish({ [flag]: true });
  return result;
}

function workoutInputIssue(state: UserState, draft?: WorkoutDraft) {
  if (!canMergeBackup(state) || state.pendingWorkoutLogRevisionId || state.pendingManualWorkoutSaveId) {
    return '训练数据正在恢复或保存，请稍后再试。';
  }
  if (!draft) return;
  if (state.activeWorkout !== draft || workoutLogForDraft(state.workoutLogs, draft.id)) return '当前训练已变化，请重新核对。';
  return workoutEditBlock(draft);
}

function workoutBatchIssue(state: UserState, target: WorkoutBatchEntryPreview | WorkoutBatchEntryUndo) {
  const draft = state.activeWorkout;
  if (!draft || target.draftId !== draft.id) return '当前训练已变化，请重新核对。';
  const issue = workoutInputIssue(state, draft);
  if (issue) return issue;
  const row = draft.exercises.find(({ exerciseInstanceId }) => exerciseInstanceId === target.exerciseInstanceId);
  if (!row || !exerciseCatalog(state.customExercises).selectableById.has(row.exerciseId)) return '当前动作已不可用，请重新核对。';
}

/** 用户确认时重读身份和生效记录。同一次落盘完成前，界面仍持有原约定与原稿。 */
function writeWorkoutTrial(command: WorkoutTrialCommand, publish: (patch: Partial<UserState>) => void): Promise<WorkoutInputResult> {
  const blocked = (message: string) => Promise.resolve({ status: 'blocked', message } as const);
  const prior = workoutInputWrite?.kind === 'trial' ? workoutInputWrite.command : undefined;
  if (workoutInputWrite?.promise && prior?.kind === command.kind && prior.expected === command.expected
    && (command.kind !== 'save' || (prior.kind === 'save' && prior.source === command.source
      && prior.target.weightKg === command.target.weightKg && prior.target.reps === command.target.reps))
    && (!('draft' in command) || ('draft' in prior && prior.draft === command.draft))) return workoutInputWrite.promise;
  const state = useUserStore.getState();
  const issue = workoutInputIssue(state, 'draft' in command ? command.draft : undefined);
  if (issue) return blocked(issue);
  if (state.workoutTrialReadError) return blocked(state.workoutTrialReadError);
  if (state.workoutTrial !== command.expected) return blocked('约定已经变化，请重新核对。');
  let next: WorkoutTrial | null = null;
  let draft: WorkoutDraft | undefined;
  if (command.kind !== 'clear') {
    const context: WorkoutTrialContext = {
      history: selectWorkoutLogHistory(state), plans: state.plans, catalog: exerciseCatalog(state.customExercises),
      activeWorkout: state.activeWorkout, activePlanId: state.activePlanId, now: new Date().toISOString(),
    };
    const change = command.kind === 'save' ? createWorkoutTrial(context, command.source, command.target)
      : command.kind === 'apply' ? applyWorkoutTrial(context, command.expected)
        : command.kind === 'skip' ? skipWorkoutTrial(context, command.expected) : undoWorkoutTrial(context, command.expected);
    if (change.status === 'blocked') return blocked(change.message);
    next = change.trial;
    // 同值带入也改变了用户对这一组的选择，之前打开的批量预览和撤销不能继续生效。
    draft = change.draft === state.activeWorkout && change.draft ? { ...change.draft } : change.draft;
  }
  return persistWorkoutInput({ kind: 'trial', command, previousDraft: state.activeWorkout, ...(draft ? { draft } : {}) },
    publish, { status: 'saved' }, next);
}

/** 两侧草稿都可能在本机结算或失去原计划绑定，其他练次的变化交给合并处理。 */
function syncDraftStillCurrent(snapshot: PersistedUserState, current: UserState, remote: PersistedUserState | undefined) {
  return current.activeWorkout === snapshot.activeWorkout && [snapshot.activeWorkout, remote?.activeWorkout].every((draft) => {
    if (!draft) return true;
    if (workoutLogForDraft(current.workoutLogs, draft.id) !== workoutLogForDraft(snapshot.workoutLogs, draft.id)) return false;
    return draft.source !== 'plan' || uniqueWorkoutPlan(current.plans, draft.planId) === uniqueWorkoutPlan(snapshot.plans, draft.planId);
  });
}

/** 仅把等待期间新增、修改、删除的条目叠到备份上，不能把已被整份替换的旧条目一起带回。 */
function concurrentEntries<T extends { id: string }>(applied: T[], before: T[], current: T[]) {
  const original = new Map(before.map((item) => [item.id, item]));
  const live = new Set(current.map((item) => item.id));
  const result = new Map(applied.map((item) => [item.id, item]));
  for (const id of original.keys()) if (!live.has(id)) result.delete(id);
  for (const item of current) if (original.get(item.id) !== item) result.set(item.id, item);
  return [...result.values()];
}

function concurrentSettings<T extends object>(applied: T, before: T, current: T) {
  const result = { ...applied };
  for (const key of Object.keys({ ...before, ...current }) as (keyof T)[]) {
    if (before[key] === current[key]) continue;
    if (key in current) result[key] = current[key];
    else delete result[key];
  }
  return result;
}

function projectBodyWeightWrites(applied: BodyWeightData, before: BodyWeightData, current: BodyWeightData): BodyWeightData {
  if (current.bodyWeightRecords === before.bodyWeightRecords && current.bodyWeightDeletions === before.bodyWeightDeletions) {
    return { bodyWeightRecords: applied.bodyWeightRecords, bodyWeightDeletions: applied.bodyWeightDeletions ?? [] };
  }
  const bodyWeightDeletions = mergeBodyWeightDeletions(applied.bodyWeightDeletions, current.bodyWeightDeletions);
  const records = concurrentEntries(applied.bodyWeightRecords, before.bodyWeightRecords, current.bodyWeightRecords);
  return { bodyWeightRecords: retainBodyWeightRecords(records, bodyWeightDeletions), bodyWeightDeletions };
}

function projectBackup(previous: PersistedUserState, applied: PersistedUserState, current: UserState) {
  const changed = (Object.keys(applied) as (keyof PersistedUserState)[]).filter((key) => previous[key] !== current[key]);
  if (!changed.length) return applied;
  const state: PersistedUserState = { ...applied, ...Object.fromEntries(changed.map((key) => [key, current[key]])) };
  if (current.profile !== previous.profile) state.profile = concurrentSettings(applied.profile, previous.profile, current.profile);
  if (current.aiSettings !== previous.aiSettings) state.aiSettings = concurrentSettings(applied.aiSettings, previous.aiSettings, current.aiSettings);
  for (const key of ['favorites', 'recentViewed', 'recentSearches', 'compareIds'] as const) {
    if (current[key] === previous[key]) continue;
    const local = current[key].filter((id) => !previous[key].includes(id) || applied[key].includes(id));
    const merged = appendUnique(local, applied[key], previous[key]);
    if (key === 'compareIds') {
      const catalog = exerciseCatalog(state.customExercises);
      state[key] = normalizeCompareIds(merged, (id) => catalog.selectableById.has(id));
    } else state[key] = merged;
  }
  Object.assign(state, projectBodyWeightWrites(applied, previous, current));
  if (current.achievements !== previous.achievements) {
    state.achievements = concurrentEntries(applied.achievements, previous.achievements, current.achievements);
  }
  if (current.chatSessionDeletions !== previous.chatSessionDeletions || current.chatSessions !== previous.chatSessions) {
    state.chatSessionDeletions = mergeChatSessionDeletions(applied.chatSessionDeletions, current.chatSessionDeletions);
    const sessions = appendPendingChatMessages(applied.chatSessions, previous.chatSessions, current.chatSessions);
    state.chatSessions = retainChatSessions(sessions, state.chatSessionDeletions);
  }
  if (current.workoutCombinationDeletions !== previous.workoutCombinationDeletions || current.workoutCombinations !== previous.workoutCombinations) {
    state.workoutCombinationDeletions = mergeWorkoutCombinationDeletions(applied.workoutCombinationDeletions, current.workoutCombinationDeletions);
    const combinations = concurrentEntries(applied.workoutCombinations, previous.workoutCombinations, current.workoutCombinations);
    state.workoutCombinations = retainWorkoutCombinations(combinations, state.workoutCombinationDeletions);
  }
  return state;
}

/** 网络等待期间仍允许编辑。落盘时保留本机原稿，成功后才发布备份，不依赖一次额外的补偿写入。 */
async function persistBackup(
  previous: UserState, applied: PersistedUserState, publish: (patch: Partial<UserState>) => void, restore: boolean,
  recovery?: LocalBackupWrite['recovery'],
) {
  const project = () => projectBackup(previous, applied, useUserStore.getState());
  applyingBackup = { project, ...(recovery ? { recovery } : {}) };
  try {
    await useUserStore.setState((current) => current);
  } finally {
    applyingBackup = null;
  }
  const state = project();
  const restored = restore || state.activeWorkout !== previous.activeWorkout;
  publish({
    ...state, ...sanitizedAIFields(state.aiSettings, state.chatSessions),
    ...(restored ? { backupRestoreRevision: previous.backupRestoreRevision + 1 } : {}),
  });
  return state !== applied;
}

function backupInputMatches(source: UserState, current: UserState, fields: PersistedUserState) {
  return current.backupRestoreRevision === source.backupRestoreRevision && current.workoutTrial === source.workoutTrial
    && (Object.keys(fields) as (keyof PersistedUserState)[]).every((key) => current[key] === source[key]);
}

function committedBackupState(raw: string): PersistedUserState {
  const persisted = JSON.parse(raw) as { state: unknown; version?: unknown } | null;
  if (!persisted?.state || typeof persisted.state !== 'object' || Array.isArray(persisted.state)) {
    throw new Error('本机训练数据格式无效。');
  }
  return migratePersistedState(persisted.state, persisted.version);
}

/** 本机恢复点只额外保存动作备注，凭据、授权、设备设置沿用便携备份的边界。 */
function backupRecoveryJson(state: PersistedUserState) {
  const snapshot = JSON.parse(exportBackup(state, new Date().toISOString())) as BackupFile;
  const key = aiCredential.readKey();
  const localExerciseNotes = Object.fromEntries(state.customExercises.flatMap(({ id, note }) =>
    note === undefined ? [] : [[id, redactAISecret(note, key)]]));
  return JSON.stringify({ ...snapshot, localExerciseNotes });
}

function hasDailyBackupData(state: PersistedUserState) {
  return !!state.activeWorkout || [
    state.plans, state.workoutLogs, state.workoutLogRevisions, state.workoutSkips, state.workoutCombinations,
    state.customExercises, state.favorites, state.bodyWeightRecords, state.chatSessions,
    state.chatSessionDeletions, state.bodyWeightDeletions, state.workoutCombinationDeletions,
  ].some((values) => values?.length) || (Object.keys(state.profile) as (keyof UserProfile)[]).some((key) => {
    const value = state.profile[key];
    const initial = defaultProfile[key];
    return Array.isArray(value) && Array.isArray(initial)
      ? value.length !== initial.length || value.some((item, index) => item !== initial[index])
      : value !== initial;
  });
}

function readBackupRecovery(raw: string, current: UserState) {
  const backup = parseBackup(raw, current.aiSettings.selectedModelId);
  const notes = (JSON.parse(raw) as { localExerciseNotes?: Record<string, unknown> }).localExerciseNotes;
  const chatSessionDeletions = mergeChatSessionDeletions(current.chatSessionDeletions, backup.data.chatSessionDeletions);
  const chatSessions = retainChatSessions(backup.data.chatSessions, chatSessionDeletions);
  const bodyWeightDeletions = mergeBodyWeightDeletions(current.bodyWeightDeletions, backup.data.bodyWeightDeletions);
  const bodyWeightRecords = retainBodyWeightRecords(backup.data.bodyWeightRecords, bodyWeightDeletions);
  const workoutCombinationDeletions = mergeWorkoutCombinationDeletions(current.workoutCombinationDeletions, backup.data.workoutCombinationDeletions);
  const workoutCombinations = retainWorkoutCombinations(backup.data.workoutCombinations, workoutCombinationDeletions);
  const data: PersistedUserState = {
    ...backup.data,
    customExercises: backup.data.customExercises.map((exercise) => {
      const note = notes?.[exercise.id];
      return typeof note === 'string' ? { ...exercise, note: redactAISecret(note, aiCredential.readKey()) } : exercise;
    }),
    chatSessionDeletions,
    chatSessions,
    bodyWeightDeletions,
    bodyWeightRecords,
    workoutCombinationDeletions,
    workoutCombinations,
    aiSettings: current.aiSettings,
    lastSyncedAt: current.lastSyncedAt,
    lastRemoteModified: current.lastRemoteModified,
  };
  return {
    backup, data,
    chatRemovals: backup.data.chatSessions.length - chatSessions.length,
    bodyWeightRemovals: backup.data.bodyWeightRecords.length - bodyWeightRecords.length,
    combinationRemovals: backup.data.workoutCombinations.length - workoutCombinations.length,
  };
}

async function persistBodyWeight(current: UserState, next: BodyWeightData, publish: (patch: Partial<UserState>) => void) {
  try {
    await persistBackup(current, { ...partializeUserState(current), ...next }, ({ bodyWeightRecords, bodyWeightDeletions }) => {
      publish({ bodyWeightRecords: bodyWeightRecords ?? current.bodyWeightRecords, bodyWeightDeletions: bodyWeightDeletions ?? [] });
    }, false);
    return true;
  } catch {
    return false;
  }
}

const initializeUserStore: StateCreator<UserState, [], [['zustand/persist', PersistedUserState]]> = (setTransient, getState, api) => {
  let dailyJob: { day: LocalDateKey; promise: Promise<void> } | undefined;
  let dailyCheckedDay: LocalDateKey | undefined;
  let dailyTimer: ReturnType<typeof setTimeout> | undefined;
  let dailyMonitors = 0;
  const browser = typeof window === 'undefined' || typeof document === 'undefined' ? undefined : window;
  const locks = browser?.navigator.locks;
  const webRecovery = browser && createWebUserStateRecovery(() => browser.indexedDB);
  const cleanRecoveryCredentials = async (mainKey = '') => {
    const [legacyIssue, webIssue] = await Promise.all([
      cleanCredentialCopies(AsyncStorage, mainKey),
      webRecovery && cleanCredentialCopies(webRecovery, mainKey).catch(() => '浏览器恢复副本清理未完成，请检查本机存储后重试。'),
    ]);
    return legacyIssue ?? webIssue ?? null;
  };
  const storage = createUserStateStorage(AsyncStorage, (saved) => {
    const failed = !saved;
    // 后续成功的写入也包含当前完整草稿，覆盖了此前未落盘的计时状态。
    if (saved && getState().pendingWorkoutPauseSaveId) setTransient({ dataWriteFailed: false, pendingWorkoutPauseSaveId: null });
    else if (getState().dataWriteFailed !== failed) setTransient({ dataWriteFailed: failed });
    if (saved && dailyMonitors && !dailyTimer && dailyCheckedDay !== toLocalDateKey(new Date())) {
      // 等待首笔写入发布本机状态，避免把暂存的训练标识加入每日副本。
      dailyTimer = setTimeout(() => {
        dailyTimer = undefined;
        const checkAfterCommit = () => {
          if (dailyMonitors && dailyCheckedDay !== toLocalDateKey(new Date()) && hasDailyBackupData(getState())) void checkDailyBackup();
        };
        if (dailyJob) void dailyJob.promise.then(checkAfterCommit);
        else checkAfterCommit();
      }, 0);
    }
  }, async (legacy, mainKey) => {
    await aiConnection.restoreCredential(legacy);
    try {
      const credentialCleanupError = await cleanRecoveryCredentials(mainKey);
      setTransient({ credentialCleanupError });
    } catch {
      throw new Error('无法清理旧恢复副本，原训练数据已保留。请重试恢复。');
    }
  }, {
    restoreTrial: (raw) => setTransient(restoreWorkoutTrial(raw)),
    pending: () => workoutInputWrite,
    backup: () => applyingBackup,
  }, browser && {
    // 延迟访问 localStorage，以便把浏览器禁止存储的错误交给恢复页面。
    storage: {
      getItem: (key) => browser.localStorage.getItem(key),
      setItem: (key, value) => browser.localStorage.setItem(key, value),
      removeItem: (key) => browser.localStorage.removeItem(key),
    },
    ...(locks ? { lock: (write) => locks.request(USER_STATE_STORAGE_KEY, write) } : {}),
    ...(webRecovery ? { ensureRecoveryCopy: webRecovery.ensureCopy } : {}),
    onConflict: () => setTransient({ browserStorageConflict: true, persistenceError: USER_STATE_CHANGED_IN_ANOTHER_TAB }),
  });
  const fileImports = new WeakMap<BackupImportPreview, {
    raw: string;
    source: UserState;
    backup: ReturnType<typeof parseBackup>;
    increment: ReturnType<typeof planBackupIncrement>;
  }>();
  const recoveryImports = new WeakMap<BackupRollbackPreview, {
    expectedId?: string;
    verifyPoint?: () => Promise<void>;
    source: UserState;
    data: PersistedUserState;
  }>();

  function checkDailyBackup(): Promise<void> {
    const day = toLocalDateKey(new Date());
    if (dailyJob) return dailyJob.day === day ? dailyJob.promise : dailyJob.promise.then(checkDailyBackup);
    const source = getState();
    if (!canMergeBackup(source) || source.dataWriteFailed) return Promise.resolve();
    setTransient({ dailyBackupStatus: 'saving', dailyBackupIssue: null });
    const promise = Promise.resolve().then(() => storage.checkBrowserFreshness() ? dailyBackupStorage.ensure(day, () => {
      const state = getState();
      const raw = storage.committedMain();
      if (!raw || !canMergeBackup(state) || state.dataWriteFailed
        || day !== toLocalDateKey(new Date()) || !storage.checkBrowserFreshness()) return null;
      const committed = committedBackupState(raw);
      return hasDailyBackupData(committed) ? backupRecoveryJson(committed) : null;
    }) : 'empty').then((status) => {
      dailyCheckedDay = status === 'empty' ? undefined : day;
      setTransient({ dailyBackupStatus: status, dailyBackupIssue: null });
    }, (error: unknown) => {
      // 配额等故障可从设置重试，避免每一次普通训练写入都再次尝试。
      dailyCheckedDay = day;
      setTransient({
        dailyBackupStatus: 'error',
        dailyBackupIssue: error instanceof Error ? error.message : '今日的本机自动备份未能保存，请重试。',
      });
    }).finally(() => { dailyJob = undefined; });
    dailyJob = { day, promise };
    return promise;
  }

  function reviewBackupRollback(
    raw: string, fields: Pick<BackupRollbackPreview, 'createdAt' | 'reason' | 'issue'>,
    expected: { expectedId?: string; verifyPoint?: () => Promise<void> },
  ) {
    if (!storage.checkBrowserFreshness()) throw new BackupImportStaleError();
    const source = getState();
    if (!canMergeBackup(source)) throw new Error('请先完成当前保存，再预览回滚。');
    const { data, ...review } = readBackupRecovery(raw, source);
    const preview = { ...review, ...fields, hasLocalDraft: !!source.activeWorkout };
    recoveryImports.set(preview, { ...expected, source, data });
    return preview;
  }

  async function persistWithRecovery(
    current: UserState, data: PersistedUserState, reason: RecoveryPointReason, restore: boolean,
    expected?: { expectedId?: string; verifyPoint?: () => Promise<void> },
  ) {
    let point: RecoveryPointInfo | undefined;
    let preparationError: Error | undefined;
    const assertCurrent = () => {
      if (!backupInputMatches(current, getState(), data)) throw new BackupImportStaleError();
    };
    try {
      await persistBackup(current, data, setTransient, restore, {
        prepare: async (raw) => {
          assertCurrent();
          if (expected?.verifyPoint) {
            await expected.verifyPoint();
            assertCurrent();
          }
          try {
            const state = raw === null ? partializeUserState(current) : committedBackupState(raw);
            point = await recoveryPointStorage.prepare(backupRecoveryJson(state), reason, expected?.expectedId);
          } catch (error) {
            if (error instanceof RecoveryPointChangedError) throw new BackupImportStaleError();
            preparationError = new Error('无法创建并核验本机恢复点，原训练数据已保留。请检查存储后重试。');
            throw preparationError;
          }
        },
        verify: assertCurrent,
        confirm: async () => {
          if (!point) return;
          try {
            await recoveryPointStorage.confirm(point.id);
            setTransient({ backupRecoveryWarning: null });
          } catch {
            setTransient({ backupRecoveryWarning: '训练数据已保存，恢复点整理未完成。请在本机恢复点中查看。' });
          }
        },
        discard: async () => {
          if (!point) return;
          try {
            await recoveryPointStorage.discard(point.id);
          } catch {
            setTransient({ backupRecoveryWarning: '本机恢复点清理未完成，请在本机恢复点中查看。' });
          }
        },
      });
    } catch (error) {
      if (error instanceof BackupImportStaleError || getState().browserStorageConflict) throw new BackupImportStaleError();
      if (preparationError) throw preparationError;
      throw new Error(reason === 'rollback'
        ? '回滚尚未保存，原训练数据已保留。请重试回滚。'
        : '备份尚未保存，原训练数据已保留。请重试导入。');
    }
  }
  return persist<UserState, [], [], PersistedUserState>(
    (set, get) => ({
      favorites: [],
      recentViewed: [],
      recentSearches: [],
      compareIds: [],
      customExercises: [],
      profile: defaultProfile,
      plans: [],
      pendingPlanFileImport: false,
      activePlanId: null,
      activeWorkout: null,
      workoutTrial: null,
      workoutTrialReadError: null,
      pendingWorkoutTrial: false,
      pendingWorkoutBatchEntry: false,
      applyWorkoutBatchEntry: (preview) => {
        if (workoutInputWrite?.kind === 'batch' && workoutInputWrite.preview === preview && workoutInputWrite.promise) return workoutInputWrite.promise;
        const state = get();
        const issue = workoutBatchIssue(state, preview);
        if (issue) return Promise.resolve({ status: 'blocked', message: issue });
        const change = applyWorkoutBatchEntry(state.activeWorkout!, preview, new Date().toISOString());
        if (change.status === 'blocked') return Promise.resolve(change);
        return persistWorkoutInput({ kind: 'batch', preview, previousDraft: state.activeWorkout, draft: change.draft },
          setTransient, { status: 'saved', undo: change.undo });
      },
      undoWorkoutBatchEntry: (undo) => {
        if (workoutInputWrite?.kind === 'undo' && workoutInputWrite.undo === undo && workoutInputWrite.promise) return workoutInputWrite.promise;
        const state = get();
        const issue = workoutBatchIssue(state, undo);
        if (issue) return Promise.resolve({ status: 'blocked', message: issue });
        const change = undoWorkoutBatchEntry(state.activeWorkout!, undo, new Date().toISOString());
        if (change.status === 'blocked') return Promise.resolve(change);
        return persistWorkoutInput({ kind: 'undo', undo, previousDraft: state.activeWorkout, draft: change.draft },
          setTransient, { status: 'saved' });
      },
      saveWorkoutTrial: (expected, source, target) => writeWorkoutTrial({ kind: 'save', expected, source, target }, setTransient),
      applyWorkoutTrial: (expected, draft) => writeWorkoutTrial({ kind: 'apply', expected, draft }, setTransient),
      skipWorkoutTrial: (expected, draft) => writeWorkoutTrial({ kind: 'skip', expected, draft }, setTransient),
      undoWorkoutTrial: (expected, draft) => writeWorkoutTrial({ kind: 'undo', expected, draft }, setTransient),
      clearWorkoutTrial: (expected) => writeWorkoutTrial({ kind: 'clear', expected }, setTransient),
      pendingWorkoutPauseSaveId: null,
      pendingWorkoutSave: null,
      workoutSummaryReceipt: null,
      workoutLogs: [],
      workoutLogRevisions: [],
      pendingWorkoutLogRevisionId: null,
      pendingManualWorkoutSaveId: null,
      workoutSkips: [],
      workoutCombinations: [],
      workoutCombinationDeletions: [],
      lastSyncedAt: null,
      lastRemoteModified: null,
      achievements: [],
      bodyWeightRecords: [],
      bodyWeightDeletions: [],
      onboardingCompleted: false,
      chatSessions: [],
      chatSessionDeletions: [],
      pendingChatDeletionIds: [],
      aiSettings: { ...defaultAISettings },
      credentialCleanupError: null,
      retryCredentialCleanup: async () => {
        const issue = await cleanRecoveryCredentials().catch(() => '旧恢复副本清理未完成，请检查本机存储后重试。');
        setTransient({ credentialCleanupError: issue });
      },
      persistenceError: null,
      browserStorageConflict: false,
      checkBrowserDataFreshness: () => {
        try {
          storage.checkBrowserFreshness();
        } catch {
          setTransient({ persistenceError: '无法核对浏览器中的训练数据，请重新读取。' });
        }
      },
      dataWriteFailed: false,
      backupRestoreRevision: 0,
      backupRecoveryWarning: null,
      dailyBackupStatus: 'idle',
      dailyBackupIssue: null,
      checkDailyBackup,
      monitorDailyBackupWrites: () => {
        dailyMonitors++;
        return () => {
          dailyMonitors--;
          if (!dailyMonitors && dailyTimer) {
            clearTimeout(dailyTimer);
            dailyTimer = undefined;
          }
        };
      },
      retryDataWrite: async () => {
        if (!useUserStore.persist.hasHydrated() || get().persistenceError || get().pendingWorkoutSave || manualWorkoutWrite || applyingBackup) return false;
        try {
          await set((state) => state);
          return true;
        } catch {
          return false;
        }
      },
      achievementToastQueue: [],

      toggleFavorite: (id) =>
        set((state) => ({
          favorites: state.favorites.includes(id)
            ? state.favorites.filter((item) => item !== id)
            : [id, ...state.favorites],
        })),
      addRecentViewed: (id) =>
        set((state) => ({ recentViewed: [id, ...state.recentViewed.filter((item) => item !== id)].slice(0, 20) })),
      addRecentSearch: (query) => {
        const normalized = query.trim();
        if (!normalized) return;
        set((state) => ({
          recentSearches: [normalized, ...state.recentSearches.filter((item) => item !== normalized)].slice(0, 8),
        }));
      },
      clearRecentSearches: () => set({ recentSearches: [] }),
      toggleCompare: (id) => {
        const { compareIds } = get();
        if (compareIds.includes(id)) {
          set({ compareIds: compareIds.filter((item) => item !== id) });
        } else if (compareIds.length < MAX_COMPARE_EXERCISES && exerciseCatalog(get().customExercises).selectableById.has(id)) {
          set({ compareIds: [...compareIds, id] });
        }
      },
      clearCompare: () => set({ compareIds: [] }),
      createCustomExercise: async (input) => {
        const error = customExerciseMutationError();
        if (error) return { status: 'blocked', message: error };
        const items = get().customExercises;
        const issue = validateCustomExerciseInput(input, items);
        if (issue) return { status: 'blocked', ...issue };
        const now = new Date();
        const id = newCustomExerciseId(new Set(items.map((item) => item.id)), now);
        const timestamp = now.toISOString();
        return writeCustomExercise({ ...normalizeCustomExerciseInput(input), id, createdAt: timestamp, updatedAt: timestamp });
      },
      updateCustomExercise: async (expected, input) => {
        const error = customExerciseMutationError(expected);
        if (error) return { status: 'blocked', message: error };
        const issue = validateCustomExerciseInput(input, get().customExercises, expected.id);
        if (issue) return { status: 'blocked', ...issue };
        const fields = normalizeCustomExerciseInput(input);
        const changed = fields.chineseName !== expected.chineseName || fields.englishName !== expected.englishName
          || fields.exerciseType !== expected.exerciseType || fields.equipment !== expected.equipment || fields.muscleId !== expected.muscleId
          || fields.laterality !== expected.laterality;
        if (!changed && fields.note === expected.note) return { status: 'unchanged', exercise: expected };
        return writeCustomExercise({
          ...fields, id: expected.id, createdAt: expected.createdAt,
          updatedAt: changed ? nextPlanUpdatedAt(expected.updatedAt, new Date().toISOString()) : expected.updatedAt,
          ...(expected.archivedAt ? { archivedAt: expected.archivedAt } : {}),
        }, expected);
      },
      archiveCustomExercise: (expected) => setCustomExerciseArchive(expected, true),
      restoreCustomExercise: (expected) => setCustomExerciseArchive(expected, false),
      updateProfile: (patch) => set((state) => ({ profile: { ...state.profile, ...patch } })),

      updateBodyDetails: (details) => set((state) => {
        const profile = { ...state.profile };
        delete profile.heightCm;
        delete profile.age;
        delete profile.gender;
        return { profile: { ...profile, ...details } };
      }),

      addBodyWeight: (weightKg, source = 'manual') => {
        const now = new Date().toISOString();
        const record: BodyWeightRecord = {
          id: `bw-${now}-${Math.random().toString(36).slice(2, 8)}`,
          weightKg: Math.round(weightKg * 10) / 10,
          localDate: toLocalDateKey(new Date()),
          recordedAt: now,
          source,
        };
        set((state) => ({ bodyWeightRecords: [...state.bodyWeightRecords, record] }));
      },

      deleteBodyWeight: async (id, expected) => {
        const state = get();
        const record = state.bodyWeightRecords.find((item) => item.id === id);
        if (!record || (expected && record !== expected) || !canMergeBackup(state)) return false;
        return persistBodyWeight(state, {
          bodyWeightRecords: state.bodyWeightRecords.filter((item) => item.id !== id),
          bodyWeightDeletions: mergeBodyWeightDeletions(state.bodyWeightDeletions, [id]),
        }, setTransient);
      },

      updateBodyWeight: async (expected, weightKg) => {
        const state = get();
        if (!state.bodyWeightRecords.includes(expected) || !canMergeBackup(state) || !Number.isFinite(weightKg) || weightKg < 20 || weightKg > 300) return false;
        const rounded = Math.round(weightKg * 10) / 10;
        if (rounded === expected.weightKg) return true;
        const id = `bw-edit-${new Date().toISOString()}-${Math.random().toString(36).slice(2, 8)}`;
        return persistBodyWeight(state, { bodyWeightRecords: state.bodyWeightRecords.map((record) =>
          record === expected ? reviseBodyWeight(record, rounded, id) : record) }, setTransient);
      },

      updateProfileHeight: (heightCm) =>
        set((state) => ({ profile: { ...state.profile, heightCm: Math.round(heightCm * 10) / 10 } })),

      completeOnboarding: () => set({ onboardingCompleted: true }),

      updateAISettings: ({ consentAccepted, enabled, selectedModelId }) =>
        set((state) => ({
          aiSettings: {
            ...state.aiSettings,
            apiKey: '',
            ...(consentAccepted === undefined ? {} : { consentAccepted }),
            ...(enabled === undefined ? {} : { enabled }),
            selectedModelId: safeAIModelId(selectedModelId ?? state.aiSettings.selectedModelId, aiCredential.readKey(), state.aiSettings.selectedModelId),
          },
        })),

      setAIConsent: (accepted) =>
        set((state) => {
          const aiSettings = { ...state.aiSettings, consentAccepted: accepted };
          if (!accepted) delete aiSettings.sceneConsent;
          return { aiSettings };
        }),

      setAIScenarioConsent: (scenario, accepted) =>
        set((state) => ({ aiSettings: { ...state.aiSettings, sceneConsent: { ...state.aiSettings.sceneConsent, [scenario]: accepted } } })),

      createChatSession: () => {
        const now = new Date().toISOString();
        const base = `chat-${now}-${Math.random().toString(36).slice(2, 8)}`;
        const used = new Set([...(get().chatSessionDeletions ?? []), ...get().chatSessions.map(({ id }) => id)]);
        let id = base;
        for (let suffix = 1; used.has(id); suffix += 1) id = base + '-' + suffix;
        const session: ChatSession = {
          id,
          title: '新对话',
          messages: [],
          createdAt: now,
          updatedAt: now,
        };
        set((state) => ({ chatSessions: [...state.chatSessions, session] }));
        return id;
      },

      addChatMessage: (sessionId, role, content) => {
        const { chatSessions, pendingChatDeletionIds, chatSessionDeletions } = get();
        if (pendingChatDeletionIds.includes(sessionId) || chatSessionDeletions?.includes(sessionId)
          || !chatSessions.some(({ id }) => id === sessionId)) return;
        return set((state) => {
          const now = new Date().toISOString();
          const safeContent = redactAIEndpoint(redactAISecret(content, aiCredential.readKey()), aiConnection.getSnapshot().connection?.endpoint ?? DEEPSEEK_ENDPOINT);
          const message = {
            id: `msg-${now}-${Math.random().toString(36).slice(2, 8)}`,
            role,
            content: safeContent,
            timestamp: now,
          };
          return {
            chatSessions: state.chatSessions.map((session) =>
              session.id === sessionId
                ? {
                    ...session,
                    messages: [...session.messages, message],
                    // 第一条用户消息自动设为会话标题
                    title: session.messages.length === 0 && role === 'user'
                      ? safeContent.slice(0, 20)
                      : session.title,
                    updatedAt: now,
                  }
                : session,
            ),
          };
        });
      },

      deleteChatSession: (sessionId) => deleteKnownChats([sessionId], setTransient),
      clearAllChatSessions: (ids) => deleteKnownChats(ids ?? get().chatSessions.map(({ id }) => id), setTransient),

      createPlan: (input, { activate = false, discardDraftId } = {}) => {
        const state = get();
        const catalog = exerciseCatalog(state.customExercises);
        const error = validatePlanInput(input, (id) => catalog.selectableById.has(id));
        if (error) throw new Error(error);
        const draftPatch = resolveDraftConflict(state.activeWorkout, activate, discardDraftId);
        const plan = newPlan(input, state.plans, new Date().toISOString());
        set((state) => ({ ...draftPatch, plans: [...state.plans, plan], ...(activate ? { activePlanId: plan.id } : {}) }));
        return plan;
      },

      saveNewPlan: async (input, expectedDraft) => {
        const state = get();
        if (!useUserStore.persist.hasHydrated() || state.persistenceError || state.pendingWorkoutSave || applyingBackup || workoutInputWrite || savingPlanDraftId || planEditorWrite) {
          return { status: 'blocked', message: '训练数据正在读取或保存，请稍后重试。' };
        }
        const issue = validatePlanEditor(input, exerciseCatalog(state.customExercises));
        if (issue) return { status: 'blocked', message: issue.message };
        const draft = state.activeWorkout;
        const affectsDraft = draft?.source === 'plan';
        if ((expectedDraft !== undefined || affectsDraft) && expectedDraft !== draft) {
          return { status: 'blocked', message: '进行中的训练需要明确处理，或草稿已变化，请重新确认。' };
        }
        return writePlanEditorChange(newPlan(input, state.plans, new Date().toISOString()), undefined, affectsDraft);
      },

      savePlanEdit: async (preview, expectedDraft) => {
        const state = get();
        if (!useUserStore.persist.hasHydrated() || state.persistenceError || state.pendingWorkoutSave || applyingBackup || workoutInputWrite || savingPlanDraftId || planEditorWrite) {
          return { status: 'blocked', message: '训练数据正在读取或保存，请稍后重试。' };
        }
        const current = uniqueWorkoutPlan(state.plans, preview.base.id);
        if (!current || current !== preview.base) return { status: 'blocked', message: '计划内容已变化，请重新打开并预览。' };
        const rebuilt = previewPlanEdit(current, preview.plan, state.activeWorkout, exerciseCatalog(state.customExercises));
        if (rebuilt.status === 'blocked') return rebuilt;
        if (!hasPlanEditChanges(rebuilt.preview.changes)) return { status: 'unchanged', plan: current };
        const { affectedDraft, plan } = rebuilt.preview;
        if (affectedDraft !== preview.affectedDraft || (affectedDraft && affectedDraft !== expectedDraft)) {
          return { status: 'blocked', message: '草稿需要明确处理，或内容已变化，请重新预览。' };
        }
        const saved = { ...plan, updatedAt: nextPlanUpdatedAt(current.updatedAt, new Date().toISOString()) };
        return writePlanEditorChange(saved, current, affectedDraft !== undefined);
      },

      saveAdjustedPlan: (preview, name) => {
        const previous = savedAdjustments.get(preview);
        if (previous) return previous;
        const state = get();
        if (!useUserStore.persist.hasHydrated() || state.persistenceError || state.pendingWorkoutSave || applyingBackup || workoutInputWrite
          || planEditorWrite || planFileImportWrite || savingPlanDraftId || workoutEntryWrite) {
          return Promise.resolve({ status: 'blocked', message: '训练数据正在读取或保存，请稍后重试。' });
        }
        if (!isTrainingAdjustmentCurrent(preview, state)) {
          return Promise.resolve({ status: 'blocked', message: '计划、训练偏好或场地已变化，请重新预览。' });
        }
        const input = trainingAdjustmentPlanInput(preview, name);
        if (!input) return Promise.resolve({ status: 'blocked', message: '请先准备完整的多单元计划预览。' });
        const issue = validatePlanEditor(input, exerciseCatalog(state.customExercises));
        if (issue) return Promise.resolve({ status: 'blocked', message: issue.message });
        const result = writePlanEditorChange(newPlan(input, state.plans, new Date().toISOString()), undefined, false, false, preview).then((saved) => {
          if (saved.status === 'blocked') savedAdjustments.delete(preview);
          return saved;
        });
        savedAdjustments.set(preview, result);
        return result;
      },

      saveAIPlanChanges: (proposal, selectedIds, asCopy) => {
        const pending = savedAIPlanChanges.get(proposal);
        if (pending) return pending;
        const state = get();
        if (!useUserStore.persist.hasHydrated() || state.persistenceError || state.pendingWorkoutSave || applyingBackup || workoutInputWrite
          || planEditorWrite || planFileImportWrite || savingPlanDraftId || workoutEntryWrite) {
          return Promise.resolve({ status: 'blocked', message: '训练数据正在读取或保存，请稍后重试。' });
        }
        if (!isAIPlanChangeCurrent(proposal.intent, state.plans, state.profile, state.activeWorkout)) {
          return Promise.resolve({ status: 'blocked', message: '原计划、当前进度或训练草稿已变化，请重新预览。' });
        }
        const catalog = exerciseCatalog(state.customExercises);
        const review = reviewAIPlanChanges(proposal, selectedIds, catalog);
        if (review.status === 'blocked') return Promise.resolve(review);
        const { plan, base, changes } = review.preview;
        if (!hasPlanEditChanges(changes)) return Promise.resolve({ status: 'unchanged', plan: base });
        const now = new Date().toISOString();
        const next = asCopy ? clonePlan(plan, now, newPlanId(state.plans, now))
          : { ...plan, updatedAt: nextPlanUpdatedAt(base.updatedAt, now) };
        const issue = validatePlanEditor(next, catalog, asCopy ? undefined : base);
        if (issue) return Promise.resolve({ status: 'blocked', message: issue.message });
        const result = writePlanEditorChange(next, asCopy ? undefined : base, false, false).then((saved) => {
          if (saved.status === 'blocked') savedAIPlanChanges.delete(proposal);
          return saved;
        });
        savedAIPlanChanges.set(proposal, result);
        return result;
      },

      importPlanFile: (preview, resolutions) => {
        const previous = importedPlanFiles.get(preview);
        if (previous) return Promise.resolve(previous);
        if (planFileImportWrite?.preview === preview && planFileImportWrite.promise) return planFileImportWrite.promise;
        const current = get();
        if (!useUserStore.persist.hasHydrated() || current.persistenceError || current.pendingWorkoutSave || applyingBackup || workoutInputWrite
          || planFileImportWrite || planEditorWrite || savingPlanDraftId || customExerciseWrite) {
          return Promise.resolve({ status: 'blocked', message: '训练数据正在读取或保存，请稍后重试。' });
        }
        const date = new Date();
        const now = date.toISOString();
        const customIds = new Set(current.customExercises.map(({ id }) => id));
        const prepared = preparePlanFileImport(preview, resolutions, {
          catalog: exerciseCatalog(current.customExercises), planId: newPlanId(current.plans, now), now,
          createCustomExerciseId: () => newCustomExerciseId(customIds, date),
        });
        if (prepared.status === 'blocked') return Promise.resolve(prepared);

        const batch: PendingPlanFileImport = { preview, plan: prepared.plan, customExercises: prepared.customExercises };
        planFileImportWrite = batch;
        const result = Promise.resolve().then(() => set({ pendingPlanFileImport: true })).then((): PlanFileImportResult => {
          const saved = { status: 'saved', plan: batch.plan } as const;
          setTransient((state) => ({ ...appendPlanFileImport(state, batch), pendingPlanFileImport: false }));
          importedPlanFiles.set(preview, saved);
          return saved;
        }, async (): Promise<PlanFileImportResult> => {
          // 清除暂存批次的同时写回此刻的状态，保留等待期间的训练输入。
          await Promise.resolve(set({ pendingPlanFileImport: false })).catch(() => undefined);
          return { status: 'blocked', message: '计划文件尚未保存，原训练和计划已保留。请重试导入。' };
        }).finally(() => { if (planFileImportWrite === batch) planFileImportWrite = null; });
        batch.promise = result;
        return result;
      },

      updatePlan: (planId, patch, discardDraftId) => {
        assertPlanNotSaving(planId);
        const state = get();
        const plan = state.plans.find(({ id }) => id === planId);
        if (!plan) return;
        const draft = state.activeWorkout;
        const next = { ...plan, ...patch, updatedAt: new Date().toISOString() };
        if (patch.sessions || patch.name !== undefined) {
          const issue = validatePlanEditor(next, exerciseCatalog(state.customExercises), plan);
          if (issue) throw new Error(issue.message);
        }
        const affectsDraft = planEditAffectsDraft(plan, next, draft);
        const draftPatch = resolveDraftConflict(draft, affectsDraft, discardDraftId);
        set({
          ...draftPatch,
          plans: state.plans.map((item) => item.id === planId ? next : item),
        });
      },

      deletePlan: (planId, discardDraftId) => {
        assertPlanNotSaving(planId);
        const state = get();
        const draft = state.activeWorkout;
        const draftPatch = resolveDraftConflict(draft, draft?.source === 'plan' && draft.planId === planId, discardDraftId);
        set({
          ...draftPatch,
          plans: state.plans.filter((plan) => plan.id !== planId),
          activePlanId: state.activePlanId === planId ? null : state.activePlanId,
        });
      },

      activatePlan: (planId, discardDraftId) => {
        assertPlanNotSaving(planId);
        const state = get();
        if (planId === state.activePlanId) return;
        if (planId !== null && !state.plans.some(({ id, archivedAt }) => id === planId && !archivedAt)) return;
        const draft = state.activeWorkout;
        const draftPatch = resolveDraftConflict(draft, draft?.source === 'plan' && draft.planId !== planId, discardDraftId);
        set({ ...draftPatch, activePlanId: planId });
      },

      duplicatePlan: (planId) => {
        assertPlanNotSaving(planId);
        const { plans } = get();
        const plan = plans.find((item) => item.id === planId);
        if (!plan) return null;
        const now = new Date().toISOString();
        const copy = clonePlan(plan, now, newPlanId(plans, now));
        set((state) => ({ plans: [...state.plans, copy] }));
        return copy;
      },

      archivePlan: (planId, discardDraftId) => {
        assertPlanNotSaving(planId);
        const state = get();
        const draft = state.activeWorkout;
        const draftPatch = resolveDraftConflict(draft, draft?.source === 'plan' && draft.planId === planId, discardDraftId);
        const now = new Date().toISOString();
        set({
          ...draftPatch,
          plans: state.plans.map((plan) =>
            plan.id === planId ? { ...plan, archivedAt: now, updatedAt: nextPlanUpdatedAt(plan.updatedAt, now) } : plan,
          ),
          activePlanId: state.activePlanId === planId ? null : state.activePlanId,
        });
      },

      restorePlan: (planId) => {
        assertPlanNotSaving(planId);
        set((state) => ({
          plans: state.plans.map((plan) => {
            if (plan.id !== planId) return plan;
            const restored = { ...plan, updatedAt: nextPlanUpdatedAt(plan.updatedAt, new Date().toISOString()) };
            delete restored.archivedAt;
            return restored;
          }),
        }));
      },

      setNextSession: (planId, nextIndex, discardDraftId) => {
        const state = get();
        const plan = state.plans.find(({ id }) => id === planId);
        if (!plan) return;
        const adjusted = adjustCurrentSession(plan, nextIndex);
        if (adjusted.currentSessionIndex !== plan.currentSessionIndex) {
          state.updatePlan(planId, { currentSessionIndex: adjusted.currentSessionIndex }, discardDraftId);
        }
      },

      toggleDeloadSession: (planId, sessionId, discardDraftId) => {
        const state = get();
        const plan = state.plans.find(({ id }) => id === planId);
        if (!plan) return;
        state.updatePlan(planId, { sessions: plan.sessions.map((session) => session.id === sessionId ? { ...session, isDeload: !session.isDeload } : session) }, discardDraftId);
      },

      skipWorkout: (planId, reason) => {
        assertPlanNotSaving(planId);
        if (!reason.trim()) throw new Error('请填写跳过原因。');
        const state = get();
        const draft = state.activeWorkout;
        if (draft?.source === 'plan' && draft.planId === planId && workoutEditBlock(draft)) {
          throw new Error('请先继续或放弃当前训练，再记录跳过。');
        }
        const plan = state.plans.find((item) => item.id === planId);
        if (!plan) return;
        const session = plan.sessions[plan.currentSessionIndex];
        if (!session) return;
        const now = new Date().toISOString();
        const skip = createSkipRecord(plan, session, reason, now, toLocalDateKey(new Date()));
        // 跳过只记录原因，不推进周期、不生成训练日志
        set((current) => ({ workoutSkips: [...current.workoutSkips, skip] }));
      },

      toggleReminder: (planId) => {
        assertPlanNotSaving(planId);
        set((state) => ({
          plans: state.plans.map((plan) =>
            plan.id === planId ? { ...plan, reminderEnabled: !plan.reminderEnabled, updatedAt: nextPlanUpdatedAt(plan.updatedAt, new Date().toISOString()) } : plan,
          ),
        }));
      },

      createBackup: () => {
        const state = get();
        if (chatDeletionWrite || state.pendingChatDeletionIds.length) throw new Error('正在保存聊天删除，请稍后再导出。');
        const revisionId = state.pendingWorkoutLogRevisionId;
        const manualLogId = state.pendingManualWorkoutSaveId;
        const committed = {
          ...state,
          customExercises: customExerciseWrite?.previous ?? state.customExercises,
          workoutLogRevisions: revisionId ? state.workoutLogRevisions.filter(({ id }) => id !== revisionId) : state.workoutLogRevisions,
          workoutLogs: manualLogId ? state.workoutLogs.filter(({ id }) => id !== manualLogId) : state.workoutLogs,
        };
        return exportBackup(committed, new Date().toISOString());
      },

      previewBackupImport: (raw) => {
        if (!storage.checkBrowserFreshness()) throw new BackupImportStaleError();
        const source = get();
        if (!canMergeBackup(source)) throw new Error('请先完成当前保存，再预览导入。');
        const backup = parseBackup(raw, source.aiSettings.selectedModelId);
        const increment = planBackupIncrement(partializeUserState(source), backup.data);
        const preview = { backup, summary: increment.summary };
        fileImports.set(preview, { raw, source, backup, increment });
        return preview;
      },

      applyBackupImport: async (preview, mode) => {
        if (!storage.checkBrowserFreshness()) throw new BackupImportStaleError();
        const reviewed = fileImports.get(preview);
        const current = get();
        if (!reviewed || !backupInputMatches(reviewed.source, current, reviewed.increment.data)) {
          throw new BackupImportStaleError();
        }
        if (!canMergeBackup(current)) throw new Error('请先完成当前保存，再导入备份。');
        if (mode === 'overwrite') return current.importBackup(reviewed.raw, current.activeWorkout);

        const { data, summary } = reviewed.increment;
        const result = summarizeBackup({ ...reviewed.backup, data });
        if (!summary.changed) return result;
        await persistWithRecovery(current, data, 'incremental', false);
        return result;
      },

      previewBackupRollback: async () => {
        const { points, issue } = await recoveryPointStorage.list();
        const point = points[0];
        if (!point) {
          if (issue) throw new Error(issue);
          return null;
        }
        const raw = await recoveryPointStorage.read(point.id);
        return reviewBackupRollback(raw, { createdAt: point.createdAt, reason: point.reason, issue }, { expectedId: point.id });
      },

      previewDailyBackupRollback: async ({ date, createdAt, fingerprint }) => {
        const raw = await dailyBackupStorage.read(date, fingerprint);
        return reviewBackupRollback(raw, { createdAt, reason: 'daily', issue: null }, {
          verifyPoint: async () => {
            try {
              await dailyBackupStorage.read(date, fingerprint);
            } catch {
              throw new BackupImportStaleError();
            }
          },
        });
      },

      applyBackupRollback: async (preview) => {
        if (!storage.checkBrowserFreshness()) throw new BackupImportStaleError();
        const reviewed = recoveryImports.get(preview);
        const current = get();
        if (!reviewed || !backupInputMatches(reviewed.source, current, reviewed.data)) throw new BackupImportStaleError();
        if (!canMergeBackup(current)) throw new Error('请先完成当前保存，再回滚备份。');
        await persistWithRecovery(current, reviewed.data, 'rollback', true, reviewed);
        return summarizeBackup({ ...preview.backup, data: reviewed.data });
      },

      importBackup: async (json, confirmedDraft, syncMeta) => {
        const backup = parseBackup(json, get().aiSettings.selectedModelId);
        if (chatDeletionWrite) await chatDeletionWrite;
        // 覆盖训练数据时保留本机密钥与用户对 AI 的授权选择。
        const current = get();
        if (!useUserStore.persist.hasHydrated() || current.persistenceError || applyingBackup || workoutInputWrite || discardingWorkout || revisionWrite || manualWorkoutWrite || planEditorWrite || customExerciseWrite || planFileImportWrite || workoutEntryWrite) {
          throw new Error('训练数据暂不可覆盖，请稍候。');
        }
        if (current.pendingWorkoutSave) throw new Error('请先重试保存当前打卡，再覆盖本地数据。');
        if (pauseWrite || current.pendingWorkoutPauseSaveId) throw new Error('请先保存训练计时状态，再覆盖本地数据。');
        if (savingPlanDraftId) throw new Error('请先完成后续计划保存，再覆盖本地数据。');
        if (savingWorkoutCombination) throw new Error('请先完成训练组合保存，再覆盖本地数据。');
        if (current.activeWorkout !== (confirmedDraft ?? null)) {
          throw new Error('当前训练草稿尚未确认覆盖，或在确认后已变更。请重新确认并先导出需要保留的数据。');
        }
        const incoming = backup.data.activeWorkout;
        if (syncMeta && incoming && workoutLogForDraft(current.workoutLogs, incoming.id) && !workoutLogForDraft(backup.data.workoutLogs, incoming.id)) {
          throw new Error('远端草稿在本机已打卡，请改用合并同步以保留打卡记录。');
        }
        const workoutCombinationDeletions = mergeWorkoutCombinationDeletions(current.workoutCombinationDeletions, backup.data.workoutCombinationDeletions);
        const chatSessionDeletions = mergeChatSessionDeletions(current.chatSessionDeletions, backup.data.chatSessionDeletions);
        const imported = {
          ...backup.data,
          ...overwriteBodyWeightData(backup.data, current),
          chatSessionDeletions,
          chatSessions: retainChatSessions(redactAIChatHistory(backup.data.chatSessions, aiCredential.readKey()), chatSessionDeletions),
          customExercises: restoreCustomExerciseNotes(backup.data.customExercises, current.customExercises),
          workoutCombinations: retainWorkoutCombinations(backup.data.workoutCombinations, workoutCombinationDeletions),
          workoutCombinationDeletions,
          aiSettings: { ...current.aiSettings,
            selectedModelId: safeAIModelId(backup.data.aiSettings.selectedModelId, aiCredential.readKey(), current.aiSettings.selectedModelId),
          },
          ...(syncMeta ? { lastSyncedAt: syncMeta.now, lastRemoteModified: syncMeta.remoteModified ?? syncMeta.now } : {}),
        };
        await persistWithRecovery(current, imported, 'overwrite', true);
        return summarizeBackup({ ...backup, data: imported });
      },

      mergeRemoteBackup: async (config, fetchImpl, resolveDraft, options = {}) => {
        const before = get();
        if (!canMergeBackup(before)) throw new Error('请先完成当前保存，再同步备份。');
        const snapshot = partializeUserState(before);
        const now = new Date().toISOString();
        const { remote, merged: reviewed } = await applyMergeSync(snapshot, config, now, fetchImpl, {
          ...options, ...(resolveDraft ? { resolveDraft } : {}),
          isCurrent: (source) => {
            const current = get();
            return options.isCurrent?.(source) !== false && canMergeBackup(current) && current.backupRestoreRevision === before.backupRestoreRevision
              && current.chatSessionDeletions === before.chatSessionDeletions && current.bodyWeightRecords === before.bodyWeightRecords
              && current.bodyWeightDeletions === before.bodyWeightDeletions && syncDraftStillCurrent(snapshot, current, source);
          },
        });
        if (workoutWrite) await workoutWrite;
        if (pauseWrite?.promise) await pauseWrite.promise;
        if (revisionWrite) await revisionWrite;
        const pendingManual = pendingManualWorkoutWrite();
        if (pendingManual) await pendingManual;
        const pendingPlan = pendingPlanEditorWrite();
        if (pendingPlan) await pendingPlan;
        const pendingExercise = pendingCustomExerciseWrite();
        if (pendingExercise) await pendingExercise;
        const pendingImport = pendingPlanFileImportWrite();
        if (pendingImport) await pendingImport;
        const pendingEntry = pendingWorkoutEntryWrite();
        if (pendingEntry) await pendingEntry;
        if (workoutInputWrite?.promise) await workoutInputWrite.promise;
        if (chatDeletionWrite) await chatDeletionWrite;
        const latest = get();
        if (!canMergeBackup(latest) || latest.backupRestoreRevision !== before.backupRestoreRevision) {
          throw new Error('远端已更新，本机数据正在保存或已重新导入。请完成保存后重新预览合并。');
        }
        let merged: PersistedUserState;
        try {
          merged = mergeTopLevelFields(remote, latest, snapshot, projectBodyWeightWrites(reviewed, before, latest));
        } catch (error) {
          throw new Error(`远端已更新，本机尚未合并。${error instanceof Error ? error.message : '请重新预览。'}`);
        }
        let hasNewLocalChanges = latest !== before;
        const applied = {
          ...partializeUserState(merged),
          activeWorkout: syncDraftStillCurrent(snapshot, latest, remote) ? reviewed.activeWorkout : latest.activeWorkout,
          aiSettings: latest.aiSettings,
          lastSyncedAt: now,
          lastRemoteModified: now,
        };
        try {
          const changedDuringSave = await persistBackup(latest, applied, setTransient, false);
          hasNewLocalChanges ||= changedDuringSave;
        } catch {
          throw new Error('远端已更新，本机合并结果未能保存。已保留本机输入，请重新预览后重试。');
        }
        return { hasNewLocalChanges: hasNewLocalChanges || get().pendingChatDeletionIds.length > 0
          || get().chatSessionDeletions !== applied.chatSessionDeletions };
      },

      startWorkout: (planId, options) => {
        if (!useUserStore.persist.hasHydrated()) return { status: 'blocked', message: '训练数据仍在恢复，请稍后再试。' };
        if (applyingBackup || workoutInputWrite || discardingWorkout || workoutEntryWrite) return { status: 'blocked', message: '训练数据正在更新，请稍候。' };
        const state = get();
        const savedDraft = workoutDraftForEntry(state);
        if (options && (state.pendingWorkoutSave || state.activeWorkout !== options.discardDraft)) {
          return { status: 'blocked', message: '草稿已变化，请重新确认。' };
        }
        if (savedDraft && !options) return planId !== undefined && (savedDraft.source === 'free' || savedDraft.planId !== planId)
          ? { status: 'blocked', message: '已有其他训练草稿，请先继续或明确放弃。' }
          : { status: 'continued', draftId: savedDraft.id };
        const plan = findWorkoutPlan(state.plans, planId);
        if (!plan) return { status: 'blocked', message: '没有可用的训练计划。' };
        if (planEditorWrite?.id === plan.id) return { status: 'blocked', message: '该计划正在保存，请稍后再开始训练。' };
        const session = workoutSessionForPlan(plan);
        if (!session) return { status: 'blocked', message: '当前训练单元没有可用动作。' };
        const draft = createPlanWorkoutDraft(state, plan, session, new Date().toISOString(), createWorkoutTargetSnapshot(plan, session));
        set({ activeWorkout: draft, activePlanId: plan.id });
        return { status: 'started', draftId: draft.id };
      },

      startAdjustedWorkout: (preview) => {
        const appliedId = appliedAdjustments.get(preview);
        const state = get();
        if (appliedId) return Promise.resolve(state.activeWorkout?.id === appliedId
          ? { status: 'continued', draftId: appliedId }
          : { status: 'blocked', message: '这份调整已经应用，请重新预览。' });
        if (workoutEntryWrite?.preview === preview && workoutEntryWrite.promise) return workoutEntryWrite.promise;
        if (!useUserStore.persist.hasHydrated() || state.persistenceError || applyingBackup || workoutInputWrite || discardingWorkout || workoutEntryWrite
          || planEditorWrite || planFileImportWrite || savingPlanDraftId || customExerciseWrite) {
          return Promise.resolve({ status: 'blocked', message: '训练数据正在读取或保存，请稍后重试。' });
        }
        if (state.activeWorkout || state.pendingWorkoutSave) return Promise.resolve({ status: 'blocked', message: '已有训练草稿或待保存打卡，请先处理。' });
        if (!isTrainingAdjustmentCurrent(preview, state)) {
          return Promise.resolve({ status: 'blocked', message: '当前计划、训练偏好或场地已变化，请重新预览。' });
        }
        const draft = buildAdjustedWorkoutDraft(state, preview);
        if (!draft) return Promise.resolve({ status: 'blocked', message: '本次调整无法应用，请检查原计划动作并重新预览。' });

        return writeWorkoutEntry({ previous: null, preview, draft, staged: true }, setTransient,
          (latest) => isTrainingAdjustmentCurrent(preview, latest) ? undefined : '保存期间场地或训练资料已变化，请重新预览。');
      },

      startFreeWorkout: (options) => {
        if (!useUserStore.persist.hasHydrated()) return { status: 'blocked', message: '训练数据仍在恢复，请稍后再试。' };
        if (applyingBackup || workoutInputWrite || discardingWorkout || workoutEntryWrite) return { status: 'blocked', message: '训练数据正在更新，请稍候。' };
        const state = get();
        const savedDraft = workoutDraftForEntry(state);
        if (options && (state.pendingWorkoutSave || state.activeWorkout !== options.discardDraft)) {
          return { status: 'blocked', message: '草稿已变化，请重新确认。' };
        }
        if (savedDraft && !options) return savedDraft.source === 'plan'
          ? { status: 'blocked', message: '已有计划训练草稿，请先继续或明确放弃。' }
          : { status: 'continued', draftId: savedDraft.id };
        const draft = emptyFreeWorkout(new Date().toISOString());
        set({ activeWorkout: draft });
        return { status: 'started', draftId: draft.id };
      },

      startFreeWorkoutWithExercises: async (ids, expected) => {
        const result = await saveEntryExercises(null, ids, expected, setTransient, expected.completeOnboarding);
        return result.status === 'blocked' ? result : { status: 'started', draftId: result.draft.id };
      },
      startRepeatedFreeWorkout: async (preview, rows) => {
        const state = get();
        if (!useUserStore.persist.hasHydrated() || state.persistenceError || applyingBackup || workoutInputWrite || discardingWorkout
          || workoutEntryWrite || customExerciseWrite || planFileImportWrite || revisionWrite || pauseWrite) {
          return { status: 'blocked', message: state.persistenceError ?? '训练数据正在读取或保存，请稍后重试。' };
        }
        if (state.pendingWorkoutSave) return { status: 'blocked', message: '请先继续保存打卡。' };
        if (state.activeWorkout) return { status: 'blocked', message: '已有训练草稿，请先处理当前训练。' };
        const context = (latest: UserState) => ({
          history: selectWorkoutLogHistory(latest), profile: latest.profile, catalog: exerciseCatalog(latest.customExercises),
        });
        const now = new Date().toISOString();
        const baseId = emptyFreeWorkout(now).id;
        const usedIds = new Set(state.workoutLogs.map(({ sourceDraftId }) => sourceDraftId));
        let id = baseId;
        for (let suffix = 1; usedIds.has(id); suffix += 1) id = `${baseId}-${suffix}`;
        const next = createRepeatedWorkoutDraft(preview, rows, context(state), id, now);
        if (next.status === 'blocked') return next;
        const result = await writeWorkoutEntry({ previous: null, draft: next.draft, staged: true }, setTransient, (latest) => {
          if (!useUserStore.persist.hasHydrated() || latest.persistenceError) return '请先完成本机训练数据恢复。';
          if (latest.activeWorkout || latest.pendingWorkoutSave) return '已有训练草稿或待保存打卡，请先处理。';
          if (latest.pendingWorkoutLogRevisionId && latest.workoutLogRevisions.some((item) =>
            item.id === latest.pendingWorkoutLogRevisionId && item.logId === preview.logId)) return '原训练记录正在更正，请重新预览。';
          return repeatWorkoutIssue(preview, context(latest), new Date().toISOString());
        });
        if (result.status !== 'blocked') discardRepeatWorkout(preview);
        return result;
      },
      addWorkoutEntryExercise: (draft, id, expected) => saveEntryExercises(draft, [id], expected, setTransient),

      saveWorkoutCombination: async (logId, name, rows) => {
        const state = get();
        if (!useUserStore.persist.hasHydrated() || state.pendingWorkoutSave?.logId === logId) {
          return { status: 'blocked', message: '请先完成并保存这次打卡。' };
        }
        const title = name.trim();
        if (!title) return { status: 'blocked', message: '请输入组合名称。' };
        if (state.workoutCombinations.some((item) => workoutCombinationNameKey(item.name) === workoutCombinationNameKey(title))) {
          return { status: 'blocked', message: '已有同名的训练组合，请换一个名称。' };
        }
        const log = selectWorkoutLogHistory(state).byLog.get(logId)?.effective;
        const available = new Map(previewWorkoutCombination(log, exerciseCatalog(state.customExercises)).map(({ row, exerciseId, exerciseName, sets }) => [row, { exerciseId, exerciseName, sets }]));
        if (!rows.length || new Set(rows).size !== rows.length || rows.some((row) => !available.has(row))) {
          return { status: 'blocked', message: '请选择已打卡的自由训练动作。' };
        }
        const now = new Date().toISOString();
        const baseId = `combination-${now}-${Math.random().toString(36).slice(2, 8)}`;
        const usedIds = new Set([...state.workoutCombinations, ...state.workoutCombinationDeletions].map(({ id }) => id));
        let id = baseId;
        for (let suffix = 1; usedIds.has(id); suffix += 1) id = `${baseId}-${suffix}`;
        const combination = { id, name: title, updatedAt: now, exercises: rows.map((row) => available.get(row)!) };
        return writeWorkoutCombinations(state, {
          workoutCombinations: [...state.workoutCombinations, combination], workoutCombinationDeletions: state.workoutCombinationDeletions,
        }, combination);
      },

      renameWorkoutCombination: async (combination, name) => {
        const state = get();
        if (!useUserStore.persist.hasHydrated() || !state.workoutCombinations.includes(combination)) {
          return { status: 'blocked', message: '训练组合已变化，请重新打开。' };
        }
        const title = name.trim();
        if (!title) return { status: 'blocked', message: '请输入组合名称。' };
        if (title === combination.name) return { status: 'saved', combination };
        if (state.workoutCombinations.some((item) => item !== combination && workoutCombinationNameKey(item.name) === workoutCombinationNameKey(title))) {
          return { status: 'blocked', message: '已有同名的训练组合，请换一个名称。' };
        }
        const now = Date.now();
        const updated = { ...combination, name: title, updatedAt: new Date(Math.max(now, Date.parse(combination.updatedAt) + 1)).toISOString() };
        return writeWorkoutCombinations(state, {
          workoutCombinations: state.workoutCombinations.map((item) => item === combination ? updated : item),
          workoutCombinationDeletions: state.workoutCombinationDeletions,
        }, updated);
      },

      deleteWorkoutCombination: async (combination) => {
        const state = get();
        if (!useUserStore.persist.hasHydrated()) return { status: 'blocked', message: '训练数据仍在恢复，请稍后再试。' };
        if (state.workoutCombinationDeletions.some(({ id }) => id === combination.id)) return { status: 'saved' };
        if (!state.workoutCombinations.includes(combination)) return { status: 'blocked', message: '训练组合已变化，请重新打开。' };
        return writeWorkoutCombinations(state, {
          workoutCombinations: state.workoutCombinations.filter((item) => item !== combination),
          workoutCombinationDeletions: [...state.workoutCombinationDeletions, { id: combination.id, deletedAt: new Date().toISOString() }],
        });
      },

      startWorkoutCombination: (combination, replacements, options) => {
        const state = get();
        if (!useUserStore.persist.hasHydrated()) return { status: 'blocked', message: '训练数据仍在恢复，请稍后再试。' };
        if (applyingBackup || workoutInputWrite || discardingWorkout || workoutEntryWrite) return { status: 'blocked', message: '训练数据正在更新，请稍候。' };
        if (!state.workoutCombinations.includes(combination)) return { status: 'blocked', message: '训练组合已变化，请重新打开。' };
        if (state.pendingWorkoutSave) return { status: 'blocked', message: '请先继续保存打卡。' };
        if (options ? state.activeWorkout !== options.discardDraft : state.activeWorkout !== null) {
          return { status: 'blocked', message: '请先继续或明确放弃当前训练草稿。' };
        }
        const now = new Date().toISOString();
        const baseId = `wd-${now}-${Math.random().toString(36).slice(2, 8)}`;
        const usedIds = new Set(state.workoutLogs.map(({ sourceDraftId }) => sourceDraftId));
        usedIds.add(state.activeWorkout?.id);
        let id = baseId;
        for (let suffix = 1; usedIds.has(id); suffix += 1) id = `${baseId}-${suffix}`;
        const next = createWorkoutCombinationDraft(combination, replacements, state.profile, id, now, exerciseCatalog(state.customExercises));
        if (next.status === 'blocked') return next;
        set({ activeWorkout: next.draft });
        return { status: 'started', draftId: id };
      },

      applyWorkoutSetCommand: (command) =>
        changeActiveWorkout((draft) => {
          const state = get();
          const confirming = command.kind === 'confirm' || command.kind === 'confirm-side' || command.kind === 'finish-side';
          const exercise = confirming ? draft.exercises.find((item) => item.exerciseInstanceId === command.exerciseInstanceId) : undefined;
          const target = exercise && (exercise.restTargetSeconds ?? workoutPlanPrescription(state.plans, draft, exercise.planExerciseId)?.restSeconds);
          const catalog = command.kind === 'set-side-mode' ? exerciseCatalog(state.customExercises) : undefined;
          return applyWorkoutDraftSetCommand(draft, command, new Date().toISOString(), target, catalog);
        }),

      applyWorkoutSetReuse: (scope, proposal) =>
        changeActiveWorkout((draft) => applyWorkoutSetReuseToDraft(draft, scope, proposal, new Date().toISOString())),

      applyBarbellLoad: (scope, expectedSet, input, choice) =>
        changeActiveWorkout((draft) => applyBarbellLoadToDraft(draft, scope, expectedSet, input, choice, new Date().toISOString(), exerciseCatalog(get().customExercises))),

      applyWorkoutWarmups: (scope, expectedExercise, input) =>
        changeActiveWorkout((draft) => applyWorkoutWarmupsToDraft(draft, scope, expectedExercise, input, new Date().toISOString())),

      applyWorkoutTargetReference: (scope, proposed) =>
        changeActiveWorkout((draft) => {
          const exercise = draft.exercises.find(({ exerciseInstanceId }) => exerciseInstanceId === scope.exerciseInstanceId);
          const state = get();
          if (draft.source !== 'plan' || !exercise || !exercise.planExerciseId) return { status: 'blocked', message: '找不到当前训练的原计划动作。' };
          const plans = state.plans.filter(({ id }) => id === draft.planId);
          const plan = plans[0];
          const session = plan && workoutSessionForPlan(plan);
          const current = plan && session && createWorkoutTargetSnapshot(plan, session);
          const row = session?.exercises.find(({ id }) => id === exercise.planExerciseId);
          if (plans.length !== 1 || !plan || plan.archivedAt || plan.cycleNumber !== draft.cycleNumber || planEditorWrite?.id === plan.id
            || session?.id !== draft.planSessionId || !current || !draft.targetSnapshot || !sameWorkoutOriginalTargets(draft.targetSnapshot, current)
            || row?.exerciseId !== exercise.exerciseId
            || row.prescription.repMin !== exercise.prescriptionTargets?.repMin || row.prescription.repMax !== exercise.prescriptionTargets?.repMax) {
            return { status: 'blocked', message: '计划或本组目标已变化，请重新核对。' };
          }
          const history = selectWorkoutLogHistory(state);
          if (state.pendingWorkoutLogRevisionId || state.pendingWorkoutSave || state.pendingManualWorkoutSaveId
            || workoutLogForDraft(history.logs, draft.id)) {
            return { status: 'blocked', message: '记录正在保存或需要核对，暂时无法带入。' };
          }
          const rule = selectWorkoutTargetRule(useWorkoutTargetRules.getState(), {
            planId: plan.id, planSessionId: session.id, planExerciseId: row.id, exerciseId: row.exerciseId, prescription: row.prescription,
          });
          return applyWorkoutTargetToDraft(draft, scope, proposed, history.logs, rule, new Date().toISOString(), undefined, history.byLog);
        }),

      replaceWorkoutExercise: ({ draftId, exercise, exerciseId, transferRemaining = false, manual }) =>
        changeActiveWorkout((draft) => {
          if (draft.id !== draftId || !draft.exercises.includes(exercise)) {
            return { status: 'blocked', message: '动作或训练内容已变化，请重新选择。' };
          }
          const state = get();
          const { plans, profile } = state;
          const workoutLogs = selectEffectiveWorkoutLogs(state);
          const catalog = exerciseCatalog(state.customExercises);
          const eligibility = workoutReplacementEligibility({
            originalExerciseId: exercise.exerciseId, candidateExerciseId: exerciseId, profile,
            ...(draft.conditions ? { conditions: draft.conditions } : {}), ...(manual ? { manual } : {}),
          }, catalog);
          const candidate = catalog.selectableById.get(exerciseId);
          if (!eligibility.eligible || !candidate) return { status: 'blocked', message: eligibility.reason };
          const previous = latestWorkoutExerciseReferences(workoutLogs, [exerciseId], {
            before: draft.startedAt, excludeDraftId: draft.id,
          }).get(exerciseId);
          const prescription = workoutPlanPrescription(plans, draft, exercise.planExerciseId);
          const rest = exercise.restTargetSeconds ?? prescription?.restSeconds ?? DEFAULT_REST_TARGET_SECONDS;
          return replaceWorkoutDraftExercise(draft, exercise, candidate, {
            transferRemaining, previous, targets: exercise.prescriptionTargets ?? workoutPrescriptionTargets(prescription),
            restTargetSeconds: Number.isSafeInteger(rest) && rest >= 0 ? rest : DEFAULT_REST_TARGET_SECONDS,
          }, new Date().toISOString());
        }),

      addWorkoutExercise: (draftId, expectedExerciseSequence, exerciseId) =>
        changeActiveWorkout((draft) => {
          if (draft.id !== draftId || (draft.nextExerciseSequence ?? 0) !== expectedExerciseSequence) {
            return { status: 'blocked', message: '训练动作已变化，请重新打开动作清单。' };
          }
          const state = get();
          return addWorkoutPickerExercises(draft, [exerciseId], state.profile, new Date().toISOString(), exerciseCatalog(state.customExercises));
        }),

      addWorkoutExercises: (draftId, expectedExerciseSequence, exerciseIds) =>
        changeActiveWorkout((draft) => {
          if (draft.source !== 'free' || draft.id !== draftId || (draft.nextExerciseSequence ?? 0) !== expectedExerciseSequence) {
            return { status: 'blocked', message: '自由训练动作已变化，请重新打开动作清单。' };
          }
          const state = get();
          return addWorkoutPickerExercises(draft, exerciseIds, state.profile, new Date().toISOString(), exerciseCatalog(state.customExercises));
        }),

      moveWorkoutExercise: ({ draftId, exerciseInstanceId }) =>
        changeActiveWorkout((draft) => draft.id === draftId && draft.source === 'plan' ? moveWorkoutExerciseToEnd(draft, exerciseInstanceId, new Date().toISOString())
          : { status: 'blocked', message: '这份训练草稿已变化。' }),

      dissolveWorkoutSuperset: (draftId, exerciseInstanceId) =>
        changeActiveWorkout((draft) => draft.id === draftId ? dissolveWorkoutSuperset(draft, exerciseInstanceId, new Date().toISOString())
          : { status: 'blocked', message: '这份训练草稿已变化。' }),

      moveFreeWorkoutExercise: ({ draftId, exerciseInstanceId }, direction) =>
        changeActiveWorkout((draft) => draft.id === draftId ? moveUnstartedFreeWorkoutExercise(draft, exerciseInstanceId, direction, new Date().toISOString())
          : { status: 'blocked', message: '这份训练草稿已变化。' }),

      removeFreeWorkoutExercise: ({ draftId, exerciseInstanceId }) =>
        changeActiveWorkout((draft) => draft.id === draftId ? removeUnstartedFreeWorkoutExercise(draft, exerciseInstanceId, new Date().toISOString())
          : { status: 'blocked', message: '这份训练草稿已变化。' }),

      syncWorkoutPlan: async (preview, selections) => {
        const state = get();
        const draft = state.activeWorkout;
        const blocked = draft && workoutEditBlock(draft);
        if (blocked) return { status: 'blocked', message: blocked };
        if (draft?.source === 'plan' && planEditorWrite?.id === draft.planId) return { status: 'blocked', message: '该计划正在保存，请稍后再同步。' };
        if (!useUserStore.persist.hasHydrated() || draft?.source !== 'plan' || state.pendingWorkoutSave || workoutLogForDraft(state.workoutLogs, draft.id)) {
          return { status: 'blocked', message: '当前草稿不可同步。请查看训练状态。' };
        }
        if (savingPlanDraftId) return { status: 'blocked', message: '后续计划正在保存，请稍候。' };
        const plan = uniqueWorkoutPlan(state.plans, draft.planId);
        if (!plan) return { status: 'blocked', message: '无法唯一定位原计划，草稿已保留。' };
        const update = prepareWorkoutPlanSync(draft, plan, preview, selections, state.profile, new Date().toISOString(), exerciseCatalog(state.customExercises));
        if (update.status !== 'changed') return update;

        savingPlanDraftId = draft.id;
        try {
          await set({
            plans: state.plans.map((item) => item === plan ? update.plan : item),
            activeWorkout: { ...draft, syncedPlanExercises: update.syncedPlanExercises },
          });
          if (get().plans.find(({ id }) => id === plan.id) !== update.plan) {
            return { status: 'blocked', message: '保存期间计划有新修改。请关闭并重新预览。' };
          }
          return { status: 'saved' };
        } catch {
          const latest = get();
          const active = latest.activeWorkout;
          const rollback = active?.source === 'plan' && active.id === draft.id && active.syncedPlanExercises === update.syncedPlanExercises;
          const rollbackPlan = latest.plans.includes(update.plan);
          // 回退本次计划写入和同步标记，保留保存期间的其他训练输入和新计划状态。
          if (rollback || rollbackPlan) {
            const activeWorkout = rollback ? { ...active } : active;
            if (rollback && activeWorkout?.source === 'plan') {
              if (draft.syncedPlanExercises === undefined) delete activeWorkout.syncedPlanExercises;
              else activeWorkout.syncedPlanExercises = draft.syncedPlanExercises;
            }
            await Promise.resolve(set({
              ...(rollback ? { activeWorkout } : {}),
              ...(rollbackPlan ? { plans: latest.plans.map((item) => item === update.plan ? plan : item) } : {}),
            })).catch(() => undefined);
          }
          return { status: 'blocked', message: '后续计划尚未保存。训练输入已保留，请重试。' };
        } finally {
          savingPlanDraftId = null;
        }
      },

      updateWorkoutExercise: (planExerciseId, patch, scope) =>
        changeWorkoutExerciseFromControl(planExerciseId, scope, (draft, identity, _item, now) =>
          setWholeWorkoutDraftExerciseCompletion(draft, identity, patch.completed, now)),

      updateWorkoutSet: (planExerciseId, setId, patch, scope) =>
        changeWorkoutExerciseFromControl(planExerciseId, scope, (draft, identity, _item, now) =>
          applyWorkoutDraftSetCommand(draft, { ...identity, kind: 'edit', setId, patch }, now)),

      addWorkoutSet: (planExerciseId, type, scope) =>
        changeWorkoutExerciseFromControl(planExerciseId, scope, (draft, identity, { nextSetSequence }, now) => {
          const result = applyWorkoutDraftSetCommand(draft, { ...identity, kind: 'add', type, sequence: nextSetSequence }, now);
          if (draft.source === 'free' || type !== 'timed' || result.status !== 'changed') return result;
          // 保留旧打卡页添加计时组时预填的 30 秒，两步只写一次草稿。
          return applyWorkoutDraftSetCommand(result.draft, {
            ...identity, kind: 'edit', setId: workoutSetId(identity, nextSetSequence), patch: { durationSeconds: 30 },
          }, now);
        }),

      removeWorkoutSet: (planExerciseId, setId, scope, allowConfirmed = false) =>
        changeWorkoutExerciseFromControl(planExerciseId, scope, (draft, identity, _item, now) =>
          applyWorkoutDraftSetCommand(draft, { ...identity, kind: 'remove', setId, allowConfirmed }, now)),

      updateWorkoutNote: (planExerciseId, note, scope) => {
        changeWorkoutExerciseFromControl(planExerciseId, scope, (draft, _identity, item, now) => {
          const value = note?.trim() || undefined;
          if (value === item.note) return { status: 'unchanged', draft };
          const next = { ...item };
          if (value === undefined) delete next.note;
          else next.note = value;
          return { status: 'changed', draft: { ...draft, updatedAt: now, exercises: draft.exercises.map((row) => row === item ? next : row) } };
        });
      },

      setWorkoutPaused: (draft, paused) => writeWorkoutPause(draft, paused ? 'pause' : 'resume',
        () => setTransient({ pendingWorkoutPauseSaveId: draft.id })),
      retryWorkoutPauseSave: (draft) => writeWorkoutPause(draft, 'retry',
        () => setTransient({ pendingWorkoutPauseSaveId: draft.id })),

      startRestTimer: ({ scope, planExerciseId, targetSeconds, nowIso = new Date().toISOString() } = {}) => {
        const { activeWorkout: draft, plans } = get();
        if (!draft || workoutEditBlock(draft, nowIso) || (scope && scope.draftId !== draft.id)) return;
        const exercise = scope ? draft.exercises.find(({ exerciseInstanceId }) => exerciseInstanceId === scope.exerciseInstanceId)
          : planExerciseId === undefined ? undefined : draft.exercises.find((item) => item.planExerciseId === planExerciseId);
        if (((scope || planExerciseId !== undefined) && !exercise) || exercise?.finish === 'skipped') return;
        if (draft.rest && workoutRestOwner(draft) === exercise) return;
        const target = targetSeconds ?? exercise?.restTargetSeconds
          ?? workoutPlanPrescription(plans, draft, exercise?.planExerciseId)?.restSeconds ?? DEFAULT_REST_TARGET_SECONDS;
        const next = startWorkoutRest(draft, nowIso, target, exercise ? workoutRestIdentity(exercise) : {});
        if (next !== draft) set({ activeWorkout: next });
      },

      stopRestTimer: ({ restId, nowIso = new Date().toISOString() } = {}) => {
        const draft = get().activeWorkout;
        if (!draft?.rest || workoutEditBlock(draft, nowIso) || !Number.isFinite(Date.parse(nowIso)) || (restId !== undefined && restId !== draft.rest.id)) return;
        set({ activeWorkout: settleWorkoutRest(draft, nowIso) });
      },

      extendRestTimer: (seconds, restId, nowIso = new Date().toISOString()) => {
        const draft = get().activeWorkout;
        if (!draft?.rest || workoutEditBlock(draft, nowIso) || !Number.isSafeInteger(seconds) || seconds <= 0 || (restId !== undefined && restId !== draft.rest.id)) return;
        // 保持休息段的起点和整秒存储。过期后向上取整，避免下一次提醒少于所加秒数。
        const elapsedSeconds = Math.ceil((Date.parse(nowIso) - Date.parse(draft.rest.startedAt)) / 1000);
        const addedSeconds = Math.max(draft.rest.addedSeconds, elapsedSeconds - draft.rest.targetSeconds) + seconds;
        if (!Number.isSafeInteger(draft.rest.targetSeconds + addedSeconds)) return;
        set({ activeWorkout: { ...draft, updatedAt: nowIso, rest: { ...draft.rest, addedSeconds } } });
      },

      discardWorkout: async (draftId, confirmedDraft) => {
        const draft = get().activeWorkout;
        if (!draft || applyingBackup || workoutInputWrite || discardingWorkout || workoutEntryWrite || pauseWrite || (draftId !== undefined && draft.id !== draftId)
          || (confirmedDraft && confirmedDraft !== draft)) return false;
        discardingWorkout = true;
        try {
          await set({ activeWorkout: null });
          return true;
        } catch {
          if (get().activeWorkout === null) await Promise.resolve(set({ activeWorkout: draft })).catch(() => undefined);
          return false;
        } finally {
          discardingWorkout = false;
        }
      },

      setSyncMeta: async (lastSyncedAt, lastRemoteModified, combinationDeletions, chatDeletions, bodyWeights) => {
        if (chatDeletionWrite) await chatDeletionWrite;
        const makeMeta = (state: UserState) => {
          const chatSessionDeletions = mergeChatSessionDeletions(state.chatSessionDeletions, chatDeletions);
          const meta = { lastSyncedAt, lastRemoteModified, ...(chatDeletions?.length ? {
            chatSessionDeletions, chatSessions: retainChatSessions(state.chatSessions, chatSessionDeletions),
          } : {}) };
          if (!combinationDeletions?.length) return meta;
          const workoutCombinationDeletions = mergeWorkoutCombinationDeletions(state.workoutCombinationDeletions, combinationDeletions);
          return {
            ...meta, workoutCombinationDeletions,
            workoutCombinations: retainWorkoutCombinations(state.workoutCombinations, workoutCombinationDeletions),
          };
        };
        if (bodyWeights) {
          const state = get();
          if (!canMergeBackup(state)) throw new Error('训练数据正在保存，请重新读取两端。');
          const weights = projectBodyWeightWrites(bodyWeights.uploaded, bodyWeights.before, state);
          await persistBackup(state, { ...partializeUserState(state), ...makeMeta(state), ...weights }, setTransient, false);
        } else await set(makeMeta);
      },

      clearSyncMeta: () => set({ lastSyncedAt: null, lastRemoteModified: null }),

      unlockAchievement: (achievementId) =>
        set((state) => {
          if (state.achievements.some((item) => item.id === achievementId)) return state;
          return {
            achievements: [...state.achievements, { id: achievementId, unlockedAt: new Date().toISOString() }],
            achievementToastQueue: [...state.achievementToastQueue, achievementId],
          };
        }),

      clearAchievementToast: () => set({ achievementToastQueue: [] }),

      saveWorkoutLogRevision: async (request, expectedBefore) => {
        const current = get();
        if (!useUserStore.persist.hasHydrated() || current.persistenceError || applyingBackup || workoutInputWrite || current.pendingWorkoutSave || revisionWrite || manualWorkoutWrite) {
          return { status: 'blocked', message: '训练记录正在读取或保存，请稍后重试。' };
        }
        const view = selectWorkoutLogHistory(current).byLog.get(request.logId);
        if (expectedBefore && view?.effective !== expectedBefore && JSON.stringify(view?.effective) !== JSON.stringify(expectedBefore)) {
          return { status: 'blocked', message: '记录已变化，请重新查看更正预览。' };
        }
        const now = new Date().toISOString();
        const baseId = `wr-${now}-${Math.random().toString(36).slice(2, 8)}`;
        const ids = new Set(current.workoutLogRevisions.map(({ id }) => id));
        let id = baseId;
        for (let suffix = 1; ids.has(id); suffix += 1) id = `${baseId}-${suffix}`;
        const prepared = prepareWorkoutLogRevision(view, request, id, now);
        if (prepared.status === 'blocked') return prepared;
        const write = Promise.resolve().then(async (): Promise<WorkoutLogRevisionSaveResult> => {
          try {
            await set((state) => ({
              workoutLogRevisions: [...state.workoutLogRevisions, prepared.revision], pendingWorkoutLogRevisionId: id,
            }));
            setTransient({ pendingWorkoutLogRevisionId: null });
            return { status: 'saved', revisionId: id };
          } catch {
            // 只移除未保存的更正，保留此间发生的其他训练和编辑。
            await Promise.resolve(set((state) => ({ workoutLogRevisions: state.workoutLogRevisions.filter((entry) => entry !== prepared.revision), pendingWorkoutLogRevisionId: null }))).catch(() => undefined);
            return { status: 'blocked', message: '更正尚未保存，记录未更改。请重试。' };
          }
        });
        revisionWrite = write;
        try {
          return await write;
        } finally {
          if (revisionWrite === write) revisionWrite = null;
        }
      },

      saveManualWorkout: async (draft, expectedExistingIds = []) => {
        if (manualWorkoutWrite?.entryId === draft.entryId) return manualWorkoutWrite.promise;
        const state = get();
        if (!useUserStore.persist.hasHydrated() || state.persistenceError || applyingBackup || workoutInputWrite || state.pendingWorkoutSave || revisionWrite || manualWorkoutWrite) {
          return { status: 'blocked', message: '训练记录正在读取或保存，请稍后重试。' };
        }
        const saved = state.workoutLogs.find((log) => log.source === 'manual' && log.entryId === draft.entryId);
        if (saved) return { status: 'already-saved', logId: saved.id };
        const prepared = createManualWorkoutLog(draft, new Date());
        if (prepared.status === 'blocked') return prepared;
        const log = prepared.log;
        if (state.workoutLogs.some(({ id }) => id === log.id)) return { status: 'blocked', message: '补录编号发生冲突，请重新打开补录。' };
        const existingLogs = trainingLogsForDate(selectEffectiveWorkoutLogs(state), log.localDate);
        const existingIds = existingLogs.map(({ id }) => id).sort();
        const expectedIds = [...expectedExistingIds].sort();
        if (existingIds.length !== expectedIds.length || existingIds.some((id, index) => id !== expectedIds[index])) {
          return { status: 'conflict', existingLogs };
        }

        const promise = Promise.resolve().then(async (): Promise<ManualWorkoutSaveResult> => {
          try {
            await set((current) => ({ workoutLogs: [...current.workoutLogs, log], pendingManualWorkoutSaveId: log.id }));
            setTransient({ pendingManualWorkoutSaveId: null });
            return { status: 'saved', logId: log.id };
          } catch {
            // 补录失败只回退该事件，不改期间仍可编辑的实时训练草稿。
            await Promise.resolve(set((current) => ({ workoutLogs: current.workoutLogs.filter((item) => item !== log), pendingManualWorkoutSaveId: null }))).catch(() => undefined);
            return { status: 'blocked', message: '补录未能保存，输入已保留。请重试。' };
          }
        });
        const pending = { entryId: draft.entryId, promise };
        manualWorkoutWrite = pending;
        try {
          return await promise;
        } finally {
          if (manualWorkoutWrite === pending) manualWorkoutWrite = null;
        }
      },

      completeWorkout: async (options) => {
        if (applyingBackup) return { status: 'blocked', message: '正在应用备份，请稍候。' };
        if (manualWorkoutWrite) return { status: 'blocked', message: '正在保存补录，请稍后再打卡。' };
        if (!useUserStore.persist.hasHydrated()) return { status: 'blocked', message: '训练数据仍在恢复，请稍后再试。' };
        const state = get();
        const draft = state.activeWorkout;
        if (draft?.source === 'plan' && planEditorWrite?.id === draft.planId) return { status: 'blocked', message: '该计划正在保存，请稍后再打卡。' };
        const pending = state.pendingWorkoutSave;
        const draftId = options?.draftId ?? draft?.id ?? pending?.draft.id;
        if (draftId && draftId === savingPlanDraftId) return { status: 'blocked', message: '后续计划正在保存，请稍后再打卡。' };
        if (pending && draftId === pending.draft.id) {
          if (options?.reviewedDraft && options.reviewedDraft !== pending.draft) {
            return { status: 'blocked', message: '训练记录已变化，请重新查看打卡预览。' };
          }
          return workoutWrite ?? acknowledgeWorkoutSave(pending, set({ pendingWorkoutSave: pending }), () => setTransient({
            pendingWorkoutSave: null, workoutSummaryReceipt: pending.receipt ?? null,
          }));
        }
        const saved = draftId ? workoutLogForDraft(state.workoutLogs, draftId) : undefined;
        if (saved) return { status: 'already-completed', logId: saved.id };
        if (!draft || draft.id !== draftId) return { status: 'blocked', message: '这份训练草稿已不存在或已变更。' };
        const blocked = workoutEditBlock(draft);
        if (blocked) return { status: 'blocked', message: blocked };
        if (options?.reviewedDraft && options.reviewedDraft !== draft) {
          return { status: 'blocked', message: '训练记录已变化，请重新查看打卡预览。' };
        }
        const completionDraft = options?.reviewedDraft ? finishReviewedWorkoutDraft(draft) : draft;
        const projection = projectWorkoutDraftForCompletion(completionDraft);
        if (projection.unfinishedSideSetCount) return { status: 'blocked', message: '有分侧组尚未结束。请回到本组完成另一侧，或明确只按已做的一侧结束。' };
        if (projection.unfinishedWithConfirmed.length) return { status: 'blocked', message: '还有已确认部分组但未结束的动作，请先处理这些动作。' };
        if (!hasAtLeastOneCompleted(projection.exercises)) return { status: 'blocked', message: '至少需要完成一个动作才能打卡。' };
        const completedAt = new Date();
        const now = completedAt.toISOString();
        if (workoutClock(draft, now).clockReversed) return { status: 'blocked', message: WORKOUT_CLOCK_REVERSED_MESSAGE };
        const localDate = toLocalDateKey(completedAt);
        const settled = settleWorkoutRest(completionDraft, now);
        let log: WorkoutLog;
        let nextPlan: TrainingPlan | undefined;
        let receipt: WorkoutSummaryReceipt | undefined;
        if (settled.source === 'plan') {
          const plan = state.plans.find((item) => item.id === settled.planId);
          if (!plan || plan.archivedAt) return { status: 'blocked', message: '原计划已删除或归档，草稿已保留，可先导出备份。' };
          const session = plan.sessions[plan.currentSessionIndex];
          if (session?.id !== settled.planSessionId || plan.cycleNumber !== settled.cycleNumber || plan.sessions.length !== plan.splitCount) {
            return { status: 'blocked', message: '计划的下一练、周期或分化已变化，无法提交。草稿已保留。' };
          }
          const advance = advanceCycleIndex(plan.currentSessionIndex, plan.splitCount);
          log = createWorkoutLog(settled, plan, session, now, localDate, advance.completedCycle, projection.exercises);
          nextPlan = {
            ...plan, currentSessionIndex: advance.nextSessionIndex, cycleNumber: plan.cycleNumber + advance.nextCycleNumber,
            updatedAt: nextPlanUpdatedAt(plan.updatedAt, now),
          };
          const nextSession = nextPlan.sessions[nextPlan.currentSessionIndex];
          if (nextSession) receipt = {
            logId: log.id, log, nextSession: {
              id: nextSession.id, name: nextSession.name.trim() || `第 ${nextPlan.currentSessionIndex + 1} 练`,
              order: nextPlan.currentSessionIndex, cycleNumber: nextPlan.cycleNumber,
            },
          };
        } else {
          log = createFreeWorkoutLog(settled, now, localDate, projection.exercises);
        }
        const pendingSave = { draft, logId: log.id, ...(receipt ? { receipt } : {}) };
        // 打卡时顺带记录体重（可选）
        const weightRecord: BodyWeightRecord | null =
          options?.bodyWeightKg && Number.isFinite(options.bodyWeightKg) && options.bodyWeightKg > 0
            ? {
                id: `bw-${now}-${Math.random().toString(36).slice(2, 8)}`,
                weightKg: Math.round(options.bodyWeightKg * 10) / 10,
                localDate,
                recordedAt: now,
                source: 'workout',
              }
            : null;
        const persistence = set((current) => {
          const nextLogs = [...current.workoutLogs, log];
          // 完成打卡后从历史重算成就，首次满足的进入解锁与提示队列
          const newAchievements = checkAchievements(
            { workoutLogs: [...selectEffectiveWorkoutLogs(current), log], workoutSkips: current.workoutSkips, todayKey: localDate, nowIso: now },
            current.achievements,
          );
          return {
            workoutLogs: nextLogs,
            activeWorkout: null,
            pendingWorkoutSave: pendingSave,
            achievements: [...current.achievements, ...newAchievements],
            achievementToastQueue: newAchievements.length
              ? [...current.achievementToastQueue, ...newAchievements.map((item) => item.id)]
              : current.achievementToastQueue,
            bodyWeightRecords: weightRecord
              ? [...current.bodyWeightRecords, weightRecord]
              : current.bodyWeightRecords,
            ...(nextPlan ? { plans: current.plans.map((item) => item.id === nextPlan?.id ? nextPlan : item) } : {}),
          };
        });
        return acknowledgeWorkoutSave(pendingSave, persistence, () => setTransient({
          pendingWorkoutSave: null, workoutSummaryReceipt: pendingSave.receipt ?? null,
        }));
      },
    }),
    {
      name: USER_STATE_STORAGE_KEY,
      storage,
      partialize: (state) => {
        const snapshot = partializeUserState(state.pendingChatDeletionIds.length ? {
          ...state, chatSessionDeletions: mergeChatSessionDeletions(state.chatSessionDeletions, state.pendingChatDeletionIds),
        } : state);
        if (workoutEntryWrite?.staged && state.activeWorkout === workoutEntryWrite.previous) {
          snapshot.activeWorkout = workoutEntryWrite.draft;
          if (workoutEntryWrite.completeOnboarding) snapshot.onboardingCompleted = true;
        }
        return state.pendingPlanFileImport && planFileImportWrite
          ? { ...snapshot, ...appendPlanFileImport(snapshot, planFileImportWrite) }
          : snapshot;
      },
      version: USER_STATE_VERSION,
      skipHydration: true,
      // 存储读取已统一校验和迁移，仍由 Zustand 按旧外壳版本触发回写。
      migrate: (persisted) => persisted as PersistedUserState,
      onRehydrateStorage: () => (_state, error) => {
        if (error) aiCredential.deactivate();
        const message = error ? (error instanceof Error ? error.message : '无法恢复本地训练数据。')
          : storage.checkBrowserFreshness() ? null : USER_STATE_CHANGED_IN_ANOTHER_TAB;
        const current = getState();
        // 重新读取后，上一页未落盘的打卡回执或删除重试不能继续操作新快照。
        const recovered = !message && current.browserStorageConflict;
        setTransient({ persistenceError: message, dataWriteFailed: false, pendingWorkoutPauseSaveId: null,
          ...(recovered ? { browserStorageConflict: false, pendingWorkoutSave: null, workoutSummaryReceipt: null,
            pendingWorkoutLogRevisionId: null, pendingManualWorkoutSaveId: null, pendingChatDeletionIds: [], achievementToastQueue: [],
            backupRestoreRevision: current.backupRestoreRevision + 1 } : {}),
        });
      },
    },
  )(setTransient, getState, api);
};

export const useUserStore = create<UserState>()(initializeUserStore);

// 用户换用新凭据时，已有消息和模型名也可能恰好包含该值。
aiCredential.subscribe(() => {
  const key = aiCredential.readKey();
  if (!key || !useUserStore.persist.hasHydrated()) return;
  const { aiSettings, chatSessions } = useUserStore.getState();
  const safe = redactAIChatHistory(chatSessions, key);
  const selectedModelId = safeAIModelId(aiSettings.selectedModelId, key);
  if (safe !== chatSessions || selectedModelId !== aiSettings.selectedModelId) {
    useUserStore.setState({ chatSessions: safe, aiSettings: { ...aiSettings, selectedModelId } });
  } else if (applyingBackup) {
    // 新凭据也可能只出现在尚未发布的备份中。
    useUserStore.setState((state) => state);
  }
});

export {
    defaultProfile,
    migratePersistedState,
    partializeUserState,
    type PersistedUserState
} from './user-persistence';
