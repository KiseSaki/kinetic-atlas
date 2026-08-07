import { describe, expect, it } from 'vitest';
import {
  calculateBMI,
  deduplicateByDate,
  formatBMI,
  latestWeight,
  weightChange,
  weightTrend,
} from '@/services/body-weight-service';
import type { BodyWeightRecord } from '@/types/body-weight';

function makeRecord(id: string, weightKg: number, localDate: string, recordedAt: string, source: BodyWeightRecord['source'] = 'manual'): BodyWeightRecord {
  return { id, weightKg, localDate, recordedAt, source };
}

describe('calculateBMI', () => {
  it('正常计算 BMI 并保留一位小数', () => {
    expect(calculateBMI(70, 175)).toBe(22.9);
    expect(calculateBMI(60, 160)).toBe(23.4);
  });

  it('身高缺失时返回 null', () => {
    expect(calculateBMI(70, undefined)).toBeNull();
  });

  it('体重为零时返回 null', () => {
    expect(calculateBMI(0, 175)).toBeNull();
  });

  it('身高为零或负数时返回 null', () => {
    expect(calculateBMI(70, 0)).toBeNull();
    expect(calculateBMI(70, -1)).toBeNull();
  });
});

describe('latestWeight', () => {
  it('返回按 recordedAt 降序的第一条记录', () => {
    const records = [
      makeRecord('1', 70, '2026-08-01', '2026-08-01T08:00:00.000Z'),
      makeRecord('2', 72, '2026-08-05', '2026-08-05T08:00:00.000Z'),
      makeRecord('3', 71, '2026-08-03', '2026-08-03T08:00:00.000Z'),
    ];
    expect(latestWeight(records)?.weightKg).toBe(72);
  });

  it('空列表返回 null', () => {
    expect(latestWeight([])).toBeNull();
  });
});

describe('deduplicateByDate', () => {
  it('同一天多条记录取最新一条', () => {
    const records = [
      makeRecord('1', 70, '2026-08-01', '2026-08-01T08:00:00.000Z'),
      makeRecord('2', 71, '2026-08-01', '2026-08-01T20:00:00.000Z'),
      makeRecord('3', 72, '2026-08-02', '2026-08-02T08:00:00.000Z'),
    ];
    const deduped = deduplicateByDate(records);
    expect(deduped).toHaveLength(2);
    expect(deduped[0]!.weightKg).toBe(71);
    expect(deduped[1]!.weightKg).toBe(72);
  });

  it('空列表返回空数组', () => {
    expect(deduplicateByDate([])).toEqual([]);
  });
});

describe('weightTrend', () => {
  it('生成指定天数的趋势点，无记录的天为 null', () => {
    const records = [
      makeRecord('1', 70, '2026-08-01', '2026-08-01T08:00:00.000Z'),
      makeRecord('2', 71, '2026-08-03', '2026-08-03T08:00:00.000Z'),
    ];
    const now = new Date(2026, 7, 5);
    const trend = weightTrend(records, 5, now);
    expect(trend).toHaveLength(5);
    expect(trend[0]!.localDate).toBe('2026-08-01');
    expect(trend[0]!.weightKg).toBe(70);
    expect(trend[1]!.localDate).toBe('2026-08-02');
    expect(trend[1]!.weightKg).toBeNull();
    expect(trend[2]!.localDate).toBe('2026-08-03');
    expect(trend[2]!.weightKg).toBe(71);
    expect(trend[4]!.localDate).toBe('2026-08-05');
    expect(trend[4]!.weightKg).toBeNull();
  });

  it('空列表生成全 null 的趋势点', () => {
    const now = new Date(2026, 7, 5);
    const trend = weightTrend([], 3, now);
    expect(trend).toHaveLength(3);
    expect(trend.every((point) => point.weightKg === null)).toBe(true);
  });
});

describe('weightChange', () => {
  it('计算最新与首次记录的差值和百分比', () => {
    const records = [
      makeRecord('1', 70, '2026-08-01', '2026-08-01T08:00:00.000Z'),
      makeRecord('2', 72, '2026-08-05', '2026-08-05T08:00:00.000Z'),
    ];
    const change = weightChange(records);
    expect(change!.change).toBe(2);
    expect(change!.percent).toBeCloseTo(2.9, 1);
  });

  it('仅一条记录时变化为零', () => {
    const records = [makeRecord('1', 70, '2026-08-01', '2026-08-01T08:00:00.000Z')];
    const change = weightChange(records);
    expect(change!.change).toBe(0);
    expect(change!.percent).toBe(0);
  });

  it('空列表返回 null', () => {
    expect(weightChange([])).toBeNull();
  });

  it('体重减少时变化为负数', () => {
    const records = [
      makeRecord('1', 75, '2026-08-01', '2026-08-01T08:00:00.000Z'),
      makeRecord('2', 73, '2026-08-05', '2026-08-05T08:00:00.000Z'),
    ];
    const change = weightChange(records);
    expect(change!.change).toBe(-2);
    expect(change!.percent).toBeLessThan(0);
  });
});

describe('formatBMI', () => {
  it('有效 BMI 格式化为一位小数', () => {
    expect(formatBMI(22.85)).toBe('22.9');
    expect(formatBMI(23)).toBe('23.0');
  });

  it('null 返回占位符', () => {
    expect(formatBMI(null)).toBe('--');
  });
});
