import type { ExerciseFacilityAvailability } from '@/services/exercise-facility-service';
import type { UserProfile } from './profile';

export type SplitCount = 3 | 4 | 5 | 6 | 7;
export type LocalDateKey = string;

export interface ExercisePrescription {
  sets: number;
  repMin?: number;
  repMax?: number;
  durationSeconds?: number;
  restSeconds?: number;
  note?: string;
}

export interface PlanExercise {
  id: string;
  exerciseId: string;
  order: number;
  prescription: ExercisePrescription;
}

export interface PlanSuperset {
  /** 按轮执行的计划动作行 ID，数组顺序即组内顺序。 */
  exerciseIds: string[];
  restSeconds: number;
}

export interface PlanSession {
  id: string;
  name: string;
  order: number;
  exercises: PlanExercise[];
  /** 减量/主动恢复训练单元标记，不影响周期推进规则。 */
  isDeload?: boolean;
  supersets?: PlanSuperset[];
}

export interface TrainingPlan {
  id: string;
  name: string;
  splitCount: SplitCount;
  sessions: PlanSession[];
  currentSessionIndex: number;
  cycleNumber: number;
  createdAt: string;
  updatedAt: string;
  /** 归档时间；归档计划不进入默认列表与首页，可随时恢复。 */
  archivedAt?: string;
  /** 可选训练提醒开关，与周期推进完全解耦，仅作轻量提示。 */
  reminderEnabled?: boolean;
}

export type PlanCreationInput = Pick<TrainingPlan, 'name' | 'splitCount'> & {
  sessions: Omit<PlanSession, 'id' | 'order'>[];
};

/** 手动跳过一次训练单元的记录，携带原因；与完成打卡不同，不生成训练日志。 */
export interface WorkoutSkip {
  id: string;
  planId: string;
  planNameSnapshot: string;
  planSessionId: string;
  sessionNameSnapshot: string;
  sessionOrderSnapshot: number;
  cycleNumber: number;
  localDate: LocalDateKey;
  reason: string;
  createdAt: string;
}

/** 组类型：热身、正式、递减、计时；计时组只记录时长，不记录次数与重量。 */
export type WorkoutSetType = 'warmup' | 'working' | 'drop' | 'timed';

/** 一组最多一个主观评分。未填写时省略。 */
export type WorkoutSetEffort = { unit: 'rpe' | 'rir'; value: number };

export type WorkoutSetSide = 'left' | 'right';
export interface WorkoutSetSideInput {
  reps?: number;
  weightKg?: number;
  confirmed?: true;
}
export interface WorkoutSetSplit {
  left: WorkoutSetSideInput;
  right: WorkoutSetSideInput;
  /** 只有明确按已做的一侧结束时才填写。 */
  endedWith?: WorkoutSetSide;
}
export interface WorkoutSetSideEdit {
  reps?: number | null;
  weightKg?: number | null;
}

export interface WorkoutSet {
  id: string;
  type: WorkoutSetType;
  reps?: number;
  weightKg?: number;
  durationSeconds?: number;
  effort?: WorkoutSetEffort;
  split?: WorkoutSetSplit;
}

/** 逐组编辑时允许修改的字段。 */
export type WorkoutSetPatch = Partial<Pick<WorkoutSet, 'reps' | 'weightKg' | 'durationSeconds' | 'type'>>;

/** 新逐组状态使用确认时间作为唯一完成依据。旧记录仍用动作级语义。 */
export interface WorkoutSetDraft extends WorkoutSet {
  confirmedAt?: string;
  /** 从组合带入的目标。首次实际改值或确认后清除。 */
  prefilledByCombination?: true;
  /** 只为迁移时已整项勾选的旧数据保留原完成语义，撤销后清除。 */
  confirmedFromLegacy?: true;
  /** 训练时记录原处方所属轮次，零起；热身组及已保存历史不带此字段。 */
  supersetRound?: number;
}

export interface WorkoutExerciseSetScope {
  draftId: string;
  exerciseInstanceId: string;
}

