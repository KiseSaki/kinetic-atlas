import { describe, expect, it } from 'vitest';
import { readWorkoutExerciseSession, trainingProgressOverview, workoutExerciseHistoryLogs } from '@/services/statistics-service';
import type { FreeWorkoutLog, PlanWorkoutLog, WorkoutExerciseResult, WorkoutSetDraft } from '@/types/training';

const exerciseId = '0289';
const sameNameId = '0025';
const completedAt = '2026-08-05T10:00:00Z';

function exercise(overrides: Partial<WorkoutExerciseResult> = {}): WorkoutExerciseResult {
  return {
    exerciseId,
    planExerciseId: 'planned-chest',
    chineseNameSnapshot: '卧推',
    englishNameSnapshot: 'Bench Press',
    completed: true,
    ...overrides,
  };
}

function planLog(id: string, exercises: WorkoutExerciseResult[], time = completedAt): PlanWorkoutLog {
  return {
    id, source: 'plan', exercises,
    localDate: '2026-08-05', startedAt: '2026-08-05T08:00:00Z', completedAt: time,
    planId: 'plan-a', planNameSnapshot: '力量训练', planSessionId: 'unit-a', sessionNameSnapshot: '上肢',
    sessionOrderSnapshot: 0, cycleNumber: 2, completedCycle: false,
  };
}

function freeLog(id: string, exercises: WorkoutExerciseResult[], time = completedAt): FreeWorkoutLog {
  return {
    id, source: 'free', sourceDraftId: `draft-${id}`, exercises,
    localDate: '2026-08-05', startedAt: '2026-08-05T08:00:00Z', completedAt: time,
  };
}

function confirmed(overrides: Partial<WorkoutSetDraft>): WorkoutSetDraft {
  return { id: 's1', type: 'working', reps: 8, weightKg: 62.5, confirmedAt: completedAt, ...overrides };
}

describe('单动作历史', () => {
  it('按实际 ID 与发生时刻归组，不计同名动作、原计划动作、待保存或未完成日志', () => {
    const replacement = exercise({ source: { kind: 'replacement', originalExerciseId: sameNameId } });
    const free = exercise({ source: { kind: 'temporary' } });
    const logs = [
      planLog('same-name', [exercise({ exerciseId: sameNameId })]),
      planLog('c-plan', [replacement], '2026-08-05T18:00:00+08:00'),
      planLog('unfinished', [exercise({ completed: false, sets: [confirmed({})] })]),
      planLog('skipped', [exercise({ completed: false, skipped: true, actualSets: 3 })]),
      planLog('unconfirmed', [exercise({ setModel: 'confirmed', sets: [{ id: 'prefill', type: 'working', reps: 8 }] })]),
      freeLog('a-free', [free], '2026-08-05T03:00:00-07:00'),
      planLog('pending', [replacement], '2026-08-05T11:00:00Z'),
      freeLog('b-earlier', [free], '2026-08-05T16:00:00+08:00'),
    ];
    expect(workoutExerciseHistoryLogs(logs, exerciseId, 'pending').map(({ id }) => id)).toEqual(['a-free', 'c-plan', 'b-earlier']);
    expect(workoutExerciseHistoryLogs(logs, sameNameId).map(({ id }) => id)).toEqual(['same-name']);
    expect(workoutExerciseHistoryLogs(logs, 'never-trained')).toEqual([]);
    expect(readWorkoutExerciseSession(logs[1]!, exerciseId)?.source).toEqual({
      kind: 'plan', planName: '力量训练', sessionName: '上肢', cycleNumber: 2,
    });
    expect(readWorkoutExerciseSession(logs[5]!, exerciseId)?.source).toEqual({ kind: 'free' });
  });

  it('合并同场多项的有效组和实际容量，保留每项原顺序并排除未确认值', () => {
    const working = confirmed({});
    const drop = confirmed({ id: 's2', type: 'drop', weightKg: 50, reps: 10 });
    const timed: WorkoutSetDraft = { id: 's3', type: 'timed', durationSeconds: 45, confirmedAt: completedAt };
    const warmup = confirmed({ id: 's4', type: 'warmup', weightKg: 40 });
    const pending: WorkoutSetDraft = { id: 's5', type: 'working', weightKg: 100, reps: 8 };
    const log = planLog('partial', [
      exercise({ setModel: 'confirmed', plannedSetCount: 4, exerciseInstanceId: 'first', sets: [warmup, working, pending] }),
      exercise({ setModel: 'confirmed', exerciseInstanceId: 'second', source: { kind: 'replacement', originalExerciseId: sameNameId }, sets: [drop, timed] }),
      exercise({ exerciseId: sameNameId, sets: [confirmed({ weightKg: 90 })] }),
    ]);
    const result = readWorkoutExerciseSession(log, exerciseId);
    expect(result).toMatchObject({ totalSets: 2, totalVolumeKg: 1000, timedSeconds: 45 });
    expect(result?.rows.map(({ sets, source }) => [sets.map(({ id }) => id), source?.kind])).toEqual([
      [['s4', 's1'], undefined], [['s2', 's3'], 'replacement'],
    ]);
  });

  it('旧汇总保留原名称与已有数据，计时保留时长，两者均不推造负重容量', () => {
    const removedId = 'removed-exercise';
    const old = exercise({ exerciseId: removedId, chineseNameSnapshot: '已移除动作的旧名称', actualSets: 3, actualReps: 12, actualWeightKg: 20 });
    const oldLog = planLog('legacy', [old]);
    const timed: WorkoutSetDraft = { id: 'tm', type: 'timed', durationSeconds: 55, confirmedAt: completedAt };
    const timeLog = freeLog('timed', [exercise({ exerciseId: removedId, setModel: 'confirmed', plannedSetCount: 1, sets: [timed] })]);
    expect(readWorkoutExerciseSession(oldLog, removedId)).toMatchObject({
      totalSets: 3, totalVolumeKg: null, timedSeconds: 0,
      rows: [{ name: '已移除动作的旧名称', sets: [], summary: { actualSets: 3, actualReps: 12, actualWeightKg: 20 } }],
    });
    expect(readWorkoutExerciseSession(timeLog, removedId)).toMatchObject({
      totalSets: 0, totalVolumeKg: null, timedSeconds: 55, rows: [{ sets: [timed] }],
    });
    expect(readWorkoutExerciseSession(planLog('empty-aggregate', [exercise({ exerciseId: removedId })]), removedId)?.totalSets).toBeNull();
  });

  it('数据中心索引提供前三之外的实际动作，同名的两项仍分别可查', () => {
    const completed = [exercise(), exercise({ exerciseId: sameNameId }), exercise({ exerciseId: 'third' }), exercise({ exerciseId: 'fourth' })];
    const overview = trainingProgressOverview([planLog('whole-session', completed)], new Date(2026, 7, 5));
    expect(overview.kind === 'recorded' && overview.frequentExercises.map((item) => item.exerciseId)).toEqual([exerciseId, sameNameId, 'third', 'fourth']);
  });
});
