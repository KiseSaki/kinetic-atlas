import type { LocalDateKey } from './training';

/** 体重记录来源 */
export type WeightSource = 'manual' | 'workout' | 'onboarding';

export interface BodyWeightRecord {
  id: string;
  /** 体重（kg），保留一位小数 */
  weightKg: number;
  /** 本地日期键 YYYY-MM-DD */
  localDate: LocalDateKey;
  /** 记录时间（ISO） */
  recordedAt: string;
  /** 来源 */
  source: WeightSource;
}
