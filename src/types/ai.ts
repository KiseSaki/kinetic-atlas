import type { NormalizedExercise } from './exercise';
import type { SplitCount, WorkoutLog, WorkoutSetSide, WorkoutSetType } from './training';

/** 聊天消息角色 */
export type ChatRole = 'user' | 'assistant' | 'system';

/** 单条聊天消息 */
export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  timestamp: string;
}

/** 聊天会话，包含消息列表 */
export interface ChatSession {
  id: string;
  title: string;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

/** AI 生成的计划中单个动作的描述 */
export interface AIGeneratedPlanExercise {
  exerciseName: string;
  sets: number;
  repMin?: number;
  repMax?: number;
  durationSeconds?: number;
  restSeconds?: number;
  note?: string;
}

/** AI 生成的计划中单个训练单元 */
export interface AIGeneratedPlanSession {
  name: string;
  exercises: AIGeneratedPlanExercise[];
}

/** AI 生成的完整计划结构（解析后尚未匹配到动作库） */
export interface AIGeneratedPlan {
  name: string;
  splitCount: SplitCount;
  sessions: AIGeneratedPlanSession[];
}

/** 动作匹配结果 */
export interface ExerciseMatchResult {
  exerciseId: string | null;
  exerciseName: string;
  matched: boolean;
  confidence: 'exact' | 'fuzzy' | 'none';
  normalizedName: NormalizedExercise | null;
}

/** AI 生成计划的预览结果（匹配后） */
export interface AIGeneratedPlanPreview {
  plan: AIGeneratedPlan;
  /** 按训练单元分组的匹配结果，外层数组对应 sessions，内层数组对应 exercises */
  matches: ExerciseMatchResult[][];
  unmatchedCount: number;
  warnings: string[];
}

export const AI_REQUEST_SCENARIOS = ['chat', 'plan', 'analysis'] as const;
export type AIRequestScenario = typeof AI_REQUEST_SCENARIOS[number];
export type AIConsentDecisions = Partial<Record<AIRequestScenario, boolean>>;

export type AIWorkoutScenario = Exclude<AIRequestScenario, 'plan'>;

export interface AIWorkoutRange {
  selectedCount: number;
  includedCount: number;
  detailCount: number;
  summaryCount: number;
  omittedCount: number;
  from?: string;
  to?: string;
  sources: Record<WorkoutLog['source'], number>;
  truncated: boolean;
}

/** 只用于本机勾选和点回记录。标题、时刻和序号不进入模型上下文。 */
export interface AIWorkoutChoice {
  id: string;
  localDate: string;
  source: WorkoutLog['source'];
  name: string;
  timeLabel: string;
  ordinal?: number;
  effectiveSets: number | null;
  knownEffectiveSets?: number;
  timedSeconds: number;
  volumeKg: number | null;
  volumeComplete: boolean;
  totalsLabel: string;
  actionSummaries: readonly string[];
}

export interface AIWorkoutReviewCycles {
  currentLogIds: readonly string[];
  previousLogIds: readonly string[];
}

interface AIWorkoutCycleTotals {
  sessions: readonly number[];
  effectiveSets: number | null;
  timedSeconds: number;
  volumeKg: number | null;
  volumeComplete: boolean;
}

export interface AIWorkoutCycleComparison {
  current: AIWorkoutCycleTotals;
  previous: AIWorkoutCycleTotals;
  groupsComparable: boolean;
  volumeComparable: boolean;
  timedComparable: boolean;
  groupsChangePercent?: number;
  volumeChangePercent?: number;
}

export interface AIWorkoutEvidence {
  rows: readonly (AIWorkoutChoice & { detailed: boolean })[];
  unitComparison?: {
    currentLogId: string;
    previousLogId: string;
    groupsComparable: boolean;
    volumeComparable: boolean;
    timedComparable: boolean;
    currentTimedSeconds: number;
    previousTimedSeconds: number;
    reason?: string;
    groupsChangePercent?: number;
    volumeChangePercent?: number;
  };
  cycleComparison?: AIWorkoutCycleComparison;
  sampleHighs: readonly { logId: string; name: string; weightKg: number; reps: number }[];
}

export interface AIWorkoutPreviewRange extends AIWorkoutRange {
  /** 本机选择与结果依据，禁止将此对象当作发送范围序列化。 */
  includedLogIds: readonly string[];
  detailedLogIds: readonly string[];
  evidence: AIWorkoutEvidence;
}

export interface AIWorkoutTotals {
  effectiveSets: number | null;
  knownEffectiveSets?: number;
  volumeKg: number | null;
  /** 为假时，容量只包含可核实的部分。 */
  volumeComplete: boolean;
  timedSeconds?: number;
}

export interface AIWorkoutGroup {
  type: WorkoutSetType;
  reps?: number;
  weightKg?: number;
  durationSeconds?: number;
  sides?: { side: WorkoutSetSide; reps: number; weightKg?: number }[];
  endedWith?: WorkoutSetSide;
}

export interface AIWorkoutExercise extends AIWorkoutTotals {
  /** 内置动作使用公开 ID。自定义动作使用本次发送内的临时别名。 */
  action: string;
  name: string;
  groups?: AIWorkoutGroup[];
  omittedGroups?: number;
  legacy?: { reps?: number; weightKg?: number };
}

export interface AIWorkoutSnapshot extends AIWorkoutTotals {
  /** 本次发送内的顺序编号，用以区别同日多场。 */
  session: number;
  localDate: string;
  source: WorkoutLog['source'];
  completedActions: number;
  timedSeconds: number;
  exercises?: AIWorkoutExercise[];
  omittedActions?: number;
}

interface AIWorkoutComparability {
  /** 组数与容量均可比时为真。 */
  comparable: boolean;
  groupsComparable: boolean;
  volumeComparable: boolean;
  timedComparable: boolean;
}

export interface AIWorkoutContext {
  range: AIWorkoutRange;
  workouts: AIWorkoutSnapshot[];
  cycleComparison?: AIWorkoutCycleComparison;
  comparison?: {
    currentSession: number;
    previousUnit?: AIWorkoutComparability & {
      session: number;
      groupsChangePercent?: number;
      volumeChangePercent?: number;
    };
    actions: (AIWorkoutComparability & {
      action: string;
      previousSession: number;
      current: AIWorkoutTotals;
      previous: AIWorkoutTotals;
    })[];
  };
  /** 样本内较早场次到较晚场次的最高值变化，不代表完整历史个人纪录。 */
  records?: {
    session: number;
    action: string;
    metric: 'weight' | 'reps-at-weight' | 'set-volume';
    previous: number;
    value: number;
    weightKg: number;
    reps: number;
    side?: WorkoutSetSide;
  }[];
}

/** 模型选择可随备份恢复，授权仅限本机。 */
export interface AISettings {
  /** 普通状态固定为空，仅在运行期发起请求时注入有效凭据。 */
  apiKey: string;
  /** 旧版通用同意记录，仅用于兼容读取。 */
  consentAccepted: boolean;
  /** 本机对各发送场景的决定，缺项表示尚未选择。 */
  sceneConsent?: AIConsentDecisions;
  /** 是否启用 AI 功能（用户可手动关闭） */
  enabled: boolean;
  /** 用户选择的全局默认 DeepSeek 模型 ID */
  selectedModelId: string;
}

/** 旧用户迁移时使用的默认模型 */
export const DEFAULT_DEEPSEEK_MODEL = 'deepseek-v4-flash';

/** 默认 AI 设置 */
export const defaultAISettings: AISettings = {
  apiKey: '',
  consentAccepted: false,
  enabled: true,
  selectedModelId: DEFAULT_DEEPSEEK_MODEL,
};

/** DeepSeek /models 接口返回的单个模型信息 */
export interface DeepSeekModelInfo {
  id: string;
  object: 'model';
  ownedBy: string;
}
