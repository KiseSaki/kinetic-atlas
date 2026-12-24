import { describe, expect, it } from 'vitest';
import { fitSessionSets, sessionSeconds, type ShortStrategy } from '@/services/training-time-service';
import type { ExercisePrescription, PlanSuperset } from '@/types/training';

const strategies = ['priority', 'balanced', 'coverage'] as const;
const original = [4, 3, 3].map((sets) => ({ locked: false, prescription: { sets, repMin: 8, repMax: 12, restSeconds: 90 } }));

function estimatedWith(rows: typeof original, counts: number[], supersets?: readonly PlanSuperset[]) {
  return sessionSeconds(rows.map((row, index) => ({ ...row, prescription: { ...row.prescription, sets: counts[index]! } })), supersets);
}

describe('训练估时与缩时组次', () => {
  it.each<[ShortStrategy, number[], number]>([
    ['priority', [4, 0, 0], 672],
    ['balanced', [3, 2, 0], 750],
    ['coverage', [2, 2, 2], 828],
  ])('15 分钟选择 %s 时保留真实取舍', (strategy, sets, seconds) => {
    const fit = fitSessionSets(original, 900, strategy);
    expect(fit).toEqual(sets);
    expect(estimatedWith(original, fit)).toBe(seconds);
  });

  it('预算足够保留原组次，无法容纳准备时间时不安排未锁定组', () => {
    expect(sessionSeconds(original)).toBe(1380);
    for (const strategy of strategies) {
      expect(fitSessionSets(original, 1380, strategy)).toEqual([4, 3, 3]);
      expect(fitSessionSets(original, 60, strategy)).toEqual([0, 0, 0]);
    }
    expect(estimatedWith(original, [0, 0, 0])).toBe(0);
  });

  it('只有一个 20 组的主项时，保留主项策略不改组次，兼顾策略可以减组', () => {
    const rows = [{ ...original[0]!, prescription: { ...original[0]!.prescription, sets: 20 } }];
    expect(fitSessionSets(rows, 900, 'priority')).toEqual([0]);
    expect(fitSessionSets(rows, 900, 'balanced')).toEqual([5]);
    expect(fitSessionSets(rows, 900, 'coverage')).toEqual([5]);
    expect(estimatedWith(rows, [5])).toBe(810);
  });

  const mixed: { sourceRowId: string; prescription: ExercisePrescription; locked: boolean }[] = [
    { sourceRowId: 'first', locked: false, prescription: { sets: 3, repMin: 6, repMax: 8 } },
    { sourceRowId: 'second', locked: false, prescription: { sets: 2, durationSeconds: 30, restSeconds: 45 } },
    { sourceRowId: 'third', locked: false, prescription: { sets: 2, durationSeconds: 10, restSeconds: 0 } },
  ];
  const pair = [{ exerciseIds: ['second', 'first'], restSeconds: 25 }];

  it('计时和零休息按实算，超级组以最大组次计算轮休，忽略成员自己的休息', () => {
    expect(sessionSeconds(mixed)).toBe(671);
    expect(sessionSeconds(mixed, pair)).toBe(496);
    expect(sessionSeconds(mixed, [{ ...pair[0]!, restSeconds: 0 }])).toBe(446);
  });

  it('有锁的超级组保留所有成员和原组次，即使预算不足，其他不安排', () => {
    const locked = mixed.map((row, index) => ({ ...row, locked: index === 1 }));
    for (const strategy of strategies) {
      expect(fitSessionSets(locked, 60, strategy, pair)).toEqual([3, 2, 0]);
    }
    const lateLock = mixed.map((row, index) => ({ ...row, locked: index === 2 }));
    expect(fitSessionSets(lateLock, 300, 'priority', pair)).toEqual([0, 0, 2]);
  });

  it('主项为超级组时，一起将组次降到预算可容纳的轮数', () => {
    expect(fitSessionSets(mixed, 315, 'priority', pair)).toEqual([0, 0, 0]);
    expect(fitSessionSets(mixed, 315, 'balanced', pair)).toEqual([1, 1, 0]);
  });

  it('尽量多保留动作时按完整超级组取舍，整个组加不进时不会只保留一员', () => {
    const rows = Array.from({ length: 7 }, (_, index) => ({
      sourceRowId: String(index), locked: false, prescription: { sets: 2, durationSeconds: index < 3 ? 5 : 10 },
    }));
    const groups = [['0', '1', '2'], ['3', '4'], ['5', '6']].map((exerciseIds) => ({ exerciseIds, restSeconds: 20 }));
    expect(fitSessionSets(rows, 340, 'coverage', groups)).toEqual([0, 0, 0, 1, 1, 1, 1]);
    expect(fitSessionSets(mixed, 300, 'coverage', pair)).toEqual([0, 0, 2]);
  });
});
