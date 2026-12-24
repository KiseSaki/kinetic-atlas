import type { UserProfile } from '@/types/profile';
import { exerciseById, exercises } from '@/data';
import { redactAIChatHistory } from '@/services/ai-chat-privacy';
import { aiCredential } from '@/services/ai-credential';
import { redactAISecret } from '@/services/ai-secret';
import { mergeBodyWeightDeletions, readBodyWeightData, retainBodyWeightRecords } from '@/services/body-weight-sync-service';
import { calendarOpeningDate } from '@/services/calendar-service';
import { mergeChatSessionDeletions, retainChatSessions } from '@/services/chat-deletion-service';
import { normalizeCompareIds } from '@/services/compare-selection';
import { readCustomExercises } from '@/services/custom-exercise-service';
import { isExerciseFacilityAvailability } from '@/services/exercise-facility-service';
import {
  DEFAULT_REST_TARGET_SECONDS, GENERATED_WARMUP_SET_PREFIX, validateWorkoutSetForConfirmation,
  workoutExerciseInstanceId, workoutSetId, workoutSetSequence,
} from '@/services/training-cycle-service';
import { adjustedWorkoutExerciseId } from '@/services/workout-adjustment-service';
import { retainWorkoutCombinations, workoutCombinationExerciseInstanceId, workoutCombinationTarget } from '@/services/workout-combination-service';
import { mergeOriginalWorkoutLogs, repairLegacyWorkoutLogSetIds } from '@/services/workout-log-identity';
import { parseWorkoutLogRevisions } from '@/services/workout-log-revision-service';
import { isWorkoutSetEffort } from '@/services/workout-set-effort';
import { isCompletedWorkoutSetSplit, isWorkoutSetSplit, WORKOUT_SET_SIDES } from '@/services/workout-set-sides';
import { isPlanSupersets } from '@/services/workout-superset-service';
import type {
  ManualWorkoutLog, SplitCount, TrainingPlan, WorkoutCombination, WorkoutCombinationDeletion, WorkoutDraft, WorkoutDraftExercise, WorkoutExerciseResult,
  WorkoutLog, WorkoutLogRevisionEntry, WorkoutRestSegment, WorkoutSet, WorkoutSetDraft, WorkoutSkip,
} from '@/types/training';
import type { UnlockedAchievement } from '@/types/achievements';
import type { BodyWeightData } from '@/types/body-weight';
import type { CustomExercise } from '@/types/exercise';
import type { AIConsentDecisions, AISettings, ChatSession } from '@/types/ai';
import { AI_REQUEST_SCENARIOS, defaultAISettings, DEFAULT_DEEPSEEK_MODEL } from '@/types/ai';
import { equipmentTaxonomy } from '@/utils/labels';
import type { PersistStorage, StateStorage } from 'zustand/middleware';

export const USER_STATE_VERSION = 30;
export const USER_STATE_STORAGE_KEY = 'kinetic-atlas-user-v1';
export const USER_STATE_CHANGED_IN_ANOTHER_TAB = '另一标签页更新了训练数据。请重新读取后再操作。此页未保存的修改不会带入。';

const trainingEquipment = new Set([...Object.keys(equipmentTaxonomy), ...exercises.map(({ equipment }) => equipment)]);

/** 场地档案与调整草稿共用器械目录和设施约束，地点类型不代表任何设施已就绪。 */
export function trainingConditionsIssue(input: { location?: unknown; equipment?: unknown; facilities?: unknown }):
  { field: 'location' | 'equipment' | 'facilities'; message: string } | null {
  const { location, equipment, facilities } = input;
  if (location !== 'home' && location !== 'gym' && location !== 'outdoor') return { field: 'location', message: '请选择场地类型。' };
  if (!Array.isArray(equipment) || !equipment.length || new Set(equipment).size !== equipment.length
    || !equipment.every((item) => trainingEquipment.has(item))) {
    return { field: 'equipment', message: '请选择有效的可用器械，徒手训练可选自重。' };
  }
  if (!isExerciseFacilityAvailability(facilities)) return { field: 'facilities', message: '请核对设施，不能同时选有和没有。' };
  return null;
}

export const defaultProfile: UserProfile = {
  goal: 'hypertrophy',
  experience: 'beginner',
  availableEquipment: ['body weight', 'dumbbell'],
  location: 'home',
  preferredSplitCount: 3,
  preferredBodyParts: ['chest', 'back', 'upper legs'],
  excludedEquipment: [],
  avoidedPatterns: [],
};

export interface PersistedUserState extends BodyWeightData {
  favorites: string[];
  recentViewed: string[];
  recentSearches: string[];
  compareIds: string[];
  customExercises: CustomExercise[];
  profile: UserProfile;
  plans: TrainingPlan[];
  activePlanId: string | null;
  activeWorkout: WorkoutDraft | null;
  workoutLogs: WorkoutLog[];
  workoutLogRevisions: WorkoutLogRevisionEntry[];
  workoutSkips: WorkoutSkip[];
  workoutCombinations: WorkoutCombination[];
  workoutCombinationDeletions: WorkoutCombinationDeletion[];
  /** 上次成功同步的时间（ISO）；无同步历史时为 null。 */
  lastSyncedAt: string | null;
  /** 远程备份文件最后修改时间；用于与 lastSyncedAt 对比检测冲突。 */
  lastRemoteModified: string | null;
  /** 已解锁的训练成就；判定逻辑由 achievement-service 从历史重算。 */
  achievements: UnlockedAchievement[];
  /** 是否已完成首次引导；旧用户迁移后为 true，不触发引导。 */
  onboardingCompleted: boolean;
  /** AI 聊天会话列表，持久化保存。 */
  chatSessions: ChatSession[];
  chatSessionDeletions?: string[];
  /** AI 设置（API Key 仅存本地，不参与 WebDAV 同步）。 */
  aiSettings: AISettings;
}

const EMPTY_TRAINING_STATE = {
  plans: [],
  activePlanId: null,
  workoutSkips: [],
} as const;

/** 将旧 Profile 中的 weeklyFrequency / availableDaysPerWeek 迁移为 preferredSplitCount，并剔除旧字段。 */
function migrateProfile(raw: Record<string, unknown>): Partial<UserProfile> {
  const { weeklyFrequency, availableDaysPerWeek, preferredSplitCount: existing, ...rest } = raw;
  // 已有合法 preferredSplitCount 时保留并归一化，否则从旧字段迁移。
  if (typeof existing === 'number' && Number.isFinite(existing)) {
    return { ...(rest as Partial<UserProfile>), preferredSplitCount: normalizeSplitCount(existing) };
  }
  const legacy = availableDaysPerWeek ?? weeklyFrequency;
  const preferredSplitCount = typeof legacy === 'number' && Number.isFinite(legacy)
    ? normalizeSplitCount(legacy)
    : 3;
  return { ...(rest as Partial<UserProfile>), preferredSplitCount };
}

/** 将任意数值归一化到三至七分化，保证新状态始终为整数分化数。 */
function normalizeSplitCount(value: number): SplitCount {
  return Math.min(7, Math.max(3, Math.round(value))) as SplitCount;
}

export function safeAIModelId(value: unknown, apiKey: string, fallback = DEFAULT_DEEPSEEK_MODEL): string {
  for (const candidate of [value, fallback, DEFAULT_DEEPSEEK_MODEL]) {
    const model = typeof candidate === 'string' ? candidate.trim() : '';
    if (model && redactAISecret(model, apiKey) === model) return model;
  }
  return '';
}

function storedCredential(raw: unknown): string {
  const key = asRecord(raw)?.apiKey;
  return typeof key === 'string' ? key.trim() : '';
}

