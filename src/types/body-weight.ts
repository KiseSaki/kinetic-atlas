import type { LocalDateKey } from './training';

/** 体重记录来源 */
export type WeightSource = 'manual' | 'workout' | 'onboarding';

export interface BodyWeightRevision {
  id: string;
  /** 这次更正已包含或明确替代的旧版本。 */
  supersedes: string[];
}

export interface BodyWeightRecord {
  id: string;
  /** 体重（kg），保留一位小数 */
  weightKg: number;
  /** 本地日期键 YYYY-MM-DD */
  localDate: LocalDateKey;
  /** 早期记录缺失本地日期时，只能使用原始时间戳所写的日期。 */
  dateFromTimestamp?: true;
  /** 记录时间（ISO） */
  recordedAt: string;
  /** 来源 */
  source: WeightSource;
  /** 旧记录无更正版本，仍保留当时录入的体重。 */
  revision?: BodyWeightRevision;
}

export interface BodyWeightData {
  bodyWeightRecords: BodyWeightRecord[];
  /** 删除只保留记录标识，供同步时过滤未见过删除的副本。 */
  bodyWeightDeletions?: string[];
}
