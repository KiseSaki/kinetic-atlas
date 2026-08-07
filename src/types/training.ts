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

export interface PlanSession {
  id: string;
  name: string;
  order: number;
  exercises: PlanExercise[];
  /** 减量/主动恢复训练单元标记，不影响周期推进规则。 */
  isDeload?: boolean;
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

/** 组类型：热身、正式、递减、计时；计数组只记录时长，不记录次数与重量。 */
export type WorkoutSetType = 'warmup' | 'working' | 'drop' | 'timed';

export interface WorkoutSet {
  id: string;
  type: WorkoutSetType;
  reps?: number;
  weightKg?: number;
  durationSeconds?: number;
}

/** 逐组编辑时允许修改的字段。 */
export type WorkoutSetPatch = Partial<Pick<WorkoutSet, 'reps' | 'weightKg' | 'durationSeconds' | 'type'>>;

export interface WorkoutExerciseResult {
  planExerciseId: string;
  exerciseId: string;
  chineseNameSnapshot: string;
  englishNameSnapshot: string;
  completed: boolean;
  /** 逐组记录；v1 升级后为权威数据，下面三个聚合字段由纯函数回算供兼容展示。 */
  sets?: WorkoutSet[];
  actualSets?: number;
  actualReps?: number;
  actualWeightKg?: number;
  note?: string;
}

export interface WorkoutDraft {
  id: string;
  planId: string;
  planSessionId: string;
  cycleNumber: number;
  startedAt: string;
  updatedAt: string;
  exercises: WorkoutExerciseResult[];
  /** 累计休息秒数；训练总时长由开始时间与当前时间推算，暂停休息不影响总时长。 */
  restSeconds?: number;
}

export interface WorkoutLog {
  id: string;
  sourceDraftId: string;
  planId: string;
  planNameSnapshot: string;
  planSessionId: string;
  sessionNameSnapshot: string;
  sessionOrderSnapshot: number;
  cycleNumber: number;
  localDate: LocalDateKey;
  startedAt: string;
  completedAt: string;
  exercises: WorkoutExerciseResult[];
  note?: string;
  completedCycle: boolean;
  /** 训练期间累计组间休息秒数。 */
  restSeconds?: number;
}
