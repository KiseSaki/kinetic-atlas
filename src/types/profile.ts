import type { TrainingGoal } from './exercise';
import type { SplitCount } from './training';

export type ExperienceLevel = 'beginner' | 'intermediate' | 'advanced';

export interface UserProfile {
  goal: TrainingGoal;
  experience: ExperienceLevel;
  availableEquipment: string[];
  location: 'home' | 'gym' | 'outdoor';
  /** 用户偏好的每轮训练单元数量，取值 3–7，不绑定自然周 */
  preferredSplitCount: SplitCount;
  preferredBodyParts: string[];
  excludedEquipment: string[];
  avoidedPatterns: string[];
  /** 性别，用于 AI 生成计划时参考 */
  gender?: 'male' | 'female';
  /** 年龄，用于 AI 生成计划时参考 */
  age?: number;
  /** 身高（厘米），首次设置后基本不变，用于 BMI 计算 */
  heightCm?: number;
  /** 每次训练时长偏好（分钟），用于 AI 计划生成时控制动作数量 */
  preferredSessionDurationMin?: number;
}
