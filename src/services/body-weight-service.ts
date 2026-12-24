import { toLocalDateKey } from '@/services/calendar-service';
import type { LocalDateKey } from '@/types/training';
import type { BodyWeightRecord, WeightSource } from '@/types/body-weight';

/**
 * 体重记录纯函数：BMI 计算、趋势生成、去重和变化计算。
 * 全部为纯函数，不依赖 React Native，便于 Vitest 测试。
 */

export interface WeightTrendPoint {
  localDate: LocalDateKey;
  weightKg: number | null;
}

export const BODY_WEIGHT_SOURCE_LABELS: Record<WeightSource, string> = { manual: '手动', workout: '训练后', onboarding: '首次引导' };
export const compareBodyWeightRecordedAt = (one: BodyWeightRecord, two: BodyWeightRecord) =>
  one.recordedAt.localeCompare(two.recordedAt) || one.id.localeCompare(two.id);

/** 计算 BMI，身高缺失或体重为零时返回 null；结果保留一位小数。 */
export function calculateBMI(weightKg: number, heightCm: number | undefined): number | null {
  if (!heightCm || heightCm <= 0 || weightKg <= 0) return null;
  const meters = heightCm / 100;
  const bmi = weightKg / (meters * meters);
  return Math.round(bmi * 10) / 10;
}

/** 从记录列表中获取最近一次体重（按记录时间降序取第一条）。 */
export function latestWeight(records: BodyWeightRecord[]): BodyWeightRecord | null {
  if (!records.length) return null;
  return [...records].sort((a, b) => compareBodyWeightRecordedAt(b, a))[0] ?? null;
}

/** 按日期去重，同一天多条记录取最新一条（按 recordedAt 降序）。 */
export function deduplicateByDate(records: BodyWeightRecord[]): BodyWeightRecord[] {
  const byDate = new Map<LocalDateKey, BodyWeightRecord>();
  const sorted = [...records].sort(compareBodyWeightRecordedAt);
  for (const record of sorted) {
    byDate.set(record.localDate, record);
  }
  return [...byDate.values()].sort((a, b) => a.localDate.localeCompare(b.localDate));
}

/** 生成本地日期范围内的体重趋势点；每天一个点，无记录的天 weightKg 为 null。 */
export function weightTrend(records: BodyWeightRecord[], days: number, now: Date): WeightTrendPoint[] {
  const deduped = deduplicateByDate(records);
  const byDate = new Map<LocalDateKey, number>();
  for (const record of deduped) {
    byDate.set(record.localDate, record.weightKg);
  }
  const points: WeightTrendPoint[] = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    const key = toLocalDateKey(date);
    points.push({ localDate: key, weightKg: byDate.get(key) ?? null });
  }
  return points;
}

/** 计算体重变化（最新 vs 首次记录）；列表为空返回 null，仅一条记录时变化为零。 */
export function weightChange(records: BodyWeightRecord[]): { change: number; percent: number } | null {
  if (!records.length) return null;
  const sorted = [...records].sort(compareBodyWeightRecordedAt);
  const first = sorted[0]!;
  const latest = sorted[sorted.length - 1]!;
  const change = Math.round((latest.weightKg - first.weightKg) * 10) / 10;
  if (first.weightKg === 0) return { change: 0, percent: 0 };
  const percent = Math.round((change / first.weightKg) * 1000) / 10;
  return { change, percent };
}

/** 格式化 BMI 为展示文本。 */
export function formatBMI(bmi: number | null): string {
  if (bmi === null) return '--';
  return bmi.toFixed(1);
}