/** 旧版通用同意不能代替任何一个场景授权。普通设置只保留空凭据占位。 */
function migrateAISettings(raw: unknown, fallbackModelId?: string): AISettings {
  const source = asRecord(raw) ?? {};
  const base: AISettings = {
    ...defaultAISettings,
    apiKey: '',
    consentAccepted: typeof source.consentAccepted === 'boolean' ? source.consentAccepted : defaultAISettings.consentAccepted,
    enabled: typeof source.enabled === 'boolean' ? source.enabled : defaultAISettings.enabled,
    selectedModelId: safeAIModelId(source.selectedModelId, storedCredential(raw), fallbackModelId),
  };
  const rawDecisions = asRecord(source.sceneConsent);
  if (rawDecisions) {
    const decisions: AIConsentDecisions = {};
    for (const scenario of AI_REQUEST_SCENARIOS) {
      const decision = rawDecisions[scenario];
      if (typeof decision === 'boolean') decisions[scenario] = decision;
    }
    if (Object.keys(decisions).length) base.sceneConsent = decisions;
  }
  return base;
}

/** 文件自带值和运行期凭据只用于识别回显，不能由文件写入凭据模块。 */
export function sanitizedAIFields(raw: unknown, sessions: ChatSession[], additionalKey = '', fallbackModelId?: string) {
  if (!readableChats(sessions)) throw new Error('训练数据中的 chatSessions 字段格式无效。');
  const aiSettings = migrateAISettings(raw, fallbackModelId);
  let chatSessions = sessions;
  const keys = new Set([storedCredential(raw), additionalKey, aiCredential.readKey()]);
  for (const key of keys) {
    chatSessions = redactAIChatHistory(chatSessions, key);
    aiSettings.selectedModelId = safeAIModelId(aiSettings.selectedModelId, key, fallbackModelId);
  }
  return { aiSettings, chatSessions };
}

