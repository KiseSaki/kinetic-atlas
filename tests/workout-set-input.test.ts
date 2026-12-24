import { describe, expect, it, vi } from 'vitest';
import { workoutEditableInputs, workoutInputTab } from '@/components/training/use-workout-input-navigation';
import { readWorkoutInput, workoutPendingText, workoutReuseText, workoutSetTarget } from '@/components/training/workout-set-input';
import type { WorkoutDraftExercise, WorkoutSetDraft } from '@/types/training';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));

const values = { weightKg: 60, reps: 8 };
const exercise = (id: string, sets: WorkoutSetDraft[]): WorkoutDraftExercise => ({
  exerciseId: id, exerciseInstanceId: id, chineseNameSnapshot: id, englishNameSnapshot: id, sets,
  nextSetSequence: sets.length, plannedSetCount: 1, prescriptionTargets: { repMin: 8, repMax: 12 },
});

describe('训练组折叠与编辑原文', () => {
  it('折叠摘要展示未完成输入，重新确认不能回退到合法的旧值，清空重量也不回填', () => {
    const text = { weightKg: '62.', reps: '8.5' };
    expect(workoutPendingText('working', values, text)).toBe('62. kg × 8.5 次');
    expect(readWorkoutInput('working', values, text)).toEqual({
      firstInvalid: 'weightKg', errors: { weightKg: expect.any(String), reps: expect.any(String) }, patch: {},
    });
    const cleared = { weightKg: '', reps: '8.5' };
    expect(workoutPendingText('working', values, cleared)).toBe('8.5 次');
    expect(readWorkoutInput('working', values, cleared)).toMatchObject({ firstInvalid: 'reps', patch: { weightKg: null } });
    const target = exercise('a', [{ id: 'a1', type: 'working' }]);
    expect(workoutSetTarget('working', target, 0)).toBe('目标 8–12 次');
    expect(workoutSetTarget('working', target, 1)).toBe('');
    expect(workoutSetTarget('warmup', target, 0)).toBe('');
  });

  it('沿用后立即确认读取更新的原文。零重量保留，分侧缺失重量保留本侧编辑，计时只收秒数', () => {
    const text = { weightKg: '60', reps: '8' };
    const next = workoutReuseText(text, { weightKg: 62.5, reps: 8 });
    expect(readWorkoutInput('working', values, next)).toEqual({ patch: { weightKg: 62.5, reps: 8 }, errors: {}, firstInvalid: undefined });
    expect(text).toEqual({ weightKg: '60', reps: '8' });
    const zero = workoutReuseText(text, { weightKg: 0 });
    expect(readWorkoutInput('working', values, zero).patch.weightKg).toBe(0);
    const left = workoutReuseText({ weightKg: '12.', reps: '6' }, { reps: 7 });
    expect(readWorkoutInput('working', values, left, true)).toMatchObject({ firstInvalid: 'weightKg', patch: { reps: 7 } });
    const timed = workoutReuseText({ durationSeconds: '12' }, { durationSeconds: 45 });
    expect(readWorkoutInput('timed', { durationSeconds: 12 }, timed).patch).toEqual({ durationSeconds: 45 });
    expect(workoutPendingText('timed', {}, timed)).toBe('45 秒');
  });

  it('跳过已确认组与跳过动作，分侧只计当前两格，跨行计时可达，首尾 Tab 交还浏览器', () => {
    const rows = [
      exercise('a', [
        { id: 'done', type: 'working', confirmedAt: '2026-11-05T10:00:00.000Z', reps: 8 },
        { id: 'a/2', type: 'working', split: { left: { reps: 8, confirmed: true }, right: {} } },
      ]),
      { ...exercise('skip', [{ id: 'skip/1', type: 'warmup' }]), finish: 'skipped' as const },
      exercise('b', [{ id: 'b/1', type: 'timed' }]),
    ];
    expect(workoutEditableInputs(rows)).toEqual([
      { exerciseInstanceId: 'a', setId: 'a/2', key: 'a/2/weightKg' },
      { exerciseInstanceId: 'a', setId: 'a/2', key: 'a/2/reps' },
      { exerciseInstanceId: 'b', setId: 'b/1', key: 'b/1/durationSeconds' },
    ]);
    const focus = vi.fn();
    const preventDefault = vi.fn();
    const navigation = { focus, nextKey: (_: string, reverse?: boolean) => reverse ? 'a/2/reps' : undefined };
    workoutInputTab(navigation, 'b/1/durationSeconds', { nativeEvent: { key: 'Tab' }, preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
    workoutInputTab(navigation, 'b/1/durationSeconds', { nativeEvent: { key: 'Tab', shiftKey: true }, preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(focus).toHaveBeenCalledWith('a/2/reps');
  });
});