export interface WorkoutExerciseSetState extends WorkoutExerciseSetScope {
  sets: readonly WorkoutSetDraft[];
  plannedSetCount: number;
  /** 随草稿保存的单调序号，不随删组或重排回退。 */
  nextSetSequence: number;
  finish?: 'partial' | 'skipped';
}

/** 数值缺省表示不修改，显式传 null 清空。 */
export interface WorkoutSetEdit {
  type?: WorkoutSetType;
  reps?: number | null;
  weightKg?: number | null;
  durationSeconds?: number | null;
  effort?: WorkoutSetEffort | null;
}

export type WorkoutExerciseSetCommand = WorkoutExerciseSetScope & (
  | { kind: 'add'; type: WorkoutSetType; sequence: number }
  | { kind: 'edit'; setId: string; patch: WorkoutSetEdit }
  | { kind: 'confirm'; setId: string; confirmedAt: string; patch?: Omit<WorkoutSetEdit, 'type'> }
  | { kind: 'undo'; setId: string }
  | { kind: 'set-side-mode'; setId: string; enabled: boolean }
  | { kind: 'edit-side'; setId: string; side: WorkoutSetSide; patch: WorkoutSetSideEdit }
  | { kind: 'confirm-side'; setId: string; side: WorkoutSetSide; confirmedAt: string; patch?: WorkoutSetSideEdit }
  | { kind: 'finish-side'; setId: string; side: WorkoutSetSide; confirmedAt: string }
  | { kind: 'undo-side'; setId: string; side: WorkoutSetSide }
  | { kind: 'reopen-sides'; setId: string }
  | { kind: 'remove'; setId: string; allowConfirmed?: boolean }
  | { kind: 'reorder'; setIds: readonly string[] }
  | { kind: 'finish-partial' | 'skip' | 'reopen' }
);

export type WorkoutExerciseSource =
  | { kind: 'replacement'; originalExerciseId: string }
  | { kind: 'temporary' };

export type WorkoutPrescriptionTargets = Pick<ExercisePrescription, 'repMin' | 'repMax' | 'durationSeconds'>;

interface WorkoutExerciseIdentity {
  planExerciseId?: string;
  /** 缺省表示原计划动作。替换沿用最初计划行，临时动作没有计划行。 */
  source?: WorkoutExerciseSource;
  exerciseId: string;
  chineseNameSnapshot: string;
  englishNameSnapshot: string;
  note?: string;
}

export interface WorkoutLegacyAggregate {
  completed: boolean;
  actualSets?: number;
  actualReps?: number;
  actualWeightKg?: number;
}

export interface WorkoutExerciseResult extends WorkoutExerciseIdentity, WorkoutLegacyAggregate {
  exerciseInstanceId?: string;
  skipped?: true;
  /** 不带标记的历史继续按旧动作级完成语义读取。 */
  setModel?: 'confirmed' | 'manual';
  sets?: WorkoutSetDraft[];
  plannedSetCount?: number;
  /** 保留段的原组号上界高于该段组数时，区分原目标位与后来加的组。 */
  plannedSequenceLimit?: number;
}

export interface WorkoutDraftExercise extends WorkoutExerciseIdentity, Omit<WorkoutExerciseSetState, 'draftId'> {
  prescriptionTargets?: WorkoutPrescriptionTargets;
  /** 拆分后仍按初建序号识别原有处方组，组数本身只保留此行份额。 */
  plannedSequenceLimit?: number;
  /** 开始训练时保留的处方休息秒数，旧草稿可缺失。 */
  restTargetSeconds?: number;
  /** 仅无组明细的旧草稿携带汇总，避免编造原本不存在的组。 */
  legacyAggregate?: WorkoutLegacyAggregate;
}

/** 当前休息段，目标在开始时确定，延长量只影响该段。 */
export interface WorkoutRestSegment {
  id: string;
  startedAt: string;
  targetSeconds: number;
  addedSeconds: number;
  planExerciseId?: string;
  exerciseInstanceId?: string;
  /** 仅自动休息段关联到触发它的确认组。 */
  sourceSetId?: string;
}