/** 只要求旧会话具备可脱敏的标题与消息正文，不强加新版元数据约束。 */
function readableChats(value: unknown): value is ChatSession[] {
  return Array.isArray(value) && value.every((session) => typeof session?.title === 'string' && Array.isArray(session.messages)
    && session.messages.every((message: unknown) => typeof asRecord(message)?.content === 'string'));
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function isCount(value: unknown, minimum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
}

function isWorkoutSet(value: unknown): value is WorkoutSet {
  const set = asRecord(value);
  return !!set && isId(set.id) && typeof set.type === 'string' && ['working', 'warmup', 'drop', 'timed'].includes(set.type)
    && (set.effort === undefined || isWorkoutSetEffort(set.effort))
    && (set.split === undefined || (set.type !== 'timed' && set.reps === undefined && set.weightKg === undefined
      && set.durationSeconds === undefined && isWorkoutSetSplit(set.split)));
}

function isWorkoutExercise(entry: unknown): entry is WorkoutExerciseResult {
  const exercise = asRecord(entry);
  if (!exercise || !hasValidExerciseSource(exercise) || !isId(exercise.exerciseId)) return false;
  return exercise.sets === undefined || (Array.isArray(exercise.sets) && exercise.sets.every(isWorkoutSet));
}

function hasValidExerciseSource(exercise: Record<string, unknown>): boolean {
  if (exercise.source === undefined) return isId(exercise.planExerciseId);
  const source = asRecord(exercise.source);
  if (source?.kind === 'temporary') return exercise.planExerciseId === undefined;
  return source?.kind === 'replacement' && isId(exercise.planExerciseId) && isId(source.originalExerciseId);
}

function hasValidPrescriptionTargets(value: unknown): boolean {
  if (value === undefined) return true;
  const targets = asRecord(value);
  return !!targets && ((targets.repMin === undefined && targets.repMax === undefined)
    || (isCount(targets.repMin, 1) && isCount(targets.repMax, 1) && targets.repMin <= targets.repMax))
    && (targets.durationSeconds === undefined || isCount(targets.durationSeconds, 1));
}

function isWorkoutTargetPrescriptionEvidence(value: unknown) {
  const prescription = asRecord(value);
  return !!prescription
    && Object.keys(prescription).every((key) => ['repMin', 'repMax', 'durationSeconds', 'restSeconds'].includes(key))
    && ((prescription.repMin === null && prescription.repMax === null)
      || (isCount(prescription.repMin, 1) && isCount(prescription.repMax, 1) && prescription.repMin <= prescription.repMax))
    && (prescription.durationSeconds === null || isCount(prescription.durationSeconds, 1))
    && (prescription.repMin !== null || prescription.durationSeconds !== null)
    && isCount(prescription.restSeconds, 0);
}

function hasValidTargetPrescriptionEvidence(value: unknown, scheduled: boolean, type: 'working' | 'timed') {
  if (value === undefined) return true;
  const evidence = asRecord(value);
  if (!evidence || Object.keys(evidence).some((key) => key !== 'original' && key !== 'target')
    || !isWorkoutTargetPrescriptionEvidence(evidence.original)
    || (scheduled ? !isWorkoutTargetPrescriptionEvidence(evidence.target) : evidence.target !== null)) return false;
  const applicable = asRecord(scheduled ? evidence.target : evidence.original)!;
  return (applicable.durationSeconds === null ? 'working' : 'timed') === type;
}

function isOptionalCount(value: unknown): boolean {
  // 已保存的旧预填行可能为零；确认是否有效仍按逐组规则判断。
  return value === undefined || (typeof value === 'number' && Number.isInteger(value) && value >= 0);
}

function isOptionalWeight(value: unknown): boolean {
  return value === undefined || (typeof value === 'number' && Number.isFinite(value) && value >= 0);
}

function hasValidSetValues({ reps, durationSeconds, weightKg }: WorkoutSet): boolean {
  return isOptionalCount(reps) && isOptionalCount(durationSeconds) && isOptionalWeight(weightKg);
}

function isDraftSet(value: unknown): value is WorkoutSetDraft {
  if (!isWorkoutSet(value) || !hasValidSetValues(value)) return false;
  const set: WorkoutSetDraft = value;
  if (set.split) {
    return set.prefilledByCombination === undefined && set.confirmedFromLegacy === undefined
      && (isCompletedWorkoutSetSplit(set.split) ? isTimestamp(set.confirmedAt) : set.confirmedAt === undefined);
  }
  if (set.prefilledByCombination !== undefined) {
    return set.prefilledByCombination === true && set.confirmedAt === undefined && set.confirmedFromLegacy === undefined
      && set.weightKg === undefined && !validateWorkoutSetForConfirmation(set);
  }
  if (set.confirmedFromLegacy === true) return isTimestamp(set.confirmedAt);
  return set.confirmedFromLegacy === undefined && (set.confirmedAt === undefined
    || (isTimestamp(set.confirmedAt) && !validateWorkoutSetForConfirmation(set)));
}

function isLegacyAggregate(value: unknown): boolean {
  const aggregate = asRecord(value);
  return !!aggregate && typeof aggregate.completed === 'boolean' && isOptionalCount(aggregate.actualSets)
    && isOptionalCount(aggregate.actualReps) && isOptionalWeight(aggregate.actualWeightKg);
}

function hasValidDraftSnapshots(exercise: Record<string, unknown>): boolean {
  return typeof exercise.chineseNameSnapshot === 'string' && typeof exercise.englishNameSnapshot === 'string'
    && (exercise.note === undefined || typeof exercise.note === 'string');
}

function migrateLegacyDraftExercise(value: unknown, draftId: string, index: number, confirmedAt: string): WorkoutDraftExercise {
  const exercise = asRecord(value);
  if (!exercise || !hasValidDraftSnapshots(exercise) || !isWorkoutExercise(value) || !isId(value.planExerciseId)
    || !isLegacyAggregate(value) || value.sets?.some((set) => set.split !== undefined || set.supersetRound !== undefined || !hasValidSetValues(set))) {
    throw new Error('进行中的训练草稿格式无效。');
  }
  const { sets = [], completed, actualSets, actualReps, actualWeightKg, ...snapshot } = value;
  const exerciseInstanceId = workoutExerciseInstanceId(value.planExerciseId, index);
  const legacyAggregate = !sets.length && (completed || actualSets !== undefined || actualReps !== undefined || actualWeightKg !== undefined)
    ? {
      completed,
      ...(actualSets === undefined ? {} : { actualSets }),
      ...(actualReps === undefined ? {} : { actualReps }),
      ...(actualWeightKg === undefined ? {} : { actualWeightKg }),
    }
    : undefined;
  return {
    ...snapshot,
    exerciseInstanceId,
    sets: sets.map(({ type, reps, weightKg, durationSeconds, effort }, sequence) => ({
      id: workoutSetId({ draftId, exerciseInstanceId }, sequence),
      type,
      ...(reps === undefined ? {} : { reps }),
      ...(weightKg === undefined ? {} : { weightKg }),
      ...(durationSeconds === undefined ? {} : { durationSeconds }),
      ...(effort === undefined ? {} : { effort }),
      ...(completed ? { confirmedAt, confirmedFromLegacy: true } : {}),
    })),
    plannedSetCount: sets.length,
    nextSetSequence: sets.length,
    ...(legacyAggregate === undefined ? {} : { legacyAggregate }),
  };
}

function isSetIdBeforeCursor(setId: string, draftId: string, exerciseInstanceId: string, nextSetSequence: number): boolean {
  const id = setId.startsWith(GENERATED_WARMUP_SET_PREFIX) ? setId.slice(GENERATED_WARMUP_SET_PREFIX.length) : setId;
  if (!id.startsWith('ws-[')) return true;
  try {
    const parts: unknown = JSON.parse(id.slice(3));
    return Array.isArray(parts) && parts.length === 3 && parts[0] === draftId && parts[1] === exerciseInstanceId
      && isCount(parts[2], 0) && parts[2] < nextSetSequence;
  } catch {
    return false;
  }
}

function validateDraftExercises(exercises: unknown[], draftId: string, nextExerciseSequence: number, allowCombinationRows: boolean): void {
  const exerciseIds = new Set<string>();
  const setIds = new Set<string>();
  for (const value of exercises) {
    const exercise = asRecord(value);
    if (!exercise || !hasValidExerciseSource(exercise) || !isId(exercise.exerciseId) || !hasValidDraftSnapshots(exercise)
      || !isId(exercise.exerciseInstanceId) || exerciseIds.has(exercise.exerciseInstanceId)
      || !isCount(exercise.plannedSetCount, 0) || !Array.isArray(exercise.sets)
      || !isCount(exercise.nextSetSequence, exercise.sets.length)
      || (exercise.finish !== undefined && exercise.finish !== 'partial' && exercise.finish !== 'skipped')
      || (exercise.restTargetSeconds !== undefined && !isCount(exercise.restTargetSeconds, 0))
      || !hasValidPrescriptionTargets(exercise.prescriptionTargets)
      || (exercise.plannedSequenceLimit !== undefined
        && (!isCount(exercise.plannedSequenceLimit, exercise.plannedSetCount) || exercise.plannedSequenceLimit > exercise.nextSetSequence))
      || (exercise.legacyAggregate !== undefined && !isLegacyAggregate(exercise.legacyAggregate))) {
      throw new Error('进行中的训练草稿格式无效。');
    }
    const { exerciseInstanceId, nextSetSequence } = exercise;
    const fromCombination = exerciseInstanceId.startsWith('combination-');
    if (exercise.source !== undefined || exerciseInstanceId.startsWith('adjusted-') || fromCombination) {
      const sequence = fromCombination ? Number(exerciseInstanceId.slice('combination-'.length, exerciseInstanceId.indexOf(':')))
        : Number(exerciseInstanceId.slice('adjusted-'.length));
      const expected = fromCombination ? workoutCombinationExerciseInstanceId(draftId, sequence) : adjustedWorkoutExerciseId(sequence);
      if (!isCount(sequence, 0) || sequence >= nextExerciseSequence || expected !== exerciseInstanceId || (fromCombination && !allowCombinationRows)) {
        throw new Error('训练草稿中的动作序号无效。');
      }
    }
    exerciseIds.add(exerciseInstanceId);
    for (const set of exercise.sets) {
      if (!isDraftSet(set) || (set.prefilledByCombination && !fromCombination)
        || setIds.has(set.id) || !isSetIdBeforeCursor(set.id, draftId, exerciseInstanceId, nextSetSequence)) {
        throw new Error('训练草稿中的组格式无效。');
      }
      setIds.add(set.id);
    }
  }
}

function validateWorkoutPlanMetadata(raw: Record<string, unknown>, exercises: WorkoutDraft['exercises']) {
  if (raw.planSnapshot !== undefined) {
    const snapshot = asRecord(raw.planSnapshot);
    if (!snapshot || !isId(snapshot.planName) || !isId(snapshot.sessionName) || !isCount(snapshot.sessionOrder, 0)) {
      throw new Error('训练草稿中的计划名称快照无效。');
    }
  }
  if (raw.syncedPlanExercises !== undefined) {
    const planIds = new Set(exercises.map(({ planExerciseId }) => planExerciseId));
    const checked = new Set<string>();
    if (!Array.isArray(raw.syncedPlanExercises) || !raw.syncedPlanExercises.every((value) => {
      const row = asRecord(value);
      if (!row || !isId(row.planExerciseId) || !isId(row.exerciseId)
        || checked.has(row.planExerciseId) || !planIds.has(row.planExerciseId)) return false;
      checked.add(row.planExerciseId);
      return true;
    })) throw new Error('训练草稿中的计划同步记录无效。');
  }
}

function persistedWorkoutSource(value: unknown, version: number): WorkoutDraft['source'] | undefined {
  if (value === 'plan' || (value === undefined && version < 16)) return 'plan';
  return value === 'free' && version >= 16 ? 'free' : undefined;
}

/** 只核对开练时留下的证据。原计划可以已编辑或删除，不能再用于补全历史。 */
function hasValidWorkoutTargets(
  raw: Record<string, unknown>, exercises: readonly (WorkoutDraftExercise | WorkoutExerciseResult)[],
  version: number, kind: 'draft' | 'log',
): boolean {
  const logged = kind === 'log';
  if (raw.targetSnapshot === undefined) return !logged || exercises.every(({ plannedSequenceLimit }) => plannedSequenceLimit === undefined);
  const snapshot = asRecord(raw.targetSnapshot);
  const order = logged ? raw.sessionOrderSnapshot : asRecord(raw.planSnapshot)?.sessionOrder;
  const draftId = logged ? raw.sourceDraftId : raw.id;
  if (version < 25 || raw.source !== 'plan' || !isId(draftId) || !isCount(order, 0)
    || !snapshot || typeof snapshot.isDeload !== 'boolean' || !Array.isArray(snapshot.sessionIds)
    || snapshot.sessionIds.length < 3 || snapshot.sessionIds.length > 7 || !snapshot.sessionIds.every(isId)
    || new Set(snapshot.sessionIds).size !== snapshot.sessionIds.length || snapshot.sessionIds[order] !== raw.planSessionId
    || !Array.isArray(snapshot.rows) || !snapshot.rows.length) return false;

  const rows = new Map<string, {
    originalExerciseId: string; exerciseId: string; instanceId: string; type: string;
    capacity: number; assigned: number; segments: number; missingCount: boolean;
  }>();
  let hasTargets = false;
  for (const [index, value] of snapshot.rows.entries()) {
    const row = asRecord(value);
    if (!row || !isId(row.planExerciseId) || rows.has(row.planExerciseId)
      || !isId(row.originalExerciseId) || !isId(row.exerciseId)
      || !isCount(row.originalSets, 1) || row.originalSets > 20 || !isCount(row.targetSets, 0) || row.targetSets > row.originalSets
      || (row.type !== 'working' && row.type !== 'timed')
       || !hasValidTargetPrescriptionEvidence(row.prescriptionEvidence, row.targetSets > 0, row.type)
      || (!row.targetSets && row.exerciseId !== row.originalExerciseId)) return false;
    if (row.targetSets) hasTargets = true;
    rows.set(row.planExerciseId, {
      originalExerciseId: row.originalExerciseId, exerciseId: row.exerciseId, type: row.type,
      instanceId: workoutExerciseInstanceId(row.planExerciseId, index),
      // 省略行仍可在草稿内恢复原组，开练目标依然为零。
      capacity: row.targetSets || row.originalSets, assigned: 0, segments: 0, missingCount: false,
    });
  }
  if (!hasTargets) return false;
  if (!isPlanSupersets(snapshot.supersets, [...rows.keys()])
    || (snapshot.supersetsChanged !== undefined && (!logged || snapshot.supersetsChanged !== true || snapshot.supersets === undefined))) return false;
  for (const exercise of exercises) {
    const { source, exerciseInstanceId, planExerciseId, plannedSetCount: count, plannedSequenceLimit: limit } = exercise;
    if (!isId(exerciseInstanceId) || (source && !/^adjusted-(0|[1-9]\d*)$/.test(exerciseInstanceId))) return false;
    if (source?.kind === 'temporary') {
      if ((count ?? 0) !== 0 || (logged ? limit !== undefined : (limit ?? 0) !== 0)) return false;
      continue;
    }
    const row = planExerciseId && rows.get(planExerciseId);
    if (!row || (source ? source.originalExerciseId !== row.originalExerciseId
      : exerciseInstanceId !== row.instanceId || exercise.exerciseId !== row.originalExerciseId || row.exerciseId !== row.originalExerciseId)) return false;
    row.segments += 1;
    if (logged && 'completed' in exercise && exercise.completed === false) {
      if (count !== undefined || limit !== undefined || exercise.sets !== undefined) return false;
      row.missingCount = true;
      continue;
    }
    if ((logged && (!('setModel' in exercise) || exercise.setModel !== 'confirmed')) || !isCount(count, 0) || count > row.capacity
      || (limit !== undefined && (!isCount(limit, logged ? count + 1 : count) || limit > row.capacity))
      || (!source && (limit ?? count) !== row.capacity)
      || (!logged && 'prescriptionTargets' in exercise && (exercise.prescriptionTargets?.durationSeconds !== undefined) !== (row.type === 'timed'))) return false;
    row.assigned += count;
    const sequences = new Set<number>();
    let planned = 0;
    for (const set of exercise.sets ?? []) {
      const sequence = workoutSetSequence({ draftId, exerciseInstanceId }, set.id);
      if (sequence === null || sequences.has(sequence)) return false;
      sequences.add(sequence);
      if (sequence < (limit ?? count)) planned += 1;
    }
    if (planned > count) return false;
  }
  // 日志未做段只保留动作身份，无从还原该段名额。其余各段之和必须与开练一致。
  return [...rows.values()].every(({ segments, assigned, capacity, missingCount }) =>
    segments > 0 && (missingCount ? assigned <= capacity : assigned === capacity));
}

export function readFormatVersion(value: unknown, latest: number, label: string): number {
  if (value === undefined) return 0;
  if (!isCount(value, 0)) throw new Error(`${label}版本标记无效。`);
  if (value > latest) throw new Error(`${label}来自较新版本，请使用支持版本 ${value} 的应用。`);
  return value;
}

function validateDraftSupersetRounds(draft: WorkoutDraft) {
  const supersets = draft.source === 'plan' ? draft.supersets : undefined;
  const sourceIds = draft.exercises.flatMap(({ planExerciseId }) => planExerciseId === undefined ? [] : [planExerciseId]);
  if (supersets !== undefined && !isPlanSupersets(supersets, sourceIds)) {
    throw new Error('训练草稿中的超级组引用或轮间休息无效。');
  }
  const roundsByExercise = new Map<string, Set<number>>();
  for (const { exerciseIds } of supersets ?? []) {
    for (const id of exerciseIds) roundsByExercise.set(id, new Set());
  }
  for (const { planExerciseId, sets } of draft.exercises) {
    const rounds = planExerciseId === undefined ? undefined : roundsByExercise.get(planExerciseId);
    for (const { type, supersetRound } of sets) {
      if (!rounds || type === 'warmup') {
        if (supersetRound !== undefined) throw new Error('训练草稿中的超级组轮次无效。');
      } else {
        if (!isCount(supersetRound, 0) || rounds.has(supersetRound)) throw new Error('训练草稿中的超级组轮次无效或重复。');
        rounds.add(supersetRound);
      }
    }
  }
}

function migrateDraft(value: unknown, legacyStartedAt: unknown, sourceVersion: number): WorkoutDraft | null {
  if (value == null) return null;
  const raw = asRecord(value);
  if (!raw || !isId(raw.id) || !isTimestamp(raw.startedAt) || !isTimestamp(raw.updatedAt) ||
    !Array.isArray(raw.exercises) ||
    (raw.nextExerciseSequence !== undefined && !isCount(raw.nextExerciseSequence, 0)) ||
    (raw.restSeconds !== undefined && !isCount(raw.restSeconds, 0))) {
    throw new Error('进行中的训练草稿格式无效。');
  }
  if (raw.pausedAt !== undefined || raw.pausedMs !== undefined) {
    const end = raw.pausedAt === undefined ? raw.updatedAt : raw.pausedAt;
    const paused = raw.pausedMs === undefined ? 0 : raw.pausedMs;
    if (sourceVersion < 26 || !isTimestamp(end) || !isCount(paused, 0)
      || Date.parse(end) > Date.parse(raw.updatedAt) || Date.parse(end) - Date.parse(raw.startedAt) < paused) {
      throw new Error('训练草稿的暂停时间无效。');
    }
  }
  const source = persistedWorkoutSource(raw.source, sourceVersion);
  if (raw.venue !== undefined || raw.venueId !== undefined || raw.venueName !== undefined) throw new Error('草稿不能包含本机场地档案。');
  if (raw.conditions !== undefined) {
    const conditions = asRecord(raw.conditions);
    if (sourceVersion < 27 || source !== 'plan' || !conditions
      || Object.keys(conditions).some((key) => !['location', 'equipment', 'facilities'].includes(key))
      || trainingConditionsIssue(conditions)) throw new Error('训练草稿的本次场地条件无效。');
  }
  if (!source || (source === 'plan'
    ? !isId(raw.planId) || !isId(raw.planSessionId) || !isCount(raw.cycleNumber, 1)
    : ['planId', 'planSessionId', 'cycleNumber', 'planSnapshot', 'syncedPlanExercises', 'supersets'].some((key) => raw[key] !== undefined))) {
    throw new Error('训练草稿的来源格式无效。');
  }
  const { id, updatedAt } = raw;
  const original = (raw.source === source ? raw : { ...raw, source }) as unknown as WorkoutDraft;
  if (sourceVersion >= 12) validateDraftExercises(raw.exercises, id, original.nextExerciseSequence ?? 0, sourceVersion >= 17 && source === 'free');
  const draft = sourceVersion < 12 && raw.exercises.length > 0
    ? { ...original, exercises: raw.exercises.map((exercise, index) => migrateLegacyDraftExercise(exercise, id, index, updatedAt)) }
    : original;
  if (!hasValidWorkoutTargets(raw, draft.exercises, sourceVersion, 'draft')) throw new Error('训练草稿的开练目标快照无效。');
  if (draft.source === 'plan') validateWorkoutPlanMetadata(raw, draft.exercises);
  else if (draft.exercises.some(({ planExerciseId, legacyAggregate }) => planExerciseId !== undefined || legacyAggregate !== undefined)) {
    throw new Error('自由训练动作的记录格式无效。');
  }
  validateDraftSupersetRounds(draft);
  if (raw.rest !== undefined) {
    const rest = asRecord(raw.rest);
    if (!rest || !isId(rest.id) || !isTimestamp(rest.startedAt) || !isCount(rest.targetSeconds, 1) ||
      (draft.pausedAt !== undefined && Date.parse(rest.startedAt) > Date.parse(draft.pausedAt)) ||
      !isCount(rest.addedSeconds, 0) || !Number.isSafeInteger(rest.targetSeconds + rest.addedSeconds)) {
      throw new Error('训练草稿中的休息段格式无效。');
    }
    const owners = draft.exercises.filter(({ exerciseInstanceId, planExerciseId }) => planExerciseId === rest.planExerciseId
      && (rest.exerciseInstanceId === undefined || exerciseInstanceId === rest.exerciseInstanceId));
    if ((rest.planExerciseId !== undefined || rest.exerciseInstanceId !== undefined) && !owners.length) {
      throw new Error('训练草稿中的休息段格式无效。');
    }
    if (rest.sourceSetId !== undefined && (!isId(rest.sourceSetId) || (rest.exerciseInstanceId === undefined && rest.planExerciseId === undefined)
      || !owners.some(({ sets }) => sets.some(({ id, confirmedAt, confirmedFromLegacy }) =>
        id === rest.sourceSetId && confirmedAt && !confirmedFromLegacy)))) {
      throw new Error('训练草稿中的休息来源组无效。');
    }
    return draft;
  }
  if (legacyStartedAt == null || draft.source === 'free') return draft;
  if (!isTimestamp(legacyStartedAt)) throw new Error('旧版训练草稿中的休息开始时间无效。');
  const rest: WorkoutRestSegment = {
    id: `rest-legacy-${draft.id}-${legacyStartedAt}`,
    startedAt: legacyStartedAt,
    targetSeconds: DEFAULT_REST_TARGET_SECONDS,
    addedSeconds: 0,
  };
  return { ...draft, rest };
}

function hasRecordedSplit(set: WorkoutSet): boolean {
  const { split } = set;
  return !split || (isCompletedWorkoutSetSplit(split) && WORKOUT_SET_SIDES.every((side) =>
    split[side].confirmed === true || Object.keys(split[side]).length === 0));
}

function isRecordedWorkoutExercise(value: unknown): value is WorkoutExerciseResult {
  if (!isWorkoutExercise(value) || value.sets?.some(({ supersetRound }) => supersetRound !== undefined)) return false;
  const exercise = asRecord(value)!;
  if ((exercise.exerciseInstanceId !== undefined && !isId(exercise.exerciseInstanceId))
    || (exercise.skipped !== undefined && (exercise.skipped !== true || exercise.completed !== false))) return false;
  if (exercise.setModel === undefined) return !value.sets?.some(({ split }) => split !== undefined);
  return exercise.setModel === 'confirmed' && isCount(exercise.plannedSetCount, 0) && value.completed === true
    && !!value.sets?.length && value.sets.every((set) => isDraftSet(set) && set.confirmedAt !== undefined && hasRecordedSplit(set))
    && new Set(value.sets.map(({ id }) => id)).size === value.sets.length;
}

function isManualWorkoutExercise(value: unknown): value is WorkoutExerciseResult {
  if (!isWorkoutExercise(value)) return false;
  const {
    source, exerciseInstanceId, chineseNameSnapshot, englishNameSnapshot, completed, skipped, setModel, sets,
    plannedSetCount, actualSets, actualReps, actualWeightKg,
  } = value;
  return source?.kind === 'temporary' && isId(exerciseInstanceId)
    && typeof chineseNameSnapshot === 'string' && typeof englishNameSnapshot === 'string'
    && completed === true && skipped === undefined && setModel === 'manual' && !!sets?.length
    && plannedSetCount === undefined && value.plannedSequenceLimit === undefined
    && actualSets === undefined && actualReps === undefined && actualWeightKg === undefined
    && sets.every((set) => set.confirmedAt === undefined && set.confirmedFromLegacy === undefined && set.prefilledByCombination === undefined
      && set.supersetRound === undefined
      && hasValidSetValues(set) && hasRecordedSplit(set) && !validateWorkoutSetForConfirmation(set))
    && new Set(sets.map(({ id }) => id)).size === sets.length;
}

function readManualWorkoutLog(log: Record<string, unknown>, sourceVersion: number): ManualWorkoutLog {
  if (sourceVersion < 19 || !isId(log.id) || !isId(log.entryId) || !isTimestamp(log.recordedAt)
    || typeof log.localDate !== 'string' || !calendarOpeningDate(log.localDate, '')
    || ['sourceDraftId', 'startedAt', 'completedAt', 'restSeconds', 'planId', 'planSessionId', 'cycleNumber', 'sessionOrderSnapshot', 'supersets',
      'planNameSnapshot', 'sessionNameSnapshot', 'completedCycle', 'targetSnapshot', 'pausedAt', 'pausedMs'].some((key) => log[key] !== undefined)
    || !Array.isArray(log.exercises) || !log.exercises.length || !log.exercises.every(isManualWorkoutExercise)
    || new Set(log.exercises.map(({ exerciseInstanceId }) => exerciseInstanceId)).size !== log.exercises.length) {
    throw new Error('补录训练记录的来源或实际成绩格式无效。');
  }
  return log as unknown as ManualWorkoutLog;
}

function readWorkoutLogs(value: unknown, sourceVersion: number): WorkoutLog[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('训练历史记录格式无效。');
  return value.map((entry) => {
    const log = asRecord(entry);
    if (log && ['conditions', 'venue', 'venueId', 'venueName'].some((key) => log[key] !== undefined)) {
      throw new Error('训练历史不能包含本次场地条件或档案。');
    }
    if (log?.source === 'manual') return readManualWorkoutLog(log, sourceVersion);
    if (!log || !isId(log.id) || !isTimestamp(log.startedAt) || !isTimestamp(log.completedAt)
      || !isId(log.localDate) || log.entryId !== undefined || log.recordedAt !== undefined || log.supersets !== undefined
      || !Array.isArray(log.exercises) || !log.exercises.every(isRecordedWorkoutExercise)
      || (log.restSeconds !== undefined && !isCount(log.restSeconds, 0))) throw new Error('训练历史记录格式无效。');
    if (log.pausedAt !== undefined || (log.pausedMs !== undefined && (sourceVersion < 26 || !isCount(log.pausedMs, 0)
      || log.pausedMs > Date.parse(log.completedAt) - Date.parse(log.startedAt)))) throw new Error('训练历史的暂停时间无效。');
    const instanceIds = log.exercises.map(({ exerciseInstanceId }) => exerciseInstanceId).filter((id) => id !== undefined);
    const source = persistedWorkoutSource(log.source, sourceVersion);
    if (!source || new Set(instanceIds).size !== instanceIds.length
      || (source === 'plan'
        ? !isId(log.planId) || !isId(log.planSessionId) || !isCount(log.cycleNumber, 1) || !isCount(log.sessionOrderSnapshot, 0)
          || typeof log.planNameSnapshot !== 'string' || typeof log.sessionNameSnapshot !== 'string' || typeof log.completedCycle !== 'boolean'
          || (log.sourceDraftId !== undefined && !isId(log.sourceDraftId))
        : !isId(log.sourceDraftId)
          || ['planId', 'planSessionId', 'cycleNumber', 'sessionOrderSnapshot', 'planNameSnapshot', 'sessionNameSnapshot', 'completedCycle']
            .some((key) => log[key] !== undefined)
          || !log.exercises.some(({ setModel }) => setModel === 'confirmed')
          || log.exercises.some(({ planExerciseId, completed, setModel }) => planExerciseId !== undefined || (completed && setModel !== 'confirmed')))) {
      throw new Error('训练历史的来源格式无效。');
    }
    if (!hasValidWorkoutTargets(log, log.exercises, sourceVersion, 'log')) throw new Error('训练历史的开练目标快照无效。');
    return (log.source === source ? log : { ...log, source }) as unknown as WorkoutLog;
  });
}

function readPlans(value: unknown): TrainingPlan[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((entry) => {
    const plan = asRecord(entry);
    return plan && isId(plan.id) && Array.isArray(plan.sessions) && plan.sessions.every((entry) => {
      const session = asRecord(entry);
      if (!session || !isId(session.id) || !Array.isArray(session.exercises)) return false;
      const exerciseIds: string[] = [];
      for (const entry of session.exercises) {
        const exercise = asRecord(entry);
        if (!exercise || !isId(exercise.id) || !isId(exercise.exerciseId) || !asRecord(exercise.prescription)) return false;
        exerciseIds.push(exercise.id);
      }
      return session.supersets === undefined || (new Set(exerciseIds).size === exerciseIds.length && isPlanSupersets(session.supersets, exerciseIds));
    });
  })) throw new Error('训练计划格式无效。');
  return value as TrainingPlan[];
}

