import type { TrainingGoal } from './exercise';

export type ExperienceLevel = 'beginner' | 'intermediate' | 'advanced';

export interface UserProfile {
  goal: TrainingGoal;
  experience: ExperienceLevel;
  availableEquipment: string[];
  location: 'home' | 'gym' | 'outdoor';
  weeklyFrequency: number;
  preferredBodyParts: string[];
  excludedEquipment: string[];
  avoidedPatterns: string[];
  /** 性别，用于 AI 生成计划时参考 */
  gender?: 'male' | 'female';
  /** 年龄，用于 AI 生成计划时参考 */
  age?: number;
  /** 身高（厘米），首次设置后基本不变，用于 BMI 计算 */
  heightCm?: number;
  /** 每周可练天数，与 weeklyFrequency（推荐偏好）不同，用于 AI 计划生成 */
  availableDaysPerWeek?: number;
  /** 每次训练时长偏好（分钟），用于 AI 计划生成时控制动作数量 */
  preferredSessionDurationMin?: number;
}
