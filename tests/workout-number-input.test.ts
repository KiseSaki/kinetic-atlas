import { parseWorkoutNumberInput, type WorkoutNumberField } from '@/services/workout-number-input';
import { describe, expect, it } from 'vitest';

describe('训练组输入解析', () => {
  it('区分清空和明确记录的零重量', () => {
    for (const field of ['weightKg', 'reps', 'durationSeconds'] as const) {
      expect(parseWorkoutNumberInput(' 　', field)).toEqual({ kind: 'empty' });
    }
    expect(parseWorkoutNumberInput('0', 'weightKg')).toEqual({ kind: 'value', value: 0 });
  });

  it.each([
    ['62.5', 62.5], [' 17.5 ', 17.5], ['.5', 0.5], ['17,5', 17.5], ['６２．５', 62.5], ['０，１２５', 0.125],
  ] as const)('保留十进制重量 %s 的精度', (raw, value) => {
    expect(parseWorkoutNumberInput(raw, 'weightKg')).toEqual({ kind: 'value', value });
  });

  it.each(['.', '62.', '，', '-5', '-0', 'NaN', 'Infinity', '1e2', '0x10', '12 kg', '1 234', '1,234', '1.234,5', '2..5'])(
    '重量输入 %s 未完成或非法时不给出可保存值',
    (raw) => {
      expect(parseWorkoutNumberInput(raw, 'weightKg')).toEqual({ kind: 'invalid', reason: expect.any(String) });
    },
  );

  it('重量超出可表示范围时避免写入无穷或把极小非零值写成 0', () => {
    const overflow = '9'.repeat(400);
    const underflow = `0.${'0'.repeat(400)}1`;
    for (const raw of [overflow, underflow]) {
      expect(parseWorkoutNumberInput(raw, 'weightKg')).toEqual({ kind: 'invalid', reason: expect.any(String) });
    }
  });

  it.each<[WorkoutNumberField, string, number]>([
    ['reps', '21', 21], ['reps', '２５１', 251], ['durationSeconds', '3600', 3600],
  ])('保留 %s 的正整数输入 %s，不沿用旧上限', (field, raw, value) => {
    expect(parseWorkoutNumberInput(raw, field)).toEqual({ kind: 'value', value });
  });

  it.each(['0', '-2', '2.5', '2.0', '2,5', '1e2', 'Infinity', '9007199254740993'])(
    '拒绝把 %s 作为次数或秒数保存',
    (raw) => {
      for (const field of ['reps', 'durationSeconds'] as const) {
        expect(parseWorkoutNumberInput(raw, field)).toEqual({ kind: 'invalid', reason: expect.any(String) });
      }
    },
  );
});