function readWorkoutCombinations(value: unknown): WorkoutCombination[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('训练组合格式无效。');
  const ids = new Set<string>();
  return value.map((entry) => {
    const combination = asRecord(entry);
    if (!combination || !isId(combination.id) || ids.has(combination.id) || !isId(combination.name) || !isTimestamp(combination.updatedAt)
      || !Array.isArray(combination.exercises) || !combination.exercises.length) throw new Error('训练组合格式无效。');
    ids.add(combination.id);
    const exercises = combination.exercises.map((item) => {
      const exercise = asRecord(item);
      if (!exercise || !isId(exercise.exerciseId) || !isId(exercise.exerciseName)
        || !Array.isArray(exercise.sets) || !exercise.sets.length) throw new Error('训练组合中的动作格式无效。');
      const sets = exercise.sets.map((entry) => {
        const raw = asRecord(entry);
        const target = raw && workoutCombinationTarget(raw.type, raw.reps, raw.durationSeconds);
        if (!target) throw new Error('训练组合中的组目标无效。');
        return target;
      });
      return { exerciseId: exercise.exerciseId, exerciseName: exercise.exerciseName, sets };
    });
    return { id: combination.id, name: combination.name.trim(), updatedAt: combination.updatedAt, exercises };
  });
}

function readWorkoutCombinationDeletions(value: unknown): WorkoutCombinationDeletion[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('训练组合删除记录格式无效。');
  const ids = new Set<string>();
  return value.map((entry) => {
    const deleted = asRecord(entry);
    if (!deleted || !isId(deleted.id) || ids.has(deleted.id) || !isTimestamp(deleted.deletedAt)) {
      throw new Error('训练组合删除记录格式无效。');
    }
    ids.add(deleted.id);
    return { id: deleted.id, deletedAt: deleted.deletedAt };
  });
}

