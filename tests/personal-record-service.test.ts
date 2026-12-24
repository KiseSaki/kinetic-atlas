import { describe, expect, it } from 'vitest';
import { estimateOneRepMax, workoutPersonalRecords } from '@/services/personal-record-service';
import { recentPersonalRecordTrend } from '@/services/statistics-service';
import type { PlanWorkoutLog, WorkoutExerciseResult, WorkoutSetDraft } from '@/types/training';

const confirmedAt = '2026-08-01T09:00:00Z';

function working(id: string, weightKg: number, reps: number): WorkoutSetDraft {
  return { id, type: 'working', weightKg, reps, confirmedAt };
}

function exercise(sets: WorkoutSetDraft[], exerciseId = '0025', overrides: Partial<WorkoutExerciseResult> = {}): WorkoutExerciseResult {
  return {
    exerciseId, chineseNameSnapshot: '力量动作', englishNameSnapshot: 'Lift', planExerciseId: 'plan-lift',
    setModel: 'confirmed', completed: true, plannedSetCount: sets.length, sets, ...overrides,
  };
}

function log(day: number, exercises: WorkoutExerciseResult[]): PlanWorkoutLog {
  const localDate = `2026-08-${String(day).padStart(2, '0')}`;
  return {
    source: 'plan', id: `log-${day}`, sourceDraftId: `draft-${day}`, localDate, exercises,
    startedAt: `${localDate}T08:00:00Z`, completedAt: `${localDate}T09:00:00Z`, planId: 'plan',
    planNameSnapshot: '力量', planSessionId: 'upper', sessionNameSnapshot: '上肢', sessionOrderSnapshot: 0,
    cycleNumber: 1, completedCycle: false,
  };
}