interface WorkoutDraftData {
  id: string;
  startedAt: string;
  updatedAt: string;
  /** 只有用户明确暂停才有起点，当前暂停未计入累计毫秒。 */
  pausedAt?: string;
  pausedMs?: number;
  exercises: WorkoutDraftExercise[];
  /** 替换及临时动作使用单调序号，删除或重排不会回退。 */
  nextExerciseSequence?: number;
  /** 仅累计已结束的休息段。 */
  restSeconds?: number;
  rest?: WorkoutRestSegment;
}

export interface WorkoutTargetPrescriptionEvidence {
  /** null 表示开练时明确没有该目标；旧记录缺省的是整份处方证据。 */
  readonly repMin: number | null;
  readonly repMax: number | null;
  readonly durationSeconds: number | null;
  /** 原处方未填写时记录当时实际采用的默认秒数，0 表示关闭组间休息。 */
  readonly restSeconds: number;
}

export interface WorkoutTargetPrescriptionPair {
  readonly original: WorkoutTargetPrescriptionEvidence;
  /** 开练时明确省略该行，仍保留原处方。 */
  readonly target: WorkoutTargetPrescriptionEvidence | null;
}

export interface WorkoutTargetRow {
  planExerciseId: string;
  originalExerciseId: string;
  exerciseId: string;
  originalSets: number;
  targetSets: number;
  type: 'working' | 'timed';
  prescriptionEvidence?: WorkoutTargetPrescriptionPair;
}

/** 仅保存开练时可核对的目标。缺省表示旧记录没有足够证据。 */
export interface WorkoutTargetSnapshot {
  sessionIds: string[];
  isDeload: boolean;
  rows: WorkoutTargetRow[];
  /** 开练时的原行顺序与轮休。空数组表示开练时没有超级组，缺省表示旧记录未采集。 */
  supersets?: PlanSuperset[];
  /** 打卡时本次超级组布局已不同于开练。原处方保留供回查。 */
  supersetsChanged?: true;
}

/** 本次训练的无名条件。场地档案及其标识始终留在本机。 */
export interface WorkoutConditions {
  readonly location: UserProfile['location'];
  readonly equipment: readonly string[];
  readonly facilities: ExerciseFacilityAvailability;
}

export interface PlanWorkoutDraft extends WorkoutDraftData {
  source: 'plan';
  conditions?: WorkoutConditions;
  planId: string;
  planSessionId: string;
  cycleNumber: number;
  /** 本次训练的名称与顺序快照，旧草稿可能没有。 */
  planSnapshot?: { planName: string; sessionName: string; sessionOrder: number };
  targetSnapshot?: WorkoutTargetSnapshot;
  /** 只存本次已明确同步的行和实际动作，供后续预览核验。 */
  syncedPlanExercises?: { planExerciseId: string; exerciseId: string }[];
  /** 开练时的组内顺序及轮休快照，可在本次训练中解组。 */
  supersets?: PlanSuperset[];
}

export interface FreeWorkoutDraft extends WorkoutDraftData {
  source: 'free';
  conditions?: never;
}

export type WorkoutDraft = PlanWorkoutDraft | FreeWorkoutDraft;

export type WorkoutStartResult =
  | { status: 'started' | 'continued'; draftId: string }
  | { status: 'blocked'; message: string };

/** 明确确认放弃时传入当时看到的草稿，避免覆盖后来填写的数据。 */
export interface WorkoutStartOptions {
  discardDraft: WorkoutDraft;
}

export type WorkoutCompletionResult =
  | { status: 'completed' | 'already-completed'; logId: string }
  | { status: 'pending-save'; logId: string; message: string }
  | { status: 'blocked'; message: string };

interface WorkoutLogData {
  id: string;
  localDate: LocalDateKey;
  exercises: WorkoutExerciseResult[];
  note?: string;
}