export function partializeUserState(state: PersistedUserState): PersistedUserState {
  const chatSessionDeletions = mergeChatSessionDeletions(state.chatSessionDeletions);
  const bodyWeightDeletions = mergeBodyWeightDeletions(state.bodyWeightDeletions);
  return {
    favorites: state.favorites,
    recentViewed: state.recentViewed,
    recentSearches: state.recentSearches,
    compareIds: state.compareIds,
    customExercises: state.customExercises,
    profile: { ...defaultProfile, ...migrateProfile(state.profile as unknown as Record<string, unknown>) } as UserProfile,
    plans: state.plans,
    activePlanId: state.activePlanId,
    activeWorkout: state.activeWorkout,
    workoutLogs: state.workoutLogs,
    workoutLogRevisions: state.workoutLogRevisions,
    workoutSkips: state.workoutSkips,
    workoutCombinations: state.workoutCombinations,
    workoutCombinationDeletions: state.workoutCombinationDeletions,
    lastSyncedAt: state.lastSyncedAt,
    lastRemoteModified: state.lastRemoteModified,
    achievements: state.achievements,
    bodyWeightRecords: retainBodyWeightRecords(state.bodyWeightRecords, bodyWeightDeletions),
    bodyWeightDeletions,
    onboardingCompleted: state.onboardingCompleted,
    ...sanitizedAIFields(state.aiSettings, retainChatSessions(state.chatSessions, chatSessionDeletions)),
    chatSessionDeletions,
  };
}