describe('个人纪录与预计最大重量', () => {
  it('60×8 是基线，60×10 只刷新同重量次数与单组容量，62.5×8 只刷新重量', () => {
    const first = log(1, [exercise([working('first', 60, 8)])]);
    const second = log(2, [exercise([working('second', 60, 10)])]);
    const third = log(3, [exercise([working('third', 62.5, 8)])]);
    const equal = log(4, [exercise([working('equal', 62.5, 8)])]);
    const [history] = workoutPersonalRecords([equal, second, first, third, second]);
    expect(history?.sessions.map(({ logId }) => logId)).toEqual(['log-4', 'log-3', 'log-2', 'log-1']);
    expect(history?.sessions[3]?.records.map(({ kind }) => kind)).toEqual(['baseline', 'baseline', 'baseline']);
    expect(history?.sessions[2]?.records).toMatchObject([
      { kind: 'record', metric: 'set-volume', previous: 480, value: 600, group: { setId: 'second' } },
      { kind: 'record', metric: 'reps-at-weight', previous: 8, value: 10, group: { weightKg: 60 } },
    ]);
    expect(history?.sessions[2]?.estimates[0]?.value).toBe(80);
    expect(history?.sessions[1]?.records.filter(({ kind }) => kind === 'record')).toMatchObject([
      { metric: 'weight', previous: 60, value: 62.5 },
    ]);
    expect(history?.sessions[0]?.records).toEqual([]);
    expect(history?.sessions[1]?.estimates[0]?.value).toBeLessThan(80);
  });

  it('先取同场实际动作的最佳组，保留原始比较精度且更新未展示重量的基准', () => {
    const first = log(1, [exercise([working('lighter', 60, 9), working('precise-a', 62.501, 8)])]);
    const second = log(2, [
      exercise([working('precise-b', 62.502, 8), working('lighter-equal', 60, 9)]),
      exercise([working('lighter-better', 60, 10), working('precise-best', 62.503, 7)]),
      exercise([working('other-action', 100, 5)], '0289'),
    ]);
    const [history] = workoutPersonalRecords([second, first], { exerciseId: '0025' });
    const records = history?.sessions[0]?.records;
    expect(records?.filter(({ metric }) => metric === 'weight')).toMatchObject([
      { previous: 62.501, value: 62.503, group: { instanceIndex: 1, setIndex: 1, setId: 'precise-best' } },
    ]);
    expect(records?.filter(({ metric }) => metric === 'reps-at-weight')).toMatchObject([
      { kind: 'record', previous: 9, value: 10, group: { setId: 'lighter-better', weightKg: 60 } },
    ]);
    expect(workoutPersonalRecords([first, second]).map((item) => item.exerciseId)).toEqual(['0025', '0289']);
  });

  it('只用有重量和次数的有效组，不纳入热身、计时、未确认、仅汇总或待保存', () => {
    const valid = exercise([
      { ...working('warmup', 190, 10), type: 'warmup' },
      { id: 'timed', type: 'timed', durationSeconds: 40, confirmedAt },
      { id: 'target', type: 'working', weightKg: 150, reps: 10 },
      { id: 'missing-weight', type: 'working', reps: 8, confirmedAt },
      working('explicit-zero', 0, 20),
      working('actual', 60, 11),
      { ...working('drop', 55, 15), type: 'drop' },
    ]);
    const [history] = workoutPersonalRecords([
      log(1, [exercise([], '0025', { actualSets: 3, actualReps: 12, actualWeightKg: 200 })]),
      log(2, [valid]),
      log(3, [exercise([working('not-done', 150, 8)], '0025', { completed: false })]),
      log(4, [exercise([working('waiting-to-save', 150, 8)])]),
    ], { pendingLogId: 'log-4' });
    expect(history?.sessions).toHaveLength(1);
    expect(history?.sessions[0]).toMatchObject({
      logId: 'log-2', estimates: [], records: [
        { metric: 'weight', value: 60, group: { setId: 'actual' } },
        { metric: 'set-volume', value: 825, group: { setId: 'drop' } },
        { metric: 'reps-at-weight', value: 11, group: { setId: 'actual' } },
      ],
    });
    expect(workoutPersonalRecords([log(5, [exercise([{ ...working('drop-two', 55, 6), type: 'drop' }])])])[0]?.sessions[0]?.estimates).toEqual([]);
  });

  it('按真实器械与动作资料排除辅助重量、弹力带、侧别不明和无资料的动作', () => {
    const shared = [working('set', 25, 8)];
    const histories = workoutPersonalRecords([log(1, [
      exercise(shared, '0025'), exercise(shared, '0289'),
      exercise(shared, '0017'), exercise(shared, '0970'), exercise(shared, '0292'), exercise(shared, 'removed'),
    ])]);
    expect(histories.map((item) => item.exerciseId)).toEqual(['0025', '0289']);
  });

  it('明确左右与普通组各自建基线、各自比较，不跨侧或把重量相加', () => {
    const logs = [
      log(1, [exercise([working('left-a', 65, 8), working('right-a', 50, 10), working('both-a', 60, 10)])]),
      log(2, [exercise([working('left-b', 64, 8), working('right-b', 52.5, 10), working('both-b', 60, 11)])]),
    ];
    const [history] = workoutPersonalRecords(logs, {
      resolveSide: (_, { id }) => id.startsWith('left') ? 'left' : id.startsWith('right') ? 'right' : 'bilateral',
    });
    expect(history?.sessions[0]?.records.filter(({ metric, kind }) => metric === 'weight' && kind === 'record')).toMatchObject([
      { previous: 50, value: 52.5, group: { side: 'right' } },
    ]);
    expect(history?.sessions[0]?.estimates.map(({ group }) => group.side)).toEqual(['left', 'right']);
    expect(history?.sessions[1]?.estimates.map(({ group }) => group.side)).toEqual(['left', 'right', undefined]);
  });

  it('公式用实际单次、支持到 10 次，并为数据页提供有出处的基线或进步', () => {
    expect(estimateOneRepMax(60, 1)).toBe(60);
    expect(estimateOneRepMax(60, 10)).toBe(80);
    expect(estimateOneRepMax(60, 11)).toBeNull();
    expect(estimateOneRepMax(0, 5)).toBeNull();
    const first = log(1, [exercise([working('baseline', 60, 8)])]);
    expect(recentPersonalRecordTrend(workoutPersonalRecords([first]))).toMatchObject({
      highlights: [{ record: { metric: 'weight', kind: 'baseline' } }], estimate: { session: { logId: first.id } },
    });
    const next = log(2, [exercise([working('next', 60, 10)])]);
    expect(recentPersonalRecordTrend(workoutPersonalRecords([next, first]))).toMatchObject({
      highlights: [{ record: { kind: 'record' } }, { record: { kind: 'record' } }], estimate: { point: { value: 80 } },
    });
  });
});
