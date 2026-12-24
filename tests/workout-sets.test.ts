import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exerciseById } from '@/data';
import { buildAITrainingContext } from '@/services/ai-workout-context-service';
import { exportBackup, parseBackup } from '@/services/backup-service';
import { computeTrainingVolume } from '@/services/statistics-service';
import { applyMergeSync, downloadBackup, type FetchLike } from '@/services/sync-service';
import {
  applyWorkoutDraftSetCommand,
  applyWorkoutExerciseSetCommand,
  createFreeWorkoutLog,
  computeExerciseSummary,
  createInitialSets,
  createWorkoutExerciseSetState,
  formatDuration,
  formatRestCountdown,
  generatedWarmupSetId,
  latestWorkoutExerciseReferences,
  normalizeExerciseSets,
  pauseWorkoutDraft,
  projectWorkoutSetCompletion,
  readRecordedExercise,
  recallLastSets,
  resumeWorkoutDraft,
  reviewWorkoutDraftCompletion,
  settleWorkoutRest,
  startWorkoutRest,
  summarizeWorkoutLog,
  totalRestSeconds,
  workoutClock,
  workoutDuration,
  workoutRestTiming,
  workoutExerciseSetProgress,
  workoutDraftExerciseSummary,
  workoutRestOwner,
  workoutSetId,
  workoutSetReference,
  workoutSetReuse,
} from '@/services/training-cycle-service';
import { useUserStore } from '@/stores/user-store';
import { partializeUserState, USER_STATE_VERSION } from '@/stores/user-persistence';
import type { FreeWorkoutDraft, WorkoutExerciseSetScope, WorkoutSet, WorkoutSetDraft } from '@/types/training';
import { consecutiveRestFixture, makePartialWorkoutLog } from './fixtures/correctness-baseline';

const storage = new Map<string, string>();

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (key: string) => Promise.resolve(storage.get(key) ?? null),
    setItem: (key: string, value: string) => {
      storage.set(key, value);
      return Promise.resolve();
    },
    removeItem: (key: string) => {
      storage.delete(key);
      return Promise.resolve();
    },
  },
}));

function makePlan(restTargets: (number | undefined)[] = []) {
  const bench = exerciseById.get('0025')!;
  const squat = exerciseById.get('0032')!;
  const [benchRest, squatRest] = restTargets;
  const plan = useUserStore.getState().createPlan({
    name: '四分化',
    splitCount: 4,
    sessions: [
      {
        name: '第 1 练',
        exercises: [
          { id: 'pe1', exerciseId: bench.id, order: 0, prescription: { sets: 3, repMin: 8, repMax: 12, ...(benchRest === undefined ? {} : { restSeconds: benchRest }) } },
          { id: 'pe2', exerciseId: squat.id, order: 1, prescription: { sets: 4, repMin: 8, repMax: 10, ...(squatRest === undefined ? {} : { restSeconds: squatRest }) } },
        ],
      },
      { name: '第 2 练', exercises: [{ id: 'pe3', exerciseId: bench.id, order: 0, prescription: { sets: 3, repMin: 8, repMax: 12 } }] },
      { name: '第 3 练', exercises: [{ id: 'pe4', exerciseId: squat.id, order: 0, prescription: { sets: 3, repMin: 8, repMax: 12 } }] },
      { name: '第 4 练', exercises: [{ id: 'pe5', exerciseId: bench.id, order: 0, prescription: { sets: 3, repMin: 8, repMax: 12 } }] },
    ],
  });
  return { plan, bench, squat };
}

function startDraft(restTargets?: (number | undefined)[]) {
  const { plan } = makePlan(restTargets);
  useUserStore.getState().activatePlan(plan.id);
  useUserStore.getState().startWorkout(plan.id);
  return plan;
}