/** 将任意历史持久化数据迁移到当前版本，保留旧字段并初始化训练与同步字段。 */
export function migratePersistedState(persisted: unknown, version?: unknown, fallbackModelId?: string): PersistedUserState {
  const sourceVersion = readFormatVersion(version, USER_STATE_VERSION, '训练数据');
  const source = asRecord(persisted ?? {}) ?? {};
  if (sourceVersion >= 11 && (!('activeWorkout' in source) || !('workoutLogs' in source))) {
    throw new Error('训练数据缺少草稿或历史记录字段。');
  }
  for (const key of ['favorites', 'recentViewed', 'recentSearches', 'compareIds', 'workoutSkips', 'achievements', 'chatSessions']) {
    if (source[key] !== undefined && !Array.isArray(source[key])) throw new Error(`训练数据中的 ${key} 字段格式无效。`);
  }
  if (Array.isArray(source.achievements) && !source.achievements.every((item) => {
    const achievement = asRecord(item);
    return achievement && isId(achievement.id) && isTimestamp(achievement.unlockedAt);
  })) throw new Error('训练成就记录格式无效。');
  // 旧用户（无 onboardingCompleted 字段）标记为 true，不触发引导
  const isOldUser = source.onboardingCompleted === undefined;
  const rawProfile = typeof source.profile === 'object' && source.profile
    ? (source.profile as Record<string, unknown>)
    : {};
  const migratedProfile = migrateProfile(rawProfile);
  const workoutCombinationDeletions = readWorkoutCombinationDeletions(source.workoutCombinationDeletions);
  if (source.chatSessionDeletions !== undefined && (!Array.isArray(source.chatSessionDeletions)
    || !source.chatSessionDeletions.every(isId))) throw new Error('聊天删除记录格式无效。');
  const chatSessionDeletions = mergeChatSessionDeletions(source.chatSessionDeletions);
  const chat = sanitizedAIFields(source.aiSettings, Array.isArray(source.chatSessions) ? source.chatSessions : [], '', fallbackModelId);
  const { workoutLogs, workoutLogRevisions } = repairLegacyWorkoutLogSetIds(
    readWorkoutLogs(source.workoutLogs, sourceVersion), parseWorkoutLogRevisions(source.workoutLogRevisions),
  );
  const customExercises = readCustomExercises(source.customExercises);
  const customExerciseIds = new Set(customExercises.map(({ id }) => id));
  return {
    favorites: Array.isArray(source.favorites) ? (source.favorites as string[]) : [],
    recentViewed: Array.isArray(source.recentViewed) ? (source.recentViewed as string[]) : [],
    recentSearches: Array.isArray(source.recentSearches) ? (source.recentSearches as string[]) : [],
    compareIds: Array.isArray(source.compareIds) ? normalizeCompareIds(source.compareIds, (id) => exerciseById.has(id) || customExerciseIds.has(id)) : [],
    customExercises,
    profile: { ...defaultProfile, ...migratedProfile },
    plans: readPlans(source.plans),
    activePlanId: typeof source.activePlanId === 'string' ? (source.activePlanId as string) : EMPTY_TRAINING_STATE.activePlanId,
    activeWorkout: migrateDraft(source.activeWorkout, source.workoutRestStartedAt, sourceVersion),
    workoutLogs: mergeOriginalWorkoutLogs([], workoutLogs, workoutLogRevisions),
    workoutLogRevisions,
    workoutSkips: Array.isArray(source.workoutSkips) ? (source.workoutSkips as WorkoutSkip[]) : [...EMPTY_TRAINING_STATE.workoutSkips],
    workoutCombinations: retainWorkoutCombinations(readWorkoutCombinations(source.workoutCombinations), workoutCombinationDeletions),
    workoutCombinationDeletions,
    lastSyncedAt: typeof source.lastSyncedAt === 'string' ? (source.lastSyncedAt as string) : null,
    lastRemoteModified: typeof source.lastRemoteModified === 'string' ? (source.lastRemoteModified as string) : null,
    achievements: Array.isArray(source.achievements) ? (source.achievements as UnlockedAchievement[]) : [],
    ...readBodyWeightData(source.bodyWeightRecords, source.bodyWeightDeletions, sourceVersion),
    onboardingCompleted: isOldUser ? true : Boolean(source.onboardingCompleted),
    aiSettings: chat.aiSettings,
    chatSessions: retainChatSessions(chat.chatSessions, chatSessionDeletions),
    chatSessionDeletions,
  };
}

