import type { NormalizedExercise } from './exercise';
import type { SplitCount } from './training';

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

/** AI 设置（API Key 仅存本地，不参与 WebDAV 同步；selectedModelId 可同步） */
export interface AISettings {
  /** 用户输入的 DeepSeek API Key，仅存本地 */
  apiKey: string;
  /** 是否已同意隐私条款 */
  consentAccepted: boolean;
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