describe('新逐组状态契约', () => {
  const scope: WorkoutExerciseSetScope = { draftId: 'draft-new', exerciseInstanceId: 'bench-row' };
  const confirmedAt = '2026-08-05T10:00:00.000Z';
  const previous = [
    { id: 'old-a', type: 'working', reps: 10, weightKg: 20, confirmedAt, note: '上次备注', sourceSetId: 'ref-a' },
    { id: 'old-b', type: 'working', reps: 10, weightKg: 20, confirmedAt, rpe: 8 },
  ] satisfies (WorkoutSetDraft & { note?: string; sourceSetId?: string; rpe?: number })[];

  it('生成热身、重排和额外组不挤占原位置，只在目标范围之后复用末组', () => {
    const log = makePartialWorkoutLog();
    const old = { draftId: log.sourceDraftId!, exerciseInstanceId: 'old-bench' };
    const working = (slot: number, weightKg: number): WorkoutSetDraft => ({
      id: workoutSetId(old, slot), type: 'working', reps: 8, weightKg, confirmedAt, effort: { unit: 'rir', value: 0 },
    });
    const first = working(0, 62.5);
    const second = working(1, 55);
    const warmup = { ...working(2, 20), type: 'warmup' as const, id: generatedWarmupSetId(old, 2) };
    const row = { ...log.exercises[0]!, exerciseId: '0025', exerciseInstanceId: old.exerciseInstanceId, setModel: 'confirmed' as const };
    const result = (sets: WorkoutSetDraft[], plannedSetCount: number) => latestWorkoutExerciseReferences(
      [{ ...log, exercises: [{ ...row, sets, plannedSetCount }] }], ['0025'], { before: log.completedAt },
    ).get('0025');
    const previous = result([warmup, second, first, working(3, 99)], 2);
    const next = createWorkoutExerciseSetState(scope, { sets: 4, repMin: 6 }, previous);
    expect(next.sets.map(({ weightKg }) => weightKg)).toEqual([62.5, 55, 55, 55]);
    expect(next.sets[0]).toEqual({ id: workoutSetId(scope, 0), type: 'working', weightKg: 62.5, reps: 8 });
    expect(workoutSetReference(previous, 0, 'working')).toMatchObject({
      alignment: 'sequence', kind: 'original', sourceIndex: 2, sourceSetId: first.id,
    });
    expect(workoutSetReference(previous, 3, 'working')).toMatchObject({ kind: 'reused-last', sourceIndex: 1, sourceSetId: second.id });
    const gap = result([working(2, 50), working(3, 100), first], 3);
    expect(workoutSetReference(gap, 1, 'working')).toBeNull();
    expect(createWorkoutExerciseSetState(scope, { sets: 4, repMin: 6 }, gap).sets.map(({ weightKg }) => weightKg))
      .toEqual([62.5, undefined, 50, 50]);
    expect(workoutSetReference(result([working(3, 100)], 3), 0, 'working')).toBeNull();
  });

  it('旧组按同型实做顺序，零重量、未记重量、计时和旧汇总保持不同语义', () => {
    const rows: WorkoutSet[] = [
      { id: 'warmup', type: 'warmup', reps: 15, weightKg: 20 },
      { id: 'clock', type: 'timed', durationSeconds: 45, weightKg: 60, reps: 9 },
      { id: 'empty-weight', type: 'working', reps: 8 },
      { id: 'zero', type: 'working', reps: 9, weightKg: 0 },
    ];
    expect(workoutSetReference(rows, 0, 'working')).toEqual({
      alignment: 'order', kind: 'original', sourceIndex: 2, sourceSetId: 'empty-weight', values: { type: 'working', reps: 8 },
    });
    expect(workoutSetReference(rows, 1, 'working')?.values.weightKg).toBe(0);
    expect(workoutSetReference(rows, 0, 'timed')?.values).toEqual({ type: 'timed', durationSeconds: 45 });
    const log = makePartialWorkoutLog();
    const aggregate = { ...log.exercises[0]!, sets: [], actualSets: 2, actualReps: 6, actualWeightKg: 75 };
    const previous = latestWorkoutExerciseReferences(
      [{ ...log, exercises: [aggregate] }], [aggregate.exerciseId], { before: log.completedAt },
    ).get(aggregate.exerciseId);
    expect(previous).toMatchObject({ logId: log.id, summary: { actualSets: 2, actualReps: 6, actualWeightKg: 75 } });
    expect(workoutSetReference(previous, 0, 'working')).toBeNull();
  });

  it('冻结时钟下复制两组到四组，删后重加、重排和恢复保留独立身份', () => {
    vi.useFakeTimers();
    vi.setSystemTime(confirmedAt);
    try {
      const state = createWorkoutExerciseSetState(scope, { sets: 4, repMin: 8 }, previous);
      const anotherAction = createWorkoutExerciseSetState({ ...scope, exerciseInstanceId: 'another' }, { sets: 1 });
      const anotherDraft = createWorkoutExerciseSetState({ ...scope, draftId: 'another' }, { sets: 1 });
      const ids = state.sets.map(({ id }) => id);
      expect(new Set([...ids, ...previous.map(({ id }) => id), anotherAction.sets[0]!.id, anotherDraft.sets[0]!.id]).size).toBe(8);
      expect(state.sets.map(({ id: _id, ...values }) => values)).toEqual(Array(4).fill({ type: 'working', reps: 10, weightKg: 20 }));
      expect(workoutSetReference(previous, 1, 'working')?.kind).toBe('original');
      expect(workoutSetReference(previous, 3, 'working')?.kind).toBe('reused-last');
      expect(workoutSetReference(previous, 0, 'timed')).toBeNull();
      const incomplete = new Array<WorkoutSet>(3);
      incomplete[2] = previous[1]!;
      expect(workoutSetReference(incomplete, 1, 'working')).toBeNull();
      const timed = createWorkoutExerciseSetState(scope, { sets: 2, durationSeconds: 45 }, previous);
      expect(timed.sets[0]).toMatchObject({ type: 'timed', durationSeconds: 45 });
      expect(timed.sets[0]).not.toHaveProperty('reps');

      const removed = applyWorkoutExerciseSetCommand(state, { ...scope, kind: 'remove', setId: ids[1]! }).state;
      const reordered = applyWorkoutExerciseSetCommand(removed, { ...scope, kind: 'reorder', setIds: [ids[3]!, ids[0]!, ids[2]!] }).state;
      const restore: typeof reordered = JSON.parse(JSON.stringify(reordered));
      const add = { ...scope, kind: 'add', type: 'drop', sequence: restore.nextSetSequence } as const;
      const added = applyWorkoutExerciseSetCommand(restore, add).state;
      expect(added.sets.slice(0, 3).map(({ id }) => id)).toEqual([ids[3], ids[0], ids[2]]);
      expect(ids).not.toContain(added.sets[3]!.id);
      expect(applyWorkoutExerciseSetCommand(added, add).state).toBe(added);
      expect(applyWorkoutExerciseSetCommand(added, { ...scope, kind: 'confirm', setId: ids[1]!, confirmedAt })).toMatchObject({ status: 'blocked', reason: 'missing-set' });
      expect(applyWorkoutExerciseSetCommand(added, { ...scope, draftId: 'old-draft', kind: 'confirm', setId: ids[0]!, confirmedAt }))
        .toMatchObject({ status: 'blocked', reason: 'wrong-exercise' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('预填不确认，部分结束只含两组 400 kg，撤销一组后须重新结束', () => {
    let state = createWorkoutExerciseSetState(scope, { sets: 4, repMin: 10 }, previous);
    const first = { ...scope, kind: 'confirm', setId: state.sets[0]!.id, confirmedAt } as const;
    const second = { ...scope, kind: 'confirm', setId: state.sets[1]!.id, confirmedAt } as const;
    const end = { ...scope, kind: 'finish-partial' } as const;
    expect(workoutExerciseSetProgress(state)).toMatchObject({ status: 'not-started', hasPendingValues: true, confirmedSets: [] });
    expect(projectWorkoutSetCompletion([state])).toMatchObject({ canComplete: false, confirmedSetCount: 0, volumeKg: null });
    expect(applyWorkoutExerciseSetCommand(state, end)).toMatchObject({ status: 'blocked', reason: 'no-confirmed-sets' });
    state = applyWorkoutExerciseSetCommand(state, first).state;
    expect(applyWorkoutExerciseSetCommand(state, { ...first, confirmedAt: '2026-08-05T10:01:00.000Z' }).state).toBe(state);
    state = applyWorkoutExerciseSetCommand(state, second).state;
    expect(applyWorkoutExerciseSetCommand(state, { ...scope, kind: 'skip' })).toMatchObject({ status: 'blocked', reason: 'has-confirmed-sets' });
    expect(applyWorkoutExerciseSetCommand(state, { ...scope, kind: 'edit', setId: first.setId, patch: { weightKg: 30 } }))
      .toMatchObject({ status: 'blocked', reason: 'confirmed-set' });
    expect(applyWorkoutExerciseSetCommand(state, { ...scope, kind: 'remove', setId: second.setId }))
      .toMatchObject({ status: 'blocked', reason: 'confirmed-set' });

    state = applyWorkoutExerciseSetCommand(state, end).state;
    expect(applyWorkoutExerciseSetCommand(state, end).state).toBe(state);
    const partial = projectWorkoutSetCompletion([state]);
    expect(partial).toMatchObject({ canComplete: true, exerciseCount: 1, confirmedSetCount: 2, effectiveSetCount: 2, volumeKg: 400 });
    expect(partial.exercises[0]).toMatchObject({ status: 'partial', plannedSetCount: 4, actualSets: 2 });
    expect(partial.exercises[0]?.sets.map(({ id }) => id)).toEqual([first.setId, second.setId]);
    expect(applyWorkoutExerciseSetCommand(state, { ...scope, kind: 'add', type: 'working', sequence: state.nextSetSequence }).state.finish).toBeUndefined();
    expect(applyWorkoutExerciseSetCommand(state, { ...scope, kind: 'remove', setId: second.setId, allowConfirmed: true }).state.finish).toBeUndefined();

    const undo = { ...scope, kind: 'undo', setId: second.setId } as const;
    const reopened = applyWorkoutExerciseSetCommand(state, undo).state;
    expect(applyWorkoutExerciseSetCommand(reopened, undo).state).toBe(reopened);
    expect(reopened.sets[1]).toMatchObject({ reps: 10, weightKg: 20 });
    expect(reopened.sets[1]).not.toHaveProperty('confirmedAt');
    const changed = applyWorkoutExerciseSetCommand(reopened, { ...scope, kind: 'edit', setId: second.setId, patch: { weightKg: 30 } });
    expect(changed.status).toBe('changed');
    expect(changed.state.finish).toBeUndefined();
    expect(changed.state.sets[1]).toMatchObject({ weightKg: 30 });
    expect(workoutExerciseSetProgress(reopened)).toMatchObject({ status: 'in-progress', volumeKg: 200 });
    const otherScope = { ...scope, exerciseInstanceId: 'another' };
    const other = createWorkoutExerciseSetState(otherScope, { sets: 1, repMin: 10 });
    const completedOther = applyWorkoutExerciseSetCommand(other, { ...otherScope, kind: 'confirm', setId: other.sets[0]!.id, confirmedAt }).state;
    expect(projectWorkoutSetCompletion([completedOther, reopened]))
      .toMatchObject({ canComplete: false, unfinishedWithConfirmed: [scope.exerciseInstanceId] });
    expect(projectWorkoutSetCompletion([applyWorkoutExerciseSetCommand(reopened, end).state]))
      .toMatchObject({ canComplete: true, confirmedSetCount: 1, volumeKg: 200 });
  });

  it('包含热身和计时的动作按四行完成，只有正式与递减组计入负重成绩', () => {
    let state = createWorkoutExerciseSetState(scope, { sets: 1, repMin: 8 });
    for (const type of ['drop', 'warmup', 'timed'] as const) {
      state = applyWorkoutExerciseSetCommand(state, { ...scope, kind: 'add', type, sequence: state.nextSetSequence }).state;
    }
    const values = [{ reps: 8, weightKg: 60 }, { reps: 6, weightKg: 40 }, { reps: 10, weightKg: 20 }, { durationSeconds: 45 }];
    for (const [index, set] of state.sets.entries()) {
      state = applyWorkoutExerciseSetCommand(state, { ...scope, kind: 'edit', setId: set.id, patch: values[index]! }).state;
      state = applyWorkoutExerciseSetCommand(state, { ...scope, kind: 'confirm', setId: set.id, confirmedAt }).state;
    }
    const progress = workoutExerciseSetProgress(state);
    expect(progress).toMatchObject({ status: 'complete', rowCount: 4, volumeKg: 720, timedSeconds: 45 });
    expect(progress.effectiveSets.map(({ type }) => type)).toEqual(['working', 'drop']);
    expect(projectWorkoutSetCompletion([state])).toMatchObject({ canComplete: true, confirmedSetCount: 4, effectiveSetCount: 2, volumeKg: 720, timedSeconds: 45 });
    for (const set of state.sets.slice(2)) {
      expect(projectWorkoutSetCompletion([{ ...state, sets: [set] }]))
        .toMatchObject({ canComplete: true, confirmedSetCount: 1, effectiveSetCount: 0, volumeKg: null, timedSeconds: set.durationSeconds ?? 0 });
    }
  });

  it('拒绝零次数、无效重量及秒数，允许零重量和清空，换组型去掉不适用字段', () => {
    let state = createWorkoutExerciseSetState(scope, { sets: 1, repMin: 0 });
    const setId = state.sets[0]!.id;
    const confirm = { ...scope, kind: 'confirm', setId, confirmedAt } as const;
    expect(applyWorkoutExerciseSetCommand(state, confirm)).toMatchObject({ status: 'blocked', reason: 'invalid-reps' });
    state = applyWorkoutExerciseSetCommand(state, { ...scope, kind: 'edit', setId, patch: { reps: 21, weightKg: 0 } }).state;
    const weighted = applyWorkoutExerciseSetCommand(state, confirm).state;
    expect(projectWorkoutSetCompletion([weighted]).volumeKg).toBe(0);
    expect(applyWorkoutExerciseSetCommand(state, { ...scope, kind: 'edit', setId, patch: { weightKg: Infinity } }))
      .toMatchObject({ status: 'blocked', reason: 'invalid-weight' });
    expect(applyWorkoutExerciseSetCommand(state, { ...scope, kind: 'edit', setId, patch: { reps: 2.5 } }))
      .toMatchObject({ status: 'blocked', reason: 'invalid-reps' });
    const noWeight = applyWorkoutExerciseSetCommand(state, { ...scope, kind: 'edit', setId, patch: { weightKg: null } }).state;
    expect(projectWorkoutSetCompletion([applyWorkoutExerciseSetCommand(noWeight, confirm).state]).volumeKg).toBeNull();

    state = applyWorkoutExerciseSetCommand(state, { ...scope, kind: 'edit', setId, patch: { type: 'timed', durationSeconds: 45 } }).state;
    expect(state.sets[0]).toEqual({ id: setId, type: 'timed', durationSeconds: 45 });
    expect(applyWorkoutExerciseSetCommand(state, { ...scope, kind: 'edit', setId, patch: { durationSeconds: 0.5 } }))
      .toMatchObject({ status: 'blocked', reason: 'invalid-duration' });
    const noTime = applyWorkoutExerciseSetCommand(state, { ...scope, kind: 'edit', setId, patch: { durationSeconds: null } }).state;
    expect(applyWorkoutExerciseSetCommand(noTime, confirm)).toMatchObject({ status: 'blocked', reason: 'invalid-duration' });
    const warmUp = applyWorkoutExerciseSetCommand(state, { ...scope, kind: 'edit', setId, patch: { type: 'warmup' } }).state;
    expect(warmUp.sets[0]).toEqual({ id: setId, type: 'warmup' });
  });

  it('删除最后一行保留空动作，跳过和重复删除均不产生实际成绩', () => {
    const state = createWorkoutExerciseSetState(scope, { sets: 1 });
    const remove = { ...scope, kind: 'remove', setId: state.sets[0]!.id } as const;
    const empty = applyWorkoutExerciseSetCommand(state, remove).state;
    expect(empty.sets).toEqual([]);
    expect(applyWorkoutExerciseSetCommand(empty, remove).state).toBe(empty);
    const skipped = applyWorkoutExerciseSetCommand(empty, { ...scope, kind: 'skip' }).state;
    expect(workoutExerciseSetProgress(skipped).status).toBe('skipped');
    expect(projectWorkoutSetCompletion([skipped])).toMatchObject({ canComplete: false, exerciseCount: 0 });
    const resumed = applyWorkoutExerciseSetCommand(skipped, { ...scope, kind: 'add', type: 'working', sequence: skipped.nextSetSequence }).state;
    expect(workoutExerciseSetProgress(resumed)).toMatchObject({ status: 'not-started', rowCount: 1 });
    expect(resumed.sets[0]!.id).not.toBe(remove.setId);
  });
});

describe('逐组数据纯函数', () => {
  it('按目标组数生成初始组行，所有行均带入目标次数', () => {
    const sets = createInitialSets({ prescription: { sets: 3, repMin: 8, repMax: 12 } });
    expect(sets).toHaveLength(3);
    expect(sets[0]).toMatchObject({ type: 'working', reps: 8 });
    expect(sets[1]).toMatchObject({ type: 'working', reps: 8 });
    expect(sets[2]).toMatchObject({ type: 'working', reps: 8 });
  });

  it('计时动作初始组行标记为计时并带目标时长', () => {
    const sets = createInitialSets({ prescription: { sets: 2, durationSeconds: 30 } });
    expect(sets).toHaveLength(2);
    expect(sets[0]).toMatchObject({ type: 'timed', durationSeconds: 30 });
    expect(sets[0]!.reps).toBeUndefined();
  });

  it('带出上次同动作记录且返回可修改的副本', () => {
    const previous: WorkoutSet[] = [
      { id: 'a', type: 'working', reps: 10, weightKg: 20 },
      { id: 'b', type: 'working', reps: 8, weightKg: 22 },
    ];
    const recalled = recallLastSets({ sets: previous }, 3, [{ id: 'x', type: 'working', reps: 8 }]);
    expect(recalled).toHaveLength(3);
    expect(recalled[0]).toMatchObject({ reps: 10, weightKg: 20 });
    expect(recalled[1]).toMatchObject({ reps: 8, weightKg: 22 });
    // 第三行超出上次组数时复用最后一行作为参考
    expect(recalled[2]).toMatchObject({ reps: 8, weightKg: 22 });
    expect(recalled[0]!.id).not.toBe(previous[0]!.id);
  });

  it('无上次记录时回退到初始组行', () => {
    const fallback = createInitialSets({ prescription: { sets: 3, repMin: 8, repMax: 12 } });
    const recalled = recallLastSets(undefined, 3, fallback);
    expect(recalled).toHaveLength(3);
    expect(recalled[0]).toMatchObject({ reps: 8 });
    expect(recalled[1]).toMatchObject({ reps: 8 });
    expect(recalled[2]).toMatchObject({ reps: 8 });
  });

  it('聚合字段只统计正式与递减组，重量取最大，次数取最重组对应次数', () => {
    const exercise = {
      planExerciseId: 'pe1',
      exerciseId: '0025',
      chineseNameSnapshot: '卧推',
      englishNameSnapshot: 'Bench Press',
      completed: true,
      sets: [
        { id: 'a', type: 'warmup' as const, reps: 15, weightKg: 10 },
        { id: 'b', type: 'working' as const, reps: 10, weightKg: 40 },
        { id: 'c', type: 'working' as const, reps: 8, weightKg: 45 },
        { id: 'd', type: 'drop' as const, reps: 12, weightKg: 30 },
        { id: 'e', type: 'timed' as const, durationSeconds: 30 },
      ],
    };
    const summary = computeExerciseSummary(exercise);
    expect(summary.actualSets).toBe(3);
    expect(summary.actualWeightKg).toBe(45);
    // 最重的一组（45kg）对应 8 次
    expect(summary.actualReps).toBe(8);
  });

  it('旧动作无逐组记录时回填初始组行并回算聚合', () => {
    const legacy = {
      planExerciseId: 'pe1',
      exerciseId: '0025',
      chineseNameSnapshot: '卧推',
      englishNameSnapshot: 'Bench Press',
      completed: true,
      actualSets: 3,
      actualReps: 10,
      actualWeightKg: 40,
    };
    const normalized = normalizeExerciseSets(legacy, { prescription: { sets: 3, repMin: 8, repMax: 12 } });
    expect(normalized.sets).toHaveLength(3);
    expect(normalized.sets![0]).toMatchObject({ type: 'working', reps: 8 });
    expect(normalized.actualSets).toBe(3);
  });

  it('有逐组记录时回算聚合字段覆盖旧聚合', () => {
    const withSets = {
      planExerciseId: 'pe1',
      exerciseId: '0025',
      chineseNameSnapshot: '卧推',
      englishNameSnapshot: 'Bench Press',
      completed: true,
      actualSets: 9,
      actualReps: 99,
      actualWeightKg: 999,
      sets: [{ id: 'a', type: 'working' as const, reps: 10, weightKg: 40 }],
    };
    const normalized = normalizeExerciseSets(withSets);
    expect(normalized.actualSets).toBe(1);
    expect(normalized.actualReps).toBe(10);
    expect(normalized.actualWeightKg).toBe(40);
  });

  it('休息秒数与时长格式化', () => {
    expect(totalRestSeconds(60, '2026-08-05T10:00:00.000Z', '2026-08-05T10:00:30.000Z')).toBe(90);
    expect(totalRestSeconds(60, null, '2026-08-05T10:00:30.000Z')).toBe(60);
    expect(formatDuration(75)).toBe('1 分 15 秒');
    expect(formatDuration(3661)).toBe('1 时 1 分');
    expect(formatDuration(20)).toBe('20 秒');
  });

  it('首次休息 90 秒后，第二段的经过、剩余和累计分别为 1、89 和 91 秒', () => {
    const rest = consecutiveRestFixture;
    const first = totalRestSeconds(0, rest.firstStartedAt, rest.firstFinishedAt);
    const current = { id: '第二段', startedAt: rest.secondStartedAt, targetSeconds: rest.targetSeconds, addedSeconds: 0 };
    expect(workoutRestTiming({ rest: current, restSeconds: first }, rest.secondReadAt)).toEqual({
      elapsedSeconds: rest.secondElapsedSeconds,
      remainingSeconds: rest.secondRemainingSeconds,
      cumulativeSeconds: rest.cumulativeSeconds,
    });
  });

  it('本段剩余时间始终显示分钟与两位秒数', () => {
    expect([45, 50, 90, 5, 0].map(formatRestCountdown)).toEqual([
      '0 分 45 秒', '0 分 50 秒', '1 分 30 秒', '0 分 05 秒', '0 分 00 秒',
    ]);
  });
});

describe('训练时钟与暂停', () => {
  const at = (ms: number) => new Date(Date.parse('2026-08-05T23:59:59.000Z') + ms).toISOString();
  const scope = { draftId: 'free-clock', exerciseInstanceId: 'bench' };
  const row = createWorkoutExerciseSetState(scope, { sets: 2, repMin: 8 });
  const draft: FreeWorkoutDraft = {
    id: scope.draftId, source: 'free', startedAt: at(0), updatedAt: at(0), exercises: [{
      ...row, sets: [...row.sets], exerciseId: '0025', chineseNameSnapshot: '卧推', englishNameSnapshot: 'Bench press',
    }],
  };

  it('两次不足一秒的暂停跨日累计，保留休息来源及加时，恢复后撤回原组只结清实休', () => {
    const setId = row.sets[0]!.id;
    const confirmed = applyWorkoutDraftSetCommand(draft, { ...scope, kind: 'confirm', setId, confirmedAt: at(100) }, at(100), 90);
    if (confirmed.status !== 'changed' || !confirmed.draft.rest) throw new Error('首组应启动休息');
    const first = { ...confirmed.draft, restSeconds: 42, rest: { ...confirmed.draft.rest, addedSeconds: 15 } };
    const pause = pauseWorkoutDraft(first, at(750));
    expect(pauseWorkoutDraft(pause, at(1000))).toBe(pause);
    expect(pause.exercises).toBe(first.exercises);
    expect(reviewWorkoutDraftCompletion(pause).canComplete).toBe(false);
    const undo = { ...scope, kind: 'undo' as const, setId };
    expect(applyWorkoutDraftSetCommand(pause, undo, at(1000))).toMatchObject({ status: 'blocked' });
    expect(startWorkoutRest(pause, at(1000), 15, {})).toBe(pause);
    expect(settleWorkoutRest(pause, at(1000))).toBe(pause);
    const resumed = resumeWorkoutDraft(pause, at(1450));
    expect(resumeWorkoutDraft(resumed, at(1500))).toBe(resumed);
    expect(resumed).toMatchObject({ pausedMs: 700, rest: { ...first.rest, startedAt: at(800), sourceSetId: setId } });
    const second = pauseWorkoutDraft(resumed, at(1710));
    expect(workoutClock(second, at(2420))).toEqual({ elapsedMs: 2420, pausedMs: 1410, durationMs: 1010, clockReversed: false });
    expect(workoutRestTiming(second, at(2420))).toEqual({ elapsedSeconds: 0, remainingSeconds: 105, cumulativeSeconds: 42 });
    const active = resumeWorkoutDraft(second, at(2420));
    expect(active).not.toHaveProperty('pausedAt');
    expect(active.rest).toEqual({ ...first.rest, startedAt: at(1510) });
    expect(workoutRestTiming(active, at(2510))).toEqual({ elapsedSeconds: 1, remainingSeconds: 104, cumulativeSeconds: 43 });
    const undone = applyWorkoutDraftSetCommand(active, undo, at(2510));
    if (undone.status !== 'changed') throw new Error('恢复后应可撤回来源组');
    expect(undone.draft.rest).toBeUndefined();
    expect(undone.draft.restSeconds).toBe(43);
  });

  it('普通离开一天仍累计休息，已超时后显式暂停只冻结当前值，恢复不重置目标', () => {
    const active = startWorkoutRest(draft, at(0), 90, {});
    const day = 86_400_000;
    expect(workoutRestTiming(active, at(day))).toEqual({ elapsedSeconds: 86400, remainingSeconds: 0, cumulativeSeconds: 86400 });
    const paused = pauseWorkoutDraft(active, at(day));
    expect(workoutRestTiming(paused, at(day * 2))).toEqual(workoutRestTiming(active, at(day)));
    const running = resumeWorkoutDraft(paused, at(day * 2));
    expect(workoutRestTiming(running, at(day * 2 + 1000))).toEqual({ elapsedSeconds: 86401, remainingSeconds: 0, cumulativeSeconds: 86401 });
    expect(settleWorkoutRest(running, at(day * 2 + 1000)).restSeconds).toBe(86401);
  });

  it('无休息时回拨保留暂停稿，恢复后自由训练日志只存累计毫秒，训练用时先扣除后取整', () => {
    expect(pauseWorkoutDraft(draft, at(-1))).toBe(draft);
    const paused = pauseWorkoutDraft(draft, at(900));
    expect(workoutClock(paused, at(-100))).toEqual({ elapsedMs: 0, pausedMs: 0, durationMs: 900, clockReversed: true });
    expect(resumeWorkoutDraft(paused, at(-100))).toBe(paused);
    const active = resumeWorkoutDraft(paused, at(2150));
    if (active.source !== 'free') throw new Error('自由训练来源不应变化');
    expect(active.rest).toBeUndefined();
    expect(workoutClock(active, at(2160))).toEqual({ elapsedMs: 2160, pausedMs: 1250, durationMs: 910, clockReversed: false });
    const completed = applyWorkoutDraftSetCommand(active, { ...scope, kind: 'confirm', setId: row.sets[0]!.id, confirmedAt: at(2155) }, at(2155), 0);
    if (completed.status !== 'changed') throw new Error('恢复后应可确认组');
    const partial = applyWorkoutDraftSetCommand(completed.draft, { ...scope, kind: 'finish-partial' }, at(2160));
    if (partial.status !== 'changed' || partial.draft.source !== 'free') throw new Error('应能以当前确认组结束');
    const log = createFreeWorkoutLog(partial.draft, at(2160), '2026-08-06');
    expect(log).toMatchObject({ pausedMs: 1250, startedAt: at(0), completedAt: at(2160) });
    expect(log).not.toHaveProperty('pausedAt');
    expect(workoutDuration(log)).toEqual({ elapsedSeconds: 2, pausedSeconds: 1, durationSeconds: 0 });
  });
});

describe('逐组打卡闭环', () => {
  beforeEach(async () => {
    storage.clear();
    await useUserStore.persist.rehydrate();
    useUserStore.setState({
      favorites: [],
      recentViewed: [],
      recentSearches: [],
      compareIds: [],
      plans: [],
      activePlanId: null,
      activeWorkout: null,
      pendingWorkoutSave: null,
      workoutLogs: [],
      workoutSkips: [],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('开始训练后每动作生成逐组行并支持修改', () => {
    const plan = startDraft();
    const draft = useUserStore.getState().activeWorkout!;
    const first = draft.exercises[0]!;
    expect(first.sets).toHaveLength(3);
    expect(first.sets![0]).toMatchObject({ type: 'working', reps: 8 });

    useUserStore.getState().updateWorkoutSet(first.planExerciseId, first.sets![0]!.id, { reps: 10, weightKg: 40 });
    useUserStore.getState().updateWorkoutSet(first.planExerciseId, first.sets![1]!.id, { reps: 8, weightKg: 42.5 });
    const updated = useUserStore.getState().activeWorkout!.exercises[0]!;
    expect(updated.sets![0]).toMatchObject({ reps: 10, weightKg: 40 });
    expect(workoutDraftExerciseSummary(updated)).toEqual({});
    useUserStore.getState().updateWorkoutExercise(first.planExerciseId, { completed: true });
    expect(workoutDraftExerciseSummary(useUserStore.getState().activeWorkout!.exercises[0]!))
      .toEqual({ actualSets: 3, actualWeightKg: 42.5, actualReps: 8 });
    expect(plan.currentSessionIndex).toBe(0);
  });

  it('卧推从上次 60 × 8 改到 62.5 × 8，沿用只写第二组输入，立即确认按新值记录', () => {
    vi.useFakeTimers();
    vi.setSystemTime('2026-08-06T10:00:00.000Z');
    const previous = makePartialWorkoutLog();
    useUserStore.setState({ workoutLogs: [{ ...previous, exercises: [{
      ...previous.exercises[0]!, exerciseId: '0025', sets: [{ id: 'old', type: 'working', weightKg: 60, reps: 8 }],
    }] }] });
    startDraft();
    const { applyWorkoutSetCommand: command, applyWorkoutSetReuse: reuse } = useUserStore.getState();
    const current = () => useUserStore.getState().activeWorkout!;
    const first = current().exercises[0]!;
    const [source, target, later] = first.sets;
    const scope = { draftId: current().id, exerciseInstanceId: first.exerciseInstanceId };
    expect(first.sets.map(({ weightKg }) => weightKg)).toEqual([60, 60, 60]);
    const confirmedAt = new Date().toISOString();
    command({ ...scope, kind: 'confirm', setId: source!.id, confirmedAt, patch: { weightKg: 62.5, effort: { unit: 'rpe', value: 8 } } });
    const effort = { unit: 'rir', value: 2 } as const;
    command({ ...scope, kind: 'edit', setId: target!.id, patch: { effort } });
    const before = current();
    const proposal = workoutSetReuse(before.exercises[0]!, target!.id)!;
    expect(proposal.values).toEqual({ reps: 8, weightKg: 62.5 });
    expect(reuse(scope, { ...proposal, values: { weightKg: 100 } }).status).toBe('blocked');
    expect(reuse(scope, proposal).status).toBe('changed');
    expect(current().exercises[0]!.sets[1]).toEqual({ ...target, weightKg: 62.5, effort });
    expect(current().rest).toBe(before.rest);
    expect(command({ ...scope, kind: 'confirm', setId: target!.id, confirmedAt }).status).toBe('changed');
    const after = current();
    expect(after.exercises[0]!.sets[1]).toEqual({ ...target, weightKg: 62.5, effort, confirmedAt });
    expect(after.exercises[0]!.sets[2]).toBe(later);
    expect(reuse(scope, proposal).status).toBe('blocked');
    expect(current()).toBe(after);
  });

  it('暂停、手工修改、来源撤销、换序或删除都会拦住旧沿用按钮', () => {
    startDraft();
    const { applyWorkoutSetCommand: command, applyWorkoutSetReuse: reuse } = useUserStore.getState();
    const current = () => useUserStore.getState().activeWorkout!;
    const row = () => current().exercises[0]!;
    const scope = { draftId: current().id, exerciseInstanceId: row().exerciseInstanceId };
    const [a, b, c] = row().sets.map(({ id }) => id) as [string, string, string];
    const confirm = { ...scope, kind: 'confirm', setId: a, confirmedAt: current().startedAt, patch: { weightKg: 70 } } as const;
    command(confirm);
    const before = current();
    const proposal = workoutSetReuse(row(), b)!;
    useUserStore.setState({ activeWorkout: { ...before, pausedAt: before.startedAt } });
    expect(reuse(scope, proposal)).toMatchObject({ status: 'blocked', message: expect.stringContaining('暂停') });
    useUserStore.setState({ activeWorkout: before });
    command({ ...scope, kind: 'edit', setId: b, patch: { weightKg: 55 } });
    expect(reuse(scope, proposal).status).toBe('blocked');
    const updated = workoutSetReuse(row(), b)!;
    command({ ...scope, kind: 'undo', setId: a });
    expect(workoutSetReuse(row(), b)).toBeUndefined();
    expect(reuse(scope, updated).status).toBe('blocked');
    command(confirm);
    const renewed = workoutSetReuse(row(), b)!;
    command({ ...scope, kind: 'reorder', setIds: [b, a, c] });
    expect(reuse(scope, renewed).status).toBe('blocked');
    command({ ...scope, kind: 'reorder', setIds: [a, b, c] });
    const restored = workoutSetReuse(row(), b)!;
    command({ ...scope, kind: 'remove', setId: a, allowConfirmed: true });
    expect(reuse(scope, restored).status).toBe('blocked');
    expect(row().sets[0]).toMatchObject({ id: b, weightKg: 55 });
  });

  it('可以新增与删除逐组行', () => {
    startDraft();
    const draft = useUserStore.getState().activeWorkout!;
    const first = draft.exercises[0]!;
    useUserStore.getState().addWorkoutSet(first.planExerciseId, 'drop');
    useUserStore.getState().addWorkoutSet(first.planExerciseId, 'warmup');
    let sets = useUserStore.getState().activeWorkout!.exercises[0]!.sets!;
    expect(sets.map((set) => set.type)).toEqual(['working', 'working', 'working', 'drop', 'warmup']);

    useUserStore.getState().removeWorkoutSet(first.planExerciseId, sets[3]!.id);
    sets = useUserStore.getState().activeWorkout!.exercises[0]!.sets!;
    expect(sets).toHaveLength(4);
    expect(sets.some((set) => set.type === 'drop')).toBe(false);
  });

  it('确认使用当下输入并原子更新，合法未确认数字和清空跨恢复保留', async () => {
    startDraft();
    const actions = useUserStore.getState();
    const draft = actions.activeWorkout!;
    const first = draft.exercises[0]!;
    const scope = { draftId: draft.id, exerciseInstanceId: first.exerciseInstanceId };
    const [working, decimal, blank] = first.sets;
    const confirm = { ...scope, kind: 'confirm', setId: working!.id, confirmedAt: '2026-08-05T10:00:00.000Z' } as const;
    actions.applyWorkoutSetCommand({ ...scope, kind: 'edit', setId: working!.id, patch: { weightKg: 40 } });
    const before = useUserStore.getState().activeWorkout!;
    expect(actions.applyWorkoutSetCommand({ ...confirm, patch: { weightKg: 62.5, reps: 0 } })).toMatchObject({ status: 'blocked' });
    expect(useUserStore.getState().activeWorkout).toBe(before);
    expect(actions.applyWorkoutSetCommand({ ...confirm, patch: { weightKg: 62.5, reps: 21 } }).status).toBe('changed');
    actions.applyWorkoutSetCommand({ ...scope, kind: 'edit', setId: decimal!.id, patch: { weightKg: 17.5 } });
    actions.applyWorkoutSetCommand({ ...scope, kind: 'edit', setId: blank!.id, patch: { weightKg: 0 } });
    await useUserStore.persist.rehydrate();
    const restored = useUserStore.getState().activeWorkout!.exercises[0]!.sets;
    expect(restored[0]).toMatchObject({ weightKg: 62.5, reps: 21, confirmedAt: confirm.confirmedAt });
    expect(restored[1]).toMatchObject({ weightKg: 17.5 });
    expect(restored[1]).not.toHaveProperty('confirmedAt');
    expect(restored[2]).toMatchObject({ weightKg: 0 });
    actions.applyWorkoutSetCommand({ ...scope, kind: 'edit', setId: blank!.id, patch: { weightKg: null } });
    await useUserStore.persist.rehydrate();
    expect(useUserStore.getState().activeWorkout!.exercises[0]!.sets[2]).not.toHaveProperty('weightKg');
  });

  it('计时动作添加计时组并支持时长', () => {
    startDraft();
    const draft = useUserStore.getState().activeWorkout!;
    const second = draft.exercises[1]!;
    useUserStore.getState().addWorkoutSet(second.planExerciseId, 'timed');
    const sets = useUserStore.getState().activeWorkout!.exercises[1]!.sets!;
    const timed = sets[sets.length - 1]!;
    expect(timed.type).toBe('timed');
    useUserStore.getState().updateWorkoutSet(second.planExerciseId, timed.id, { durationSeconds: 45 });
    expect(useUserStore.getState().activeWorkout!.exercises[1]!.sets![sets.length - 1]).toMatchObject({ durationSeconds: 45 });
  });

  it('完成打卡后日志保存逐组数据与累计休息秒数', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-05T10:00:00.000Z'));
    const plan = startDraft();
    vi.setSystemTime(new Date('2026-08-05T10:00:45.000Z'));
    useUserStore.getState().startRestTimer();
    vi.setSystemTime(new Date('2026-08-05T10:01:30.000Z'));
    useUserStore.getState().stopRestTimer();
    useUserStore.getState().startRestTimer();
    vi.setSystemTime(new Date('2026-08-05T10:01:40.000Z'));
    const draft = useUserStore.getState().activeWorkout!;
    for (const item of draft.exercises) {
      useUserStore.getState().updateWorkoutExercise(item.planExerciseId, { completed: true });
    }
    useUserStore.getState().completeWorkout();

    const log = useUserStore.getState().workoutLogs[0]!;
    expect(log.exercises[0]!.sets).toHaveLength(3);
    expect(log.exercises[0]).toMatchObject({ setModel: 'confirmed', plannedSetCount: 3 });
    expect(readRecordedExercise(log.exercises[0]!)?.summary.actualSets).toBe(3);
    expect(log.restSeconds).toBe(55);
    expect(useUserStore.getState().activeWorkout).toBeNull();
    expect(useUserStore.getState().plans[0]!.currentSessionIndex).toBe(1);
    expect(plan.cycleNumber).toBe(1);
  });

  it('固定关联动作的处方目标，换动作结算前一段，旧结束与重复结束都不重复写入', () => {
    vi.useFakeTimers({ now: new Date('2026-08-05T10:00:00.000Z') });
    const plan = startDraft([60, 120]);
    const actions = useUserStore.getState();
    actions.startRestTimer({ planExerciseId: 'pe1', nowIso: '2026-08-05T10:00:00.000Z' });
    const first = useUserStore.getState().activeWorkout!.rest!;
    expect(first).toMatchObject({ planExerciseId: 'pe1', targetSeconds: 60, addedSeconds: 0 });
    actions.startRestTimer({ planExerciseId: 'pe1', targetSeconds: 75, nowIso: '2026-08-05T10:00:01.000Z' });
    expect(useUserStore.getState().activeWorkout!.rest).toBe(first);
    actions.startRestTimer({ planExerciseId: 'pe2', nowIso: '2026-08-05T10:01:00.000Z' });
    const second = useUserStore.getState().activeWorkout!;
    expect(second).toMatchObject({ restSeconds: 60, rest: { planExerciseId: 'pe2', targetSeconds: 120, addedSeconds: 0 } });
    actions.stopRestTimer({ restId: first.id, nowIso: '2026-08-05T10:01:01.000Z' });
    expect(useUserStore.getState().activeWorkout).toBe(second);
    actions.stopRestTimer({ restId: second.rest!.id, nowIso: '2026-08-05T10:01:01.000Z' });
    const settled = useUserStore.getState().activeWorkout!;
    expect(settled.rest).toBeUndefined();
    expect(settled.restSeconds).toBe(61);
    actions.stopRestTimer({ nowIso: '2026-08-05T10:01:05.000Z' });
    expect(useUserStore.getState().activeWorkout).toBe(settled);
    expect(useUserStore.getState().plans[0]!.currentSessionIndex).toBe(plan.currentSessionIndex);
  });

  it('未设的动作默认休息 90 秒，明确为零的动作既不会发起也不会中断已有休息', () => {
    vi.useFakeTimers({ now: new Date('2026-08-05T10:00:00.000Z') });
    startDraft([undefined, 0]);
    const actions = useUserStore.getState();

    actions.startRestTimer({ planExerciseId: 'pe2', nowIso: '2026-08-05T10:00:00.000Z' });
    expect(useUserStore.getState().activeWorkout!.rest).toBeUndefined();
    actions.startRestTimer({ planExerciseId: 'pe1', nowIso: '2026-08-05T10:00:00.000Z' });
    const rest = useUserStore.getState().activeWorkout!.rest!;
    expect(rest).toMatchObject({ planExerciseId: 'pe1', targetSeconds: 90 });
    actions.startRestTimer({ planExerciseId: 'pe2', nowIso: '2026-08-05T10:00:10.000Z' });
    expect(useUserStore.getState().activeWorkout!.rest).toBe(rest);
  });

  it('休息目标为零不开始，加时只影响当段，前后台按时间差计算并防止回拨负累计', () => {
    vi.useFakeTimers({ now: new Date('2026-08-05T10:00:00.000Z') });
    startDraft();
    const actions = useUserStore.getState();
    const draft = actions.activeWorkout!;
    const start = '2026-08-05T10:00:00.000Z';
    actions.startRestTimer({ targetSeconds: 0, nowIso: start });
    expect(useUserStore.getState().activeWorkout).toBe(draft);
    actions.startRestTimer({ targetSeconds: 45, nowIso: start });
    const rest = useUserStore.getState().activeWorkout!.rest!;
    actions.extendRestTimer(15, rest.id);
    const extended = useUserStore.getState().activeWorkout!;
    expect(workoutRestTiming(extended, '2026-08-05T10:00:10.000Z')).toEqual({ elapsedSeconds: 10, remainingSeconds: 50, cumulativeSeconds: 10 });
    expect(workoutRestTiming(extended, '2026-08-05T10:02:10.000Z')).toEqual({ elapsedSeconds: 130, remainingSeconds: 0, cumulativeSeconds: 130 });
    actions.stopRestTimer({ restId: rest.id, nowIso: '2026-08-05T09:59:59.000Z' });
    expect(useUserStore.getState().activeWorkout).toBe(extended);
    expect(useUserStore.getState().activeWorkout!.restSeconds).toBeUndefined();
    expect(workoutRestTiming(extended, '2026-08-05T09:59:59.000Z').cumulativeSeconds).toBe(0);
    actions.stopRestTimer({ restId: rest.id, nowIso: '2026-08-05T10:02:10.000Z' });
    expect(useUserStore.getState().activeWorkout!.restSeconds).toBe(130);
    actions.startRestTimer({ targetSeconds: 120, nowIso: '2026-08-05T10:02:11.000Z' });
    expect(useUserStore.getState().activeWorkout!.rest).toMatchObject({ targetSeconds: 120, addedSeconds: 0 });
  });

  it('休息超时后二十秒再加时给足十五秒，原段和实际累计都继续', () => {
    vi.useFakeTimers({ now: new Date('2026-08-05T10:00:00.000Z') });
    startDraft();
    const actions = useUserStore.getState();
    actions.startRestTimer({ targetSeconds: 45 });
    const original = useUserStore.getState().activeWorkout!.rest!;
    const expired = '2026-08-05T10:01:05.000Z';
    vi.setSystemTime(expired);
    actions.extendRestTimer(15, original.id);
    const extended = useUserStore.getState().activeWorkout!;
    expect(extended.rest).toEqual({ ...original, addedSeconds: 35 });
    expect(workoutRestTiming(extended, expired)).toEqual({ elapsedSeconds: 65, remainingSeconds: 15, cumulativeSeconds: 65 });

    const afterNextDeadline = '2026-08-05T10:01:24.200Z';
    vi.setSystemTime(afterNextDeadline);
    actions.extendRestTimer(15, original.id);
    const rounded = useUserStore.getState().activeWorkout!;
    expect(rounded.rest).toEqual({ ...original, addedSeconds: 55 });
    expect(workoutRestTiming(rounded, '2026-08-05T10:01:39.200Z').remainingSeconds).toBe(1);
    expect(workoutRestTiming(rounded, '2026-08-05T10:01:40.000Z').remainingSeconds).toBe(0);
    actions.stopRestTimer({ restId: original.id, nowIso: '2026-08-05T10:01:29.000Z' });
    expect(useUserStore.getState().activeWorkout).toMatchObject({ restSeconds: 89 });
    expect(useUserStore.getState().activeWorkout?.rest).toBeUndefined();
  });

  it('逐组确认原子结束旧段，按训练开始时的处方为后续组新建，零目标与末组无新段', () => {
    vi.useFakeTimers();
    vi.setSystemTime('2026-08-05T10:00:00.000Z');
    const plan = startDraft([45, 0]);
    const draft = useUserStore.getState().activeWorkout!;
    const [first, second] = draft.exercises;
    const firstScope = { draftId: draft.id, exerciseInstanceId: first!.exerciseInstanceId };
    const confirm = (setId: string, scope = firstScope) => useUserStore.getState().applyWorkoutSetCommand({
      ...scope, kind: 'confirm', setId, confirmedAt: new Date().toISOString(), patch: { weightKg: 60, reps: 10 },
    });
    const { sessions } = plan;
    // 模拟同步改变原计划，但本机仍继续既有草稿。
    useUserStore.setState({ plans: [{ ...plan, sessions: sessions.map((session) => ({ ...session, exercises: session.exercises.map((item) =>
      ({ ...item, prescription: { ...item.prescription, restSeconds: 120 } })),
    })) }] });

    const [one, two, three] = first!.sets;
    expect(confirm(one!.id).status).toBe('changed');
    const initialRest = useUserStore.getState().activeWorkout!.rest!;
    expect(initialRest).toMatchObject({ sourceSetId: one!.id, planExerciseId: first!.planExerciseId, targetSeconds: 45 });
    vi.setSystemTime('2026-08-05T10:00:10.000Z');
    expect(confirm(one!.id).status).toBe('unchanged');
    expect(useUserStore.getState().activeWorkout!.rest).toBe(initialRest);
    useUserStore.getState().extendRestTimer(15, initialRest.id);
    expect(workoutRestTiming(useUserStore.getState().activeWorkout!, new Date().toISOString()).remainingSeconds).toBe(50);

    expect(confirm(two!.id).status).toBe('changed');
    expect(useUserStore.getState().activeWorkout).toMatchObject({ restSeconds: 10, rest: { sourceSetId: two!.id, targetSeconds: 45, addedSeconds: 0 } });
    vi.setSystemTime('2026-08-05T10:00:25.000Z');
    expect(confirm(three!.id).status).toBe('changed');
    expect(useUserStore.getState().activeWorkout).toMatchObject({ restSeconds: 25, rest: { sourceSetId: three!.id, targetSeconds: 45 } });
    useUserStore.getState().stopRestTimer({ restId: initialRest.id });
    expect(useUserStore.getState().activeWorkout!.rest?.sourceSetId).toBe(three!.id);

    vi.setSystemTime('2026-08-05T10:00:40.000Z');
    const secondScope = { draftId: draft.id, exerciseInstanceId: second!.exerciseInstanceId };
    for (const set of second!.sets) {
      expect(confirm(set.id, secondScope).status).toBe('changed');
      expect(useUserStore.getState().activeWorkout).toMatchObject({ restSeconds: 40 });
      expect(useUserStore.getState().activeWorkout!.rest).toBeUndefined();
    }
  });

  it('只撤销仍活动的来源段，部分结束或跳过使后续组为空时结清，非零最终组也不启动', () => {
    vi.useFakeTimers();
    vi.setSystemTime('2026-08-05T10:00:00.000Z');
    startDraft();
    const { id: draftId, exercises: [first, second] } = useUserStore.getState().activeWorkout!;
    const actions = useUserStore.getState();
    const scope = { draftId, exerciseInstanceId: first!.exerciseInstanceId };
    const other = { draftId, exerciseInstanceId: second!.exerciseInstanceId };
    const [one, two, three] = first!.sets;
    const confirm = (setId: string) => actions.applyWorkoutSetCommand({ ...scope, kind: 'confirm', setId, confirmedAt: new Date().toISOString() });

    confirm(one!.id);
    confirm(two!.id);
    const rest = useUserStore.getState().activeWorkout!.rest!;
    vi.setSystemTime('2026-08-05T10:00:07.000Z');
    actions.applyWorkoutSetCommand({ ...scope, kind: 'undo', setId: one!.id });
    expect(useUserStore.getState().activeWorkout!.rest).toBe(rest);
    actions.applyWorkoutSetCommand({ ...scope, kind: 'undo', setId: two!.id });
    expect(useUserStore.getState().activeWorkout).toMatchObject({ restSeconds: 7 });
    expect(useUserStore.getState().activeWorkout!.rest).toBeUndefined();

    confirm(one!.id);
    actions.removeWorkoutSet(first!.planExerciseId, one!.id, scope, true);
    expect(useUserStore.getState().activeWorkout!.rest).toBeUndefined();
    confirm(two!.id);
    actions.applyWorkoutSetCommand({ ...scope, kind: 'finish-partial' });
    expect(useUserStore.getState().activeWorkout!.rest?.sourceSetId).toBe(two!.id);
    actions.applyWorkoutSetCommand({ ...other, kind: 'skip' });
    expect(useUserStore.getState().activeWorkout!.rest).toBeUndefined();

    actions.applyWorkoutSetCommand({ ...scope, kind: 'reopen' });
    expect(confirm(three!.id).status).toBe('changed');
    expect(useUserStore.getState().activeWorkout!.exercises[0]!.restTargetSeconds).toBe(90);
    expect(useUserStore.getState().activeWorkout!.rest).toBeUndefined();
  });

  it('连续替换保留已确认组、原计划关联和休息来源，临时动作与实际日志可经备份和模拟同步恢复', async () => {
    vi.useFakeTimers();
    vi.setSystemTime('2026-08-05T10:00:00.000Z');
    const { plan } = makePlan([45, 0]);
    const actions = useUserStore.getState();
    actions.updatePlan(plan.id, { sessions: plan.sessions.map((session) => ({
      ...session,
      exercises: session.exercises.map((item) => item.id === 'pe1'
        ? { ...item, prescription: { ...item.prescription, sets: 4 } } : item),
    })) });
    const beforePlan = useUserStore.getState().plans.find(({ id }) => id === plan.id)!;
    const previous = makePartialWorkoutLog();
    useUserStore.setState({ workoutLogs: [{
      ...previous, completedAt: '2026-08-04T10:00:00.000Z',
      exercises: [{
        planExerciseId: 'previous-dumbbell', exerciseId: '0289', chineseNameSnapshot: '哑铃卧推', englishNameSnapshot: 'Dumbbell Press',
        completed: true, sets: [{ id: 'ref-first', type: 'working', reps: 9, weightKg: 17.5 }, { id: 'ref-last', type: 'working', reps: 7, weightKg: 20 }],
      }],
    }] });
    actions.activatePlan(plan.id);
    actions.startWorkout(plan.id);
    const draft = useUserStore.getState().activeWorkout!;
    const bench = draft.exercises[0]!;
    const squat = draft.exercises[1]!;
    const benchScope = { draftId: draft.id, exerciseInstanceId: bench.exerciseInstanceId };
    const [one, two, three] = bench.sets;
    const confirm = (item: typeof bench, setId: string, patch?: { reps: number; weightKg: number }) => actions.applyWorkoutSetCommand({
      draftId: draft.id, exerciseInstanceId: item.exerciseInstanceId, kind: 'confirm', setId, confirmedAt: new Date().toISOString(),
      ...(patch ? { patch } : {}),
    });
    confirm(bench, one!.id, { weightKg: 60, reps: 8 });
    confirm(bench, two!.id, { weightKg: 60, reps: 8 });
    actions.updateWorkoutSet('pe1', three!.id, { weightKg: 70, reps: 12 }, benchScope);
    actions.addWorkoutSet('pe1', 'warmup', benchScope);
    const original = useUserStore.getState().activeWorkout!.exercises[0]!;
    const rest = useUserStore.getState().activeWorkout!.rest!;
    const beforeReplacement = workoutSetReuse(original, three!.id)!;
    const change = { draftId: draft.id, exercise: original, exerciseId: '0289' };
    expect(actions.replaceWorkoutExercise(change)).toMatchObject({ status: 'blocked', message: expect.stringContaining('剩余组') });
    expect(actions.replaceWorkoutExercise({ ...change, exerciseId: '1271', transferRemaining: true })).toMatchObject({ status: 'blocked' });
    expect(actions.replaceWorkoutExercise({ ...change, transferRemaining: true }).status).toBe('changed');
    const firstSplit = useUserStore.getState().activeWorkout!;
    const [retained, dumbbell] = firstSplit.exercises;
    expect(retained).toMatchObject({
      exerciseInstanceId: bench.exerciseInstanceId, exerciseId: '0025', chineseNameSnapshot: bench.chineseNameSnapshot,
      sets: [expect.objectContaining({ id: one!.id, weightKg: 60 }), expect.objectContaining({ id: two!.id, weightKg: 60 })],
      plannedSetCount: 2,
    });
    expect(dumbbell).toMatchObject({
      planExerciseId: 'pe1', exerciseId: '0289', plannedSetCount: 2, restTargetSeconds: 45, prescriptionTargets: { repMin: 8, repMax: 12 },
      source: { kind: 'replacement', originalExerciseId: '0025' },
    });
    expect(dumbbell!.sets.map(({ type, reps, weightKg }) => [type, reps, weightKg]))
      .toEqual([['working', 9, 17.5], ['working', 7, 20], ['warmup', undefined, undefined]]);
    expect(workoutSetReuse(dumbbell!, dumbbell!.sets[0]!.id)).toBeUndefined();
    expect(actions.applyWorkoutSetReuse(benchScope, beforeReplacement).status).toBe('blocked');
    expect(firstSplit.rest).toEqual(rest);

    expect(confirm(dumbbell!, dumbbell!.sets[0]!.id).status).toBe('changed');
    const firstReplacement = useUserStore.getState().activeWorkout!.exercises[1]!;
    expect(actions.replaceWorkoutExercise({ ...change, exercise: firstReplacement, exerciseId: '0662', transferRemaining: true }).status).toBe('changed');
    const secondSplit = useUserStore.getState().activeWorkout!;
    expect(secondSplit.exercises.slice(0, 3).map(({ planExerciseId, exerciseId, plannedSetCount }) => [planExerciseId, exerciseId, plannedSetCount]))
      .toEqual([['pe1', '0025', 2], ['pe1', '0289', 1], ['pe1', '0662', 1]]);
    expect(secondSplit.exercises[2]).toMatchObject({ source: { kind: 'replacement', originalExerciseId: '0025' } });
    expect(workoutRestOwner(secondSplit)?.exerciseInstanceId).toBe(dumbbell!.exerciseInstanceId);

    expect(actions.addWorkoutExercise(draft.id, 2, '0294').status).toBe('changed');
    expect(actions.addWorkoutExercise(draft.id, 2, '0294').status).toBe('blocked');
    expect(actions.moveWorkoutExercise({ draftId: draft.id, exerciseInstanceId: squat.exerciseInstanceId }).status).toBe('changed');
    actions.applyWorkoutSetCommand({ draftId: draft.id, exerciseInstanceId: squat.exerciseInstanceId, kind: 'skip' });
    const ready = useUserStore.getState().activeWorkout!;
    const extra = ready.exercises.at(-2)!;
    expect(extra).toMatchObject({ exerciseId: '0294', source: { kind: 'temporary' }, plannedSetCount: 0 });
    expect(extra).not.toHaveProperty('planExerciseId');
    expect(useUserStore.getState().plans.find(({ id }) => id === plan.id)).toEqual(beforePlan);
    expect(new Set(ready.exercises.map(({ exerciseInstanceId }) => exerciseInstanceId)).size).toBe(ready.exercises.length);
    expect(confirm(extra, extra.sets[0]!.id, { reps: 10, weightKg: 8 }).status).toBe('changed');
    const state = partializeUserState(useUserStore.getState());
    await useUserStore.persist.rehydrate();
    expect(useUserStore.getState().activeWorkout).toEqual(state.activeWorkout);

    let remote = exportBackup(state, new Date().toISOString());
    const config = { baseUrl: 'https://example.com/dav', username: 'fixture', password: 'fixture' };
    const fetchImpl: FetchLike = async (_url, request) => {
      if (request.method === 'PUT') remote = request.body!;
      return { status: 200, headers: { get: (name) => name === 'ETag' ? '"fixture-v1"' : null }, text: async () => remote };
    };
    expect(parseBackup(remote)).toMatchObject({ stateVersion: USER_STATE_VERSION, data: { activeWorkout: state.activeWorkout } });
    await applyMergeSync(state, config, new Date().toISOString(), fetchImpl);
    expect((await downloadBackup(config, fetchImpl)).backup.activeWorkout).toEqual(state.activeWorkout);

    const review = useUserStore.getState().activeWorkout!;
    expect(await actions.completeWorkout({ draftId: draft.id, reviewedDraft: review })).toMatchObject({ status: 'completed' });
    const saved = useUserStore.getState().workoutLogs.find(({ sourceDraftId }) => sourceDraftId === draft.id)!;
    expect(saved.exercises.map(({ exerciseId, completed, skipped }) => [exerciseId, completed, skipped]))
      .toEqual([['0025', true, undefined], ['0289', true, undefined], ['0662', false, undefined], ['0294', true, undefined], [squat.exerciseId, false, true]]);
    expect(saved.exercises[1]).toMatchObject({ planExerciseId: 'pe1', exerciseInstanceId: dumbbell!.exerciseInstanceId,
      source: { kind: 'replacement', originalExerciseId: '0025' }, sets: [{ weightKg: 17.5, reps: 9 }] });
    expect(useUserStore.getState().plans.find(({ id }) => id === plan.id)).toMatchObject({ sessions: beforePlan.sessions, currentSessionIndex: 1 });
  });

  it('未做动作原位置换并取消原手动休息，全部跳过后仍拒绝打卡', async () => {
    const plan = startDraft([45, 0]);
    const actions = useUserStore.getState();
    const draft = actions.activeWorkout!;
    const exercise = draft.exercises[0]!;
    actions.startRestTimer({ scope: { draftId: draft.id, exerciseInstanceId: exercise.exerciseInstanceId } });
    expect(actions.replaceWorkoutExercise({ draftId: draft.id, exercise, exerciseId: '0289' }).status).toBe('changed');
    const swapped = useUserStore.getState().activeWorkout!;
    expect(swapped.exercises.map(({ exerciseId }) => exerciseId)).toEqual(['0289', draft.exercises[1]!.exerciseId]);
    expect(swapped.exercises[0]?.exerciseInstanceId).not.toBe(exercise.exerciseInstanceId);
    expect(swapped.rest).toBeUndefined();
    for (const item of swapped.exercises) {
      actions.applyWorkoutSetCommand({ draftId: draft.id, exerciseInstanceId: item.exerciseInstanceId, kind: 'skip' });
    }
    actions.startRestTimer({ scope: { draftId: draft.id, exerciseInstanceId: swapped.exercises[0]!.exerciseInstanceId } });
    expect(useUserStore.getState().activeWorkout!.rest).toBeUndefined();
    expect(await actions.completeWorkout({ draftId: draft.id })).toMatchObject({ status: 'blocked' });
    expect(useUserStore.getState().activeWorkout).not.toBeNull();
    expect(useUserStore.getState().plans.find(({ id }) => id === plan.id)?.currentSessionIndex).toBe(0);
  });

  it('旧整项勾选原子确认组，撤销后可编辑且仅生成一次日志', async () => {
    startDraft();
    const actions = useUserStore.getState();
    const draft = actions.activeWorkout!;
    const first = draft.exercises[0]!;
    const removedReps = first.sets[2]!.id;
    actions.updateWorkoutSet(first.planExerciseId, removedReps, { reps: null });
    expect(actions.updateWorkoutExercise(first.planExerciseId, { completed: true })).toMatchObject({ status: 'blocked', message: '第 3 组：次数须为正整数。' });
    expect(useUserStore.getState().activeWorkout!.exercises[0]!.sets.every(({ confirmedAt }) => confirmedAt === undefined)).toBe(true);
    actions.updateWorkoutSet(first.planExerciseId, removedReps, { reps: 10 });
    expect(actions.updateWorkoutExercise(first.planExerciseId, { completed: true }).status).toBe('changed');
    expect(actions.updateWorkoutExercise(first.planExerciseId, { completed: true }).status).toBe('unchanged');
    expect(actions.updateWorkoutSet(first.planExerciseId, removedReps, { reps: 11 }).status).toBe('blocked');
    actions.updateWorkoutExercise(first.planExerciseId, { completed: false });
    expect(actions.updateWorkoutSet(first.planExerciseId, removedReps, { reps: 11 }).status).toBe('changed');
    actions.updateWorkoutExercise(first.planExerciseId, { completed: true });
    await actions.completeWorkout();
    await actions.completeWorkout({ draftId: draft.id });
    expect(useUserStore.getState().workoutLogs).toHaveLength(1);
  });

  it('开始下一练时带出上一次同动作记录', async () => {
    startDraft();
    const draft = useUserStore.getState().activeWorkout!;
    for (const item of draft.exercises) {
      for (const set of item.sets ?? []) {
        if (set.type === 'working') {
          useUserStore.getState().updateWorkoutSet(item.planExerciseId, set.id, { reps: 10, weightKg: 50 });
        }
      }
      useUserStore.getState().updateWorkoutExercise(item.planExerciseId, { completed: true });
    }
    await useUserStore.getState().completeWorkout();

    // 进入第 2 练（动作 bench），草稿应带出上次的逐组重量
    useUserStore.getState().startWorkout(useUserStore.getState().plans[0]!.id);
    const nextDraft = useUserStore.getState().activeWorkout!;
    const bench = nextDraft.exercises.find((item) => item.exerciseId === '0025')!;
    expect(bench.sets![0]).toMatchObject({ weightKg: 50 });
  });

  it('乱序导入后开练使用当时完成的最新记录，并跳过未完成动作', () => {
    const base = makePartialWorkoutLog();
    const entry = base.exercises[0]!;
    const history = (id: string, completedAt: string, weightKg: number, completed = true) => ({
      ...base, id, completedAt,
      exercises: [{ ...entry, exerciseId: '0025', completed, sets: [{ id: 'reference', type: 'working' as const, reps: 10, weightKg }] }],
    });
    useUserStore.setState({ workoutLogs: [
      history('newer', '2026-08-05T01:30:00-03:00', 55),
      history('unfinished', '2026-08-05T06:00:00.000Z', 1000, false),
      history('earlier', '2026-08-05T09:00:00+07:00', 25),
    ] });
    startDraft();
    expect(useUserStore.getState().activeWorkout!.exercises[0]!.sets?.map(({ weightKg }) => weightKg)).toEqual([55, 55, 55]);
  });

  it('已删除所有组的普通动作不能勾选，也不会用处方补出历史数据', async () => {
    startDraft();
    const state = useUserStore.getState();
    const exercise = state.activeWorkout!.exercises[0]!;
    state.updateWorkoutSet(exercise.planExerciseId, exercise.sets![0]!.id, { reps: 10, weightKg: 40 });
    for (const set of exercise.sets!) state.removeWorkoutSet(exercise.planExerciseId, set.id);
    expect(state.updateWorkoutExercise(exercise.planExerciseId, { completed: true }).status).toBe('blocked');
    expect(await state.completeWorkout()).toMatchObject({ status: 'blocked' });
    expect(useUserStore.getState().workoutLogs).toEqual([]);
    expect(useUserStore.getState().activeWorkout!.exercises[0]!.sets).toEqual([]);
  });

  it('逐组命令保留部分结果，历史与 AI 对新旧记录使用同一投影', async () => {
    startDraft();
    const actions = useUserStore.getState();
    const draft = actions.activeWorkout!;
    const exercise = draft.exercises[0]!;
    const scope = { draftId: draft.id, exerciseInstanceId: exercise.exerciseInstanceId };
    const setId = exercise.sets[0]!.id;
    actions.applyWorkoutSetCommand({ ...scope, kind: 'edit', setId, patch: { reps: 10, weightKg: 20 } });
    actions.applyWorkoutSetCommand({ ...scope, kind: 'confirm', setId, confirmedAt: '2026-08-05T10:00:00.000Z' });
    expect(await actions.completeWorkout()).toMatchObject({ status: 'blocked' });
    actions.applyWorkoutSetCommand({ ...scope, kind: 'finish-partial' });
    expect(await actions.completeWorkout()).toMatchObject({ status: 'completed' });
    const actual = useUserStore.getState().workoutLogs[0]!;
    if (actual.source !== 'plan') throw new Error('样例应为计划训练记录');
    expect(actual.exercises[0]).toMatchObject({ setModel: 'confirmed', plannedSetCount: 3, sets: [{ id: setId }] });
    expect(actual.exercises[0]?.sets).toHaveLength(1);
    expect(actual.exercises[1]?.sets).toBeUndefined();
    const legacy = makePartialWorkoutLog();
    const logs = [legacy, actual];
    expect(computeTrainingVolume(logs)).toEqual({ totalSets: 5, totalVolumeKg: 200 });
    const { payload } = buildAITrainingContext(logs, logs.map(({ id }) => id), 'analysis');
    expect(payload.workouts).toEqual(expect.arrayContaining([
      expect.objectContaining({ localDate: actual.localDate, source: 'plan', completedActions: 1, effectiveSets: 1, volumeKg: 200 }),
      expect.objectContaining({ localDate: legacy.localDate, source: 'plan', completedActions: 1, effectiveSets: 4, volumeKg: null }),
    ]));
    await useUserStore.persist.rehydrate();
    expect(computeTrainingVolume([...useUserStore.getState().workoutLogs, legacy])).toEqual({ totalSets: 5, totalVolumeKg: 200 });
    expect(actions.applyWorkoutSetCommand({ ...scope, kind: 'undo', setId }).status).toBe('blocked');
  });

  it('旧无组却已勾选的汇总可还原，不能被加组覆盖或注入新组快照', async () => {
    startDraft();
    const actions = useUserStore.getState();
    const draft = actions.activeWorkout!;
    const first = draft.exercises[0]!;
    const legacyAggregate = { completed: true, exerciseId: 'spoofed', sets: [{ id: 'spoofed' }] };
    useUserStore.setState({ activeWorkout: { ...draft, exercises: [
      { ...first, sets: [], plannedSetCount: 0, legacyAggregate }, ...draft.exercises.slice(1),
    ] } });
    expect(actions.addWorkoutSet(first.planExerciseId, 'working').status).toBe('blocked');
    expect(actions.updateWorkoutExercise(first.planExerciseId, { completed: false }).status).toBe('changed');
    expect(actions.updateWorkoutExercise(first.planExerciseId, { completed: true }).status).toBe('changed');
    expect(await actions.completeWorkout()).toMatchObject({ status: 'completed' });
    const log = useUserStore.getState().workoutLogs[0]!;
    expect(log.exercises[0]).toMatchObject({ exerciseId: first.exerciseId, completed: true });
    expect(log.exercises[0]?.sets).toBeUndefined();
    expect(summarizeWorkoutLog(log)).toEqual({ exerciseCount: 1, totalSets: 0, totalVolumeKg: null });
  });
});