/** 只改已识别恢复副本中的凭据、模型和聊天回显，不升级副本中的训练结构。 */
export async function cleanCredentialCopies(
  storage: Pick<StateStorage, 'getItem' | 'setItem'> & { getAllKeys: () => Promise<readonly string[]> }, mainKey = '',
): Promise<string | null> {
  const prefix = USER_STATE_STORAGE_KEY + '-before-v';
  const incomplete = '旧恢复副本清理未完成，未能识别的原文已保留。请检查本机存储后重试。';
  if (typeof storage.getAllKeys !== 'function') return incomplete;
  const keys = await storage.getAllKeys();
  let warning: string | null = null;
  for (const name of keys) {
    if (!name.startsWith(prefix) || !/^\d+$/.test(name.slice(prefix.length))) continue;
    const raw = await storage.getItem(name);
    if (raw === null) continue;
    let envelope: Record<string, unknown> | null;
    try {
      envelope = asRecord(JSON.parse(raw));
      readFormatVersion(envelope?.version, USER_STATE_VERSION, '恢复副本');
    } catch {
      warning = incomplete;
      continue;
    }
    const state = asRecord(envelope?.state);
    const settings = asRecord(state?.aiSettings);
    if (!state || !['aiSettings', 'chatSessions', 'profile', 'workoutLogs', 'favorites', 'plans'].some((field) => field in state)
      || (state.aiSettings !== undefined && !settings)
      || (state.chatSessions !== undefined && !readableChats(state.chatSessions))
      || (settings?.apiKey !== undefined && typeof settings.apiKey !== 'string')) {
      warning = incomplete;
      continue;
    }
    const sessions = (state.chatSessions ?? []) as ChatSession[];
    const safe = sanitizedAIFields(settings, sessions, mainKey);
    const modelChanged = isId(settings?.selectedModelId) && settings.selectedModelId.trim() !== safe.aiSettings.selectedModelId;
    if (!settings?.apiKey && !modelChanged && sessions === safe.chatSessions) continue;
    if (settings?.apiKey) settings.apiKey = '';
    if (settings && modelChanged) settings.selectedModelId = safe.aiSettings.selectedModelId;
    if (sessions !== safe.chatSessions) state.chatSessions = safe.chatSessions;
    await storage.setItem(name, JSON.stringify(envelope));
  }
  return warning;
}

/** 暂存本机输入。仅约定操作提供 workoutTrial，显式传 undefined 表示清除。 */
export interface LocalWorkoutInputWrite {
  workoutTrial?: unknown;
  draft?: WorkoutDraft;
  previousDraft: WorkoutDraft | null;
  outcome?: 'saved' | 'failed';
}

/** 备份提交前，本机继续显示原状态。排队写入按首笔结果选择是否应用备份。 */
export interface LocalBackupWrite {
  project: () => PersistedUserState;
  recovery?: {
    prepare: (previous: string | null) => Promise<void>;
    verify: () => void;
    confirm: () => Promise<void>;
    discard: () => Promise<void>;
  };
  outcome?: 'saved' | 'failed';
}

interface BrowserMainStorage {
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  lock?: (write: () => void | Promise<void>) => Promise<void>;
  ensureRecoveryCopy?: (name: string, value: string) => Promise<void>;
  onConflict: () => void;
}