interface TimedWorkoutLogData extends WorkoutLogData {
  startedAt: string;
  completedAt: string;
  /** 打卡前已结束的全部暂停，保留毫秒精度。 */
  pausedMs?: number;
  recordedAt?: never;
  entryId?: never;
  /** 训练期间累计组间休息秒数。 */
  restSeconds?: number;
}

export interface PlanWorkoutLog extends TimedWorkoutLogData {
  source: 'plan';
  /** 早期日志可能未保存草稿关联。 */
  sourceDraftId?: string;
  planId: string;
  planNameSnapshot: string;
  planSessionId: string;
  sessionNameSnapshot: string;
  sessionOrderSnapshot: number;
  cycleNumber: number;
  completedCycle: boolean;
  targetSnapshot?: WorkoutTargetSnapshot;
}

export interface FreeWorkoutLog extends TimedWorkoutLogData {
  source: 'free';
  sourceDraftId: string;
}

/** 补录只记录训练日及录入时刻，不推断发生时钟或训练持续时间。 */
export interface ManualWorkoutLog extends WorkoutLogData {
  source: 'manual';
  entryId: string;
  recordedAt: string;
  startedAt?: never;
  completedAt?: never;
  sourceDraftId?: never;
  restSeconds?: never;
  pausedMs?: never;
}

export type WorkoutLog = PlanWorkoutLog | FreeWorkoutLog | ManualWorkoutLog;

export interface ManualWorkoutDraft {
  entryId: string;
  localDate: LocalDateKey;
  exercises: WorkoutDraftExercise[];
  nextExerciseSequence: number;
}

export type ManualWorkoutSaveResult =
  | { status: 'saved' | 'already-saved'; logId: string }
  | { status: 'conflict'; existingLogs: WorkoutLog[] }
  | { status: 'blocked'; message: string };

export interface WorkoutLogSummaryCorrection {
  exerciseKey: string;
  weightKg?: number | null;
  reps?: number | null;
}

export interface WorkoutLogSetCorrection extends WorkoutLogSummaryCorrection {
  setId: string;
  durationSeconds?: number | null;
  effort?: WorkoutSetEffort | null;
  side?: WorkoutSetSide;
}

export interface WorkoutLogChanges {
  localDate?: LocalDateKey;
  /** 改日时捕获带偏移的当地完成时刻，其他设备按同一时刻归档。 */
  effectiveCompletedAt?: string;
  sets?: WorkoutLogSetCorrection[];
  summaries?: WorkoutLogSummaryCorrection[];
}

export interface WorkoutLogRevision {
  id: string;
  logId: string;
  parentId: string | null;
  createdAt: string;
  changes: WorkoutLogChanges;
  /** 决议保存所处理的头，并以 parentId 指定采纳的版本。 */
  resolves?: string[];
  /** 撤销追加显式反向修订，保留原更正。 */
  undoes?: string;
}

export interface QuarantinedWorkoutLogRevision {
  kind: 'quarantined';
  id: string;
  logId?: string;
  reason: 'invalid-shape' | 'invalid-patch';
}

export type WorkoutLogRevisionEntry = WorkoutLogRevision | QuarantinedWorkoutLogRevision;

export type WorkoutCombinationSet =
  | { type: 'timed'; durationSeconds: number; reps?: never }
  | { type: Exclude<WorkoutSetType, 'timed'>; reps: number; durationSeconds?: never };

export interface WorkoutCombinationExercise {
  exerciseId: string;
  exerciseName: string;
  sets: WorkoutCombinationSet[];
}

export interface WorkoutCombination {
  id: string;
  name: string;
  updatedAt: string;
  exercises: WorkoutCombinationExercise[];
}

export interface WorkoutCombinationDeletion {
  id: string;
  deletedAt: string;
}

export type WorkoutCombinationResult =
  | { status: 'saved'; combination?: WorkoutCombination }
  | { status: 'blocked'; message: string };