/** 先校验并迁移读取结果。恢复失败时保留原始字节，不用空初值覆盖。 */
export function createUserStateStorage(
  storage: StateStorage, observeWrite?: (saved: boolean) => void,
  restoreLocalCredential?: (legacy: string | undefined, mainKey: string) => Promise<void>,
  local?: { restoreTrial: (raw: unknown) => void; pending: () => LocalWorkoutInputWrite | null; backup?: () => LocalBackupWrite | null },
  browser?: BrowserMainStorage,
): PersistStorage<PersistedUserState> & { checkBrowserFreshness: () => boolean; committedMain: () => string | null | undefined } {
  let localTrial: unknown;
  let canWrite = false;
  let readGeneration = 0;
  let migrationWritePending = false;
  let failedMigrationGeneration: number | null = null;
  let writes = Promise.resolve();
  let browserRaw: string | null | undefined;
  let nativeRaw: string | null | undefined;
  let browserConflict = false;

  const checkBrowserFreshness = () => {
    if (browser && !browserConflict && browserRaw !== undefined && browser.storage.getItem(USER_STATE_STORAGE_KEY) !== browserRaw) {
      browserConflict = true;
      canWrite = false;
      browser.onConflict();
    }
    return !browserConflict;
  };

  async function writeWithRecovery(
    recovery: NonNullable<LocalBackupWrite['recovery']>, read: () => string | null | Promise<string | null>, commit: () => unknown,
  ) {
    try {
      await recovery.prepare(await read());
      recovery.verify();
      await commit();
    } catch (error) {
      await recovery.discard();
      throw error;
    }
    await recovery.confirm();
  }

  function writeBrowserMain(value: string | null, current?: () => boolean, recovery?: LocalBackupWrite['recovery']) {
    if (!browser) return;
    const verify = () => {
      if ((current && !current()) || browserRaw === undefined) throw new Error('请先完成本地训练数据读取。');
      if (!checkBrowserFreshness()) throw new Error(USER_STATE_CHANGED_IN_ANOTHER_TAB);
    };
    const commit = () => {
      verify();
      if (value === null) browser.storage.removeItem(USER_STATE_STORAGE_KEY);
      else browser.storage.setItem(USER_STATE_STORAGE_KEY, value);
      browserRaw = value;
    };
    // 同源锁覆盖恢复点和主键提交。无锁时，写前再同步核对主键。
    const write = () => {
      if (!recovery) return commit();
      verify();
      return writeWithRecovery(recovery, () => browserRaw ?? null, commit);
    };
    return browser.lock ? browser.lock(write) : write();
  }

  return {
    checkBrowserFreshness,
    committedMain: () => browser ? browserRaw : nativeRaw,
    async getItem(name) {
      const generation = ++readGeneration;
      canWrite = false;
      migrationWritePending = false;
      await writes;
      const browserMain = name === USER_STATE_STORAGE_KEY && browser;
      const raw = browserMain ? browserMain.storage.getItem(name) : await storage.getItem(name);
      let committed = raw;
      if (browserMain && generation === readGeneration) {
        // 已持有非空主键却突然读不到时，不能让 Zustand 保留旧内存再写回。
        if (raw === null && (browserConflict || typeof browserRaw === 'string')) {
          throw new Error('浏览器中的训练数据已被清除或无法读取。此页已锁定，请核对存储后重新读取。');
        }
        browserRaw = raw;
        browserConflict = false;
      }
      if (raw === null) {
        if (name === USER_STATE_STORAGE_KEY && generation === readGeneration) await restoreLocalCredential?.(undefined, '');
        if (name === USER_STATE_STORAGE_KEY && generation === readGeneration) {
          if (browserMain && !checkBrowserFreshness()) throw new Error(USER_STATE_CHANGED_IN_ANOTHER_TAB);
          localTrial = undefined;
          local?.restoreTrial(undefined);
          if (!browserMain) nativeRaw = null;
        }
        if (generation === readGeneration) canWrite = true;
        return null;
      }
      let envelope: Record<string, unknown> | null;
      try {
        envelope = asRecord(JSON.parse(raw));
      } catch {
        throw new Error('本地训练数据格式无效。');
      }
      if (!envelope || !asRecord(envelope.state)) throw new Error('本地训练数据格式无效。');
      const legacy = asRecord(envelope.state)!;
      const state = migratePersistedState(legacy, envelope.version);
      const version = typeof envelope.version === 'number' ? envelope.version : 0;
      const key = storedCredential(legacy.aiSettings);
      if (name === USER_STATE_STORAGE_KEY && generation === readGeneration && restoreLocalCredential) {
        await restoreLocalCredential(version < 28 && key ? key : undefined, key);
        // 原生冷启动现在才有已核对的有效值，补清理该值的历史回显。
        Object.assign(state, sanitizedAIFields(state.aiSettings, state.chatSessions));
      }
      if (version !== USER_STATE_VERSION) {
        const recoveryKey = `${name}-before-v${USER_STATE_VERSION}`;
        const recoveryValue = () => JSON.stringify({ version, state: {
          ...state,
          activeWorkout: legacy.activeWorkout ?? null,
          workoutLogs: legacy.workoutLogs ?? [],
          workoutLogRevisions: legacy.workoutLogRevisions === undefined ? undefined : state.workoutLogRevisions,
          customExercises: legacy.customExercises === undefined ? undefined : state.customExercises,
          workoutCombinations: legacy.workoutCombinations,
          workoutCombinationDeletions: legacy.workoutCombinationDeletions,
          chatSessionDeletions: legacy.chatSessionDeletions,
          bodyWeightRecords: legacy.bodyWeightRecords,
          bodyWeightDeletions: legacy.bodyWeightDeletions,
          workoutRestStartedAt: legacy.workoutRestStartedAt ?? null,
          aiSettings: { ...state.aiSettings, apiKey: '' },
        } });
        try {
          if (browserMain && browserMain.ensureRecoveryCopy) {
            if (generation === readGeneration) await browserMain.ensureRecoveryCopy(recoveryKey, recoveryValue());
          } else if (generation === readGeneration && await storage.getItem(recoveryKey) === null && generation === readGeneration) {
            await storage.setItem(recoveryKey, recoveryValue());
          }
        } catch {
          throw new Error('无法保存升级前的恢复副本，原训练数据已保留。');
        }
      } else if (generation === readGeneration && (asRecord(legacy.aiSettings)?.apiKey
        || (Array.isArray(legacy.chatSessions) && legacy.chatSessions !== state.chatSessions)
        || (typeof asRecord(legacy.aiSettings)?.selectedModelId === 'string'
          && asRecord(legacy.aiSettings)?.selectedModelId !== state.aiSettings.selectedModelId))) {
        // 当前版本若夹带旧值，Zustand 不会触发迁移回写，必须在开放写入前清掉它。
        try {
          const cleaned = JSON.stringify({ version, state, workoutTrial: envelope.workoutTrial });
          if (browserMain) await writeBrowserMain(cleaned, () => generation === readGeneration);
          else await storage.setItem(name, cleaned);
          committed = cleaned;
        } catch {
          if (browserConflict) throw new Error(USER_STATE_CHANGED_IN_ANOTHER_TAB);
          throw new Error('无法清理本机凭据，原训练数据已保留。请重试恢复。');
        }
      }
      if (generation === readGeneration) {
        if (browserMain && !checkBrowserFreshness()) throw new Error(USER_STATE_CHANGED_IN_ANOTHER_TAB);
        if (name === USER_STATE_STORAGE_KEY) {
          if (!browserMain) nativeRaw = committed;
          localTrial = envelope.workoutTrial;
          local?.restoreTrial(localTrial);
        }
        canWrite = true;
        migrationWritePending = version !== USER_STATE_VERSION;
      }
      return { state, version };
    },
    setItem(name, value) {
      if (!canWrite) {
        const rejected = Promise.reject(new Error(browserConflict ? USER_STATE_CHANGED_IN_ANOTHER_TAB : '无法保存本地训练数据，请先完成恢复。'));
        void rejected.catch(() => undefined);
        return rejected;
      }
      const generation = readGeneration;
      const migrationWrite = migrationWritePending;
      migrationWritePending = false;
      const main = name === USER_STATE_STORAGE_KEY;
      const pending = main ? local?.pending() : undefined;
      const backup = main ? local?.backup?.() : undefined;
      const workoutTrial = pending && 'workoutTrial' in pending ? pending.workoutTrial : main ? localTrial : undefined;
      let snapshot: string | undefined;
      let staged: string | undefined;
      try {
        const state = value.state.aiSettings.apiKey
          ? { ...value.state, ...sanitizedAIFields(value.state.aiSettings, value.state.chatSessions) }
          : value.state;
        snapshot = JSON.stringify({
          version: value.version, state: pending?.draft ? { ...state, activeWorkout: pending.draft } : state, workoutTrial,
        });
        if (backup) staged = JSON.stringify({ version: value.version, state: partializeUserState(backup.project()), workoutTrial });
      } catch {
        // 序列化失败仍走同一个写入任务与重试提示。
      }
      const write = writes.then(async () => {
        // 同一次恢复中，升级回写失败时，已经排队的保存也不能覆盖旧数据。
        if (failedMigrationGeneration === generation) throw new Error('无法保存本地训练数据。');
        const recovery = !backup?.outcome ? backup?.recovery : undefined;
        try {
          // 主写失败后，后续收藏、体重等写入只能提交各自原始的本机快照。
          if (backup && backup.outcome !== 'failed') snapshot = staged;
          if (snapshot === undefined) throw new Error('无法序列化本地训练数据。');
          // 队首输入写入失败时，只撤回后续快照中的暂存部分，其他字段仍按原顺序保存。
          if (pending?.outcome === 'failed') {
            const previous = JSON.parse(snapshot);
            previous.workoutTrial = localTrial;
            if (pending.draft) previous.state.activeWorkout = pending.previousDraft;
            snapshot = JSON.stringify(previous);
          }
          if (main && browser) await writeBrowserMain(snapshot, recovery ? () => generation === readGeneration : undefined, recovery);
          else if (recovery) await writeWithRecovery(recovery, () => storage.getItem(name), () => storage.setItem(name, snapshot!));
          else await storage.setItem(name, snapshot);
          if (main && !browser && generation === readGeneration) nativeRaw = snapshot;
          if (backup && !backup.outcome) backup.outcome = 'saved';
          if (pending && !pending.outcome) {
            pending.outcome = 'saved';
            localTrial = workoutTrial;
          }
        } catch (error) {
          if (backup && !backup.outcome) backup.outcome = 'failed';
          if (pending && !pending.outcome) pending.outcome = 'failed';
          if (migrationWrite) {
            failedMigrationGeneration = generation;
            if (generation === readGeneration) canWrite = false;
          }
          if (recovery && !browserConflict) throw error;
          throw new Error(browserConflict ? USER_STATE_CHANGED_IN_ANOTHER_TAB : '无法保存本地训练数据。');
        }
      });
      // 观察与调用方使用同一个任务，保留 await 的拒绝结果，并处理同步交互忽略的 Promise。
      writes = write.then(
        () => { if (generation === readGeneration) observeWrite?.(true); },
        () => { if (generation === readGeneration) observeWrite?.(false); },
      );
      return write;
    },
    removeItem(name) {
      if (!canWrite) return;
      if (name !== USER_STATE_STORAGE_KEY) return storage.removeItem(name);
      if (!browser) return Promise.resolve(storage.removeItem(name)).then(() => { nativeRaw = null; });
      const removed = writes.then(() => writeBrowserMain(null));
      writes = removed.then(() => undefined, () => undefined);
      return removed;
    },
  };
}
