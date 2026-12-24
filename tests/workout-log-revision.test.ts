import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { workoutLogRowDisplay } from '@/components/training/workout-log-display';
import { buildMuscleVolumeSnapshot } from '@/services/muscle-volume-service';
import { workoutPersonalRecords } from '@/services/personal-record-service';
import { computeTrainingVolume, trainingLogsForDate } from '@/services/statistics-service';
import { latestWorkoutExerciseReferences } from '@/services/training-cycle-service';
import {
  mergeWorkoutLogRevisions, parseWorkoutLogRevisions, prepareWorkoutLogRevision, previewWorkoutLogRevision,
  resolveWorkoutLogHistory, resolveWorkoutVolumeTarget, workoutLogEditableRows, workoutVolumeGaps, type WorkoutLogRevisionRequest,
} from '@/services/workout-log-revision-service';
import { workoutSummary } from '@/services/workout-summary-service';
import { selectEffectiveWorkoutLogs, selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import type { FreeWorkoutLog, PlanWorkoutLog, WorkoutLogRevision } from '@/types/training';

const storageKey = 'kinetic-atlas-user-v1';
const storage = new Map<string, string>();
let failNextWrite = false;

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      if (failNextWrite) {
        failNextWrite = false;
        throw new Error('模拟更正写入失败');
      }
      storage.set(key, value);
    },
    removeItem: async (key: string) => { storage.delete(key); },
  },
}));

const timestamp = '2026-08-02T12:00:00Z';
const exerciseKey = 'instance:press';
const original: PlanWorkoutLog = {
  id: 'log-press', source: 'plan', sourceDraftId: 'draft-press', localDate: '2026-08-01',
  startedAt: '2026-08-01T08:00:00Z', completedAt: '2026-08-01T09:00:00Z', planId: 'p', planSessionId: 's',
  planNameSnapshot: '力量训练', sessionNameSnapshot: '上肢', sessionOrderSnapshot: 0, cycleNumber: 2, completedCycle: true,
  exercises: [{
    exerciseId: '0025', exerciseInstanceId: 'press', planExerciseId: 'plan-press', completed: true, setModel: 'confirmed',
    chineseNameSnapshot: '杠铃卧推', englishNameSnapshot: 'Bench Press', plannedSetCount: 1,
    sets: [{ id: 'group', type: 'working', weightKg: 60, reps: 8, confirmedAt: '2026-08-01T08:45:00Z' }],
  }],
};

function revision(id: string, parentId: string | null, changes: WorkoutLogRevision['changes'], extra: Partial<WorkoutLogRevision> = {}): WorkoutLogRevision {
  return { id, parentId, changes, logId: original.id, createdAt: timestamp, ...extra };
}

function edit(expectedHeadId: string | null, changes: WorkoutLogRevision['changes']): WorkoutLogRevisionRequest {
  return { kind: 'edit', logId: original.id, expectedHeadId, changes };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2028, 1, 28, 23, 59, 59) });
});
afterEach(() => { vi.useRealTimers(); });

describe('不可变训练修订', () => {
  it('详情将历史汇总重量和逐组实录分开，逐组缺重或缺次数按实际显示', () => {
    const aggregate = { ...original.exercises[0]!, actualSets: 3, actualReps: 8, actualWeightKg: 72.5 };
    delete aggregate.setModel;
    delete aggregate.sets;
    expect(workoutLogRowDisplay(aggregate, [])).toMatchObject({
      details: ['3 个有效组', '汇总 8 次', '历史汇总重量 72.5 kg'],
      volumeNote: '旧记录没有逐组数据，无法计算容量。',
    });
    const detailed = { ...aggregate, actualWeightKg: 0, sets: [
      { id: 'first', type: 'working' as const, reps: 8 },
      { id: 'second', type: 'working' as const },
      { id: 'warmup', type: 'warmup' as const },
      { id: 'timed', type: 'timed' as const, durationSeconds: 40 },
    ] };
    const incomplete = { ...original, exercises: [detailed] };
    const gaps = workoutVolumeGaps([incomplete]).items;
    expect(gaps.map(({ target }) => [target?.setId, target?.field])).toEqual([
      ['first', 'weightKg'], ['second', 'weightKg'], ['second', 'reps'],
    ]);
    expect(workoutLogRowDisplay(detailed, gaps)).toMatchObject({
      details: ['2 个有效组', '计时 40 秒', '记录 8 次', '历史汇总重量 0 kg'],
      volumeNote: '缺重量、缺次数，无法计算容量。',
      recorded: { sets: detailed.sets, volumeKg: null },
    });
    expect(computeTrainingVolume([incomplete]).totalVolumeKg).toBeNull();
    expect(workoutPersonalRecords([incomplete])).toEqual([]);

    const singleEdit = revision('fill-first', null, { sets: [{ exerciseKey, setId: 'first', weightKg: 45 }] });
    const saved = resolveWorkoutLogHistory([incomplete], [singleEdit]).logs[0]!;
    const display = workoutLogRowDisplay(saved.exercises[0]!, workoutVolumeGaps([saved]).items);
    expect(display).toMatchObject({
      details: ['2 个有效组', '计时 40 秒', '记录 8 次', '记录 45 kg', '历史汇总重量 0 kg'],
      volumeNote: '缺重量、缺次数，容量只计入记录完整的组或侧。',
      recorded: { volumeKg: 360 },
    });
    expect(workoutLogRowDisplay({ ...saved.exercises[0]!, actualWeightKg: 45 }, []).details).toEqual([
      '2 个有效组', '计时 40 秒', '记录 8 次', '记录 45 kg',
    ]);
    const bothEdits = revision('fill-second', 'fill-first', { sets: [{ exerciseKey, setId: 'second', weightKg: 0, reps: 4 }] });
    const complete = resolveWorkoutLogHistory([incomplete], [singleEdit, bothEdits]).logs[0]!;
    const completeGaps = workoutVolumeGaps([complete]).items;
    expect(workoutLogRowDisplay(complete.exercises[0]!, completeGaps)).toMatchObject({
      volumeNote: null, recorded: { volumeKg: 360, volumeComplete: true },
    });
    expect(completeGaps).toEqual([]);
  });

  it('无效汇总、未完成动作和新记录不展示旧汇总重量，缺项只提示实际缺的字段', () => {
    const base = original.exercises[0]!;
    expect(workoutLogRowDisplay({ ...base, actualWeightKg: 85 }, []).details).not.toContain('历史汇总重量 85 kg');
    const legacy = { ...base, actualWeightKg: -1, completed: false };
    delete legacy.setModel;
    expect(workoutLogRowDisplay(legacy, []).details).toEqual([]);
    const repsOnly = { ...legacy, completed: true, sets: [{ id: 'one', type: 'working' as const, reps: 8 }] };
    const weightOnly = { ...repsOnly, actualWeightKg: NaN, sets: [{ id: 'two', type: 'working' as const, weightKg: 0 }] };
    const rowDisplay = (row: typeof base) => workoutLogRowDisplay(row, workoutVolumeGaps([{ ...original, exercises: [row] }]).items);
    expect(rowDisplay(repsOnly)).toMatchObject({ details: ['1 个有效组', '记录 8 次'], volumeNote: '缺重量，无法计算容量。' });
    expect(rowDisplay(weightOnly)).toMatchObject({ details: ['1 个有效组', '记录 0 kg'], volumeNote: '缺次数，无法计算容量。' });
  });

  it('同名动作按实例和原顺序定位，已做侧逐字段统计，补重后不再打开过期目标', () => {
    const first = original.exercises[0]!;
    const log: PlanWorkoutLog = { ...original, exercises: [
      { ...first, sets: [
        { id: 'warm', type: 'warmup', confirmedAt: timestamp, reps: 10 },
        { id: 'time', type: 'timed', confirmedAt: timestamp, durationSeconds: 30 },
        { id: 'unconfirmed', type: 'working', reps: 7 },
        { id: 'zero', type: 'working', confirmedAt: timestamp, weightKg: 0, reps: 8 },
        { id: 'group', type: 'drop', confirmedAt: timestamp, reps: 8 },
      ] },
      { ...first, exerciseInstanceId: 'again', sets: [
        { id: 'group', type: 'working', confirmedAt: timestamp, split: {
          left: { reps: 9, confirmed: true }, right: { reps: 8, confirmed: true },
        } },
        { id: 'only-right', type: 'working', confirmedAt: timestamp, split: {
          left: { reps: 6 }, right: { reps: 7, confirmed: true }, endedWith: 'right',
        } },
      ] },
      { ...first, exerciseInstanceId: 'skipped', completed: false, skipped: true },
    ] };
    const view = resolveWorkoutLogHistory([log], []).byLog.get(log.id)!;
    const gaps = workoutVolumeGaps([view.effective, view.effective]);
    expect(gaps).toMatchObject({ fieldCount: 4, groupCount: 3, legacyCount: 0 });
    expect(gaps.items.map(({ exerciseNumber, setNumber, side, reps }) => [exerciseNumber, setNumber, side, reps]))
      .toEqual([[1, 5, undefined, 8], [2, 1, 'left', 9], [2, 1, 'right', 8], [2, 2, 'right', 7]]);
    expect(new Set(gaps.items.map(({ key }) => key)).size).toBe(4);
    const target = gaps.items[2]!.target!;
    expect(target).toEqual({ logId: log.id, exerciseKey: 'instance:again', setId: 'group', side: 'right', field: 'weightKg' });
    expect(resolveWorkoutVolumeTarget(view, target)).toMatchObject({ status: 'ready', expectedHeadId: null });
    expect(resolveWorkoutVolumeTarget(undefined, target).status).toBe('blocked');
    expect(resolveWorkoutVolumeTarget(view, target, true).status).toBe('blocked');
    expect(resolveWorkoutVolumeTarget(view, { ...target, setId: 'only-right', side: 'left' }).status).toBe('blocked');
    expect(resolveWorkoutVolumeTarget(view, { ...target, exerciseKey }).status).toBe('blocked');
    const change = { exerciseKey: target.exerciseKey, setId: target.setId, side: target.side!, weightKg: 10 };
    const prepared = prepareWorkoutLogRevision(view, edit(null, { sets: [change] }), 'right', timestamp);
    if (prepared.status !== 'ready') throw new Error('应可更正右侧重量');
    const saved = resolveWorkoutLogHistory([log], [prepared.revision]);
    expect(workoutVolumeGaps(saved.logs)).toMatchObject({ fieldCount: 3, groupCount: 3 });
    expect(computeTrainingVolume(saved.logs).totalVolumeKg).toBe(80);
    expect(resolveWorkoutVolumeTarget(saved.byLog.get(log.id), target)).toMatchObject({ status: 'blocked', message: expect.stringContaining('已有') });
    const conflict = resolveWorkoutLogHistory([log], [prepared.revision, revision('second', null, { sets: [{ ...change, weightKg: 12 }] })]);
    expect(resolveWorkoutVolumeTarget(conflict.byLog.get(log.id), target)).toMatchObject({ status: 'blocked', message: expect.stringContaining('冲突') });
    expect(log.exercises[1]!.sets![0]!.split!.right.weightKg).toBeUndefined();
  });

  it('无唯一身份保留证据，不以名字、日期或顺序代填，旧汇总不产生假组', () => {
    const row = original.exercises[0]!;
    const missing = { id: 'same', type: 'working', reps: 8, confirmedAt: timestamp } as const;
    const unidentified = { ...row, sets: [missing] };
    delete unidentified.exerciseInstanceId;
    delete unidentified.planExerciseId;
    const legacy = { ...row, exerciseInstanceId: 'legacy', actualSets: 3, actualReps: 8 };
    delete legacy.sets;
    delete legacy.setModel;
    const log: PlanWorkoutLog = { ...original, exercises: [
      { ...row, sets: [missing] }, { ...row, sets: [missing] },
      { ...row, exerciseInstanceId: 'repeat', sets: [missing, missing] }, unidentified, legacy,
    ] };
    const gaps = workoutVolumeGaps([log]);
    expect(gaps).toMatchObject({ fieldCount: 5, groupCount: 5, legacyCount: 1 });
    expect(gaps.items.every(({ target, reason }) => !target && !!reason)).toBe(true);
    expect(gaps.items.at(-1)).toMatchObject({ kind: 'legacy', reason: '旧记录没有逐组数据' });
    expect(gaps.items.at(-1)).not.toHaveProperty('setNumber');
    const one = { ...log, exercises: [log.exercises[0]!] };
    const other = { ...one, localDate: '2026-08-02' };
    const target = workoutVolumeGaps([one]).items[0]!.target!;
    expect(workoutVolumeGaps([one], [one, other]).items[0]?.target).toBeUndefined();
    const ambiguous = resolveWorkoutLogHistory([one, other], []).byLog.get(one.id);
    expect(workoutVolumeGaps([ambiguous!.effective]).items[0]).toMatchObject({ canOpenLog: false });
    expect(workoutVolumeGaps([one]).items[0]?.target).toEqual(target);
    expect(resolveWorkoutVolumeTarget(ambiguous, target).status).toBe('blocked');
    expect(previewWorkoutLogRevision(ambiguous, edit(null, { sets: [{ exerciseKey, setId: missing.id, weightKg: 25 }] })).status).toBe('blocked');
  });

  it.each(['plan', 'free'] as const)('%s 不能改到明天，闰日零点起才可选择当天', (source) => {
    const free: FreeWorkoutLog = {
      source: 'free', id: original.id, sourceDraftId: 'free', exercises: original.exercises,
      localDate: original.localDate, startedAt: original.startedAt, completedAt: original.completedAt,
    };
    const view = resolveWorkoutLogHistory([source === 'plan' ? original : free], []).byLog.get(original.id);
    const request = edit(null, { localDate: '2028-02-29' });
    const blocked = { status: 'blocked', message: '训练日期不能晚于今天。' };
    expect(previewWorkoutLogRevision(view, request)).toEqual(blocked);
    expect(prepareWorkoutLogRevision(view, request, 'future', new Date().toISOString())).toEqual(blocked);
    vi.setSystemTime(new Date(2028, 1, 29));
    expect(previewWorkoutLogRevision(view, request)).toMatchObject({ status: 'ready', after: { localDate: '2028-02-29', source } });
    expect(previewWorkoutLogRevision(view, edit(null, { localDate: '2027-02-29' }))).toMatchObject({ status: 'blocked' });
  });

  it('旧未来修订重放保留原值，修回有效日后可作参考，撤销后不再抢占来源', () => {
    const old = revision('existing', null, { localDate: '2099-01-02', effectiveCompletedAt: '2099-01-02T09:00:00.000+08:00' });
    const cutoff = { before: new Date().toISOString() };
    const view = resolveWorkoutLogHistory([original], [old]).byLog.get(original.id)!;
    expect(view.effective).toMatchObject({ localDate: '2099-01-02', completedAt: old.changes.effectiveCompletedAt });
    const fix = prepareWorkoutLogRevision(view, edit(old.id, { localDate: '2028-02-27' }), 'fix', cutoff.before);
    if (fix.status !== 'ready') throw new Error(fix.message);
    const fixed = resolveWorkoutLogHistory([original], [fix.revision, old]);
    expect(latestWorkoutExerciseReferences(fixed.logs, ['0025'], cutoff).get('0025')?.logId).toBe(original.id);
    const undo = prepareWorkoutLogRevision(fixed.byLog.get(original.id), {
      kind: 'undo', logId: original.id, expectedHeadId: 'fix',
    }, 'restore', cutoff.before);
    if (undo.status !== 'ready') throw new Error(undo.message);
    vi.setSystemTime(new Date(2027, 0, 1));
    const replayed = resolveWorkoutLogHistory([original], parseWorkoutLogRevisions([undo.revision, old, fix.revision]));
    expect(replayed.diagnostics).toEqual([]);
    expect(replayed.logs).toEqual([view.effective]);
    expect(latestWorkoutExerciseReferences(replayed.logs, ['0025'], cutoff).has('0025')).toBe(false);
  });

  it('更正 60×8 到 62.5×8 并跨日，只在新日期进入所有生效读口，撤销追加反向事件', () => {
    const before = JSON.stringify(original);
    const request = edit(null, { localDate: '2026-08-02', sets: [{ exerciseKey, setId: 'group', weightKg: 62.5 }] });
    const fresh = resolveWorkoutLogHistory([original], []).byLog.get(original.id);
    const prepared = prepareWorkoutLogRevision(fresh, request, 'updated', timestamp);
    expect(prepared.status).toBe('ready');
    if (prepared.status !== 'ready') return;
    const history = resolveWorkoutLogHistory([original], [prepared.revision]);
    const after = history.byLog.get(original.id)!;
    expect(after.original).toBe(original);
    expect(JSON.stringify(original)).toBe(before);
    expect(after.effective).toMatchObject({ localDate: '2026-08-02', cycleNumber: 2, completedCycle: true });
    expect(trainingLogsForDate(history.logs, original.localDate)).toEqual([]);
    expect(trainingLogsForDate(history.logs, '2026-08-02')).toEqual([after.effective]);
    expect(computeTrainingVolume(history.logs)).toEqual({ totalSets: 1, totalVolumeKg: 500 });
    expect(buildMuscleVolumeSnapshot(history.logs, { range: 'latest', today: '2026-08-02' }).startDate).toBe('2026-08-02');
    expect(latestWorkoutExerciseReferences(history.logs, ['0025']).get('0025')?.sets[0]?.weightKg).toBe(62.5);
    expect(workoutPersonalRecords(history.logs)[0]?.sessions[0]?.records[0]?.value).toBe(62.5);
    expect(workoutSummary(history.logs, original.id)).toMatchObject({ durationSeconds: 3600, volumeKg: 500 });

    const revert = prepareWorkoutLogRevision(after, { kind: 'undo', logId: original.id, expectedHeadId: 'updated' }, 'undo', timestamp);
    expect(revert).toMatchObject({ status: 'ready', revision: { parentId: 'updated', undoes: 'updated' } });
    if (revert.status !== 'ready') return;
    expect(resolveWorkoutLogHistory([original], [revert.revision, prepared.revision]).logs).toEqual([original]);
  });

  it('跨夏令时使用目标当地钟点，带偏移重读仍保留当地日和原时长', () => {
    const done = new Date(2024, 2, 11, 0, 30);
    const start = new Date(done.getTime() - 3600_000);
    const dst = { ...original, startedAt: start.toISOString(), completedAt: done.toISOString(), localDate: '2024-03-11' };
    const log = resolveWorkoutLogHistory([dst], []).byLog.get(dst.id);
    const change = prepareWorkoutLogRevision(log, edit(null, { localDate: '2024-03-09' }), 'dst', timestamp);
    expect(change.status).toBe('ready');
    if (change.status !== 'ready') return;
    const next = resolveWorkoutLogHistory([dst], parseWorkoutLogRevisions(JSON.parse(JSON.stringify([change.revision])))).logs[0]!;
    if (next.source !== 'plan') throw new Error('计划修订必须保留原训练来源。');
    expect(next.localDate).toBe('2024-03-09');
    expect(Date.parse(next.completedAt)).toBe(new Date(2024, 2, 9, 0, 30).getTime());
    expect(Date.parse(next.completedAt) - Date.parse(next.startedAt)).toBe(3600_000);
    expect(dst.completedAt).toBe(done.toISOString());
  });

  it('分叉展示共同基线，确定性合并与同一决议重复同步不会重新出现冲突', () => {
    const base = revision('base', null, { sets: [{ exerciseKey, setId: 'group', weightKg: 61 }] });
    const left = revision('left', 'base', { sets: [{ exerciseKey, setId: 'group', weightKg: 62.5 }] });
    const right = revision('right', 'base', { sets: [{ exerciseKey, setId: 'group', reps: 10 }] });
    const union = mergeWorkoutLogRevisions([left, base], [right, base]);
    expect(union).toEqual(mergeWorkoutLogRevisions([right, base], [left, base]));
    const conflict = resolveWorkoutLogHistory([original], union).byLog.get(original.id)!;
    expect(conflict.headId).toBe('base');
    expect(computeTrainingVolume([conflict.effective]).totalVolumeKg).toBe(488);
    expect(conflict.branches.map(({ revisionId, log }) => [revisionId, computeTrainingVolume([log]).totalVolumeKg])).toEqual([['left', 500], ['right', 610]]);
    const staleEdit = edit('base', { sets: [{ exerciseKey, setId: 'group', reps: 9 }] });
    expect(previewWorkoutLogRevision(conflict, staleEdit)).toMatchObject({ status: 'blocked' });

    const useRight = prepareWorkoutLogRevision(conflict, { kind: 'resolve', logId: original.id, expectedHeads: ['right', 'left'], chooseRevisionId: 'right' }, 'resolved', timestamp);
    expect(useRight.status).toBe('ready');
    if (useRight.status !== 'ready') return;
    const repeated = mergeWorkoutLogRevisions(union, [useRight.revision], union, [useRight.revision]);
    const settled = resolveWorkoutLogHistory([original], repeated).byLog.get(original.id)!;
    expect(settled.branches.map(({ revisionId }) => revisionId)).toEqual(['resolved']);
    expect(computeTrainingVolume([settled.effective]).totalVolumeKg).toBe(610);
    const newHead = revision('new-head', 'left', { sets: [{ exerciseKey, setId: 'group', reps: 11 }] });
    expect(resolveWorkoutLogHistory([original], [...repeated, newHead]).byLog.get(original.id)?.branches).toHaveLength(2);
  });

  it('同 ID 不同内容、孤立或循环及无效更正只留诊断，旧汇总不产生组', () => {
    const orphan = revision('orphan', null, { sets: [{ exerciseKey, setId: 'group', reps: 9 }] }, { logId: 'missing' });
    const noParent = revision('no-parent', 'absent', { sets: [{ exerciseKey, setId: 'group', reps: 9 }] });
    const a = revision('a', 'b', { sets: [{ exerciseKey, setId: 'group', reps: 9 }] });
    const b = revision('b', 'a', { sets: [{ exerciseKey, setId: 'group', reps: 10 }] });
    const first = revision('duplicate', null, { sets: [{ exerciseKey, setId: 'group', reps: 9 }] });
    const second = revision('duplicate', null, { sets: [{ exerciseKey, setId: 'group', reps: 10 }] });
    const invalid = revision('invalid', null, { sets: [{ exerciseKey, setId: 'group', durationSeconds: 60 }] });
    const result = resolveWorkoutLogHistory([original], parseWorkoutLogRevisions([orphan, noParent, a, b, first, first, second, invalid, null]));
    expect(result.logs).toEqual([original]);
    expect(result.diagnostics.map(({ reason }) => reason).sort()).toEqual(['cycle', 'cycle', 'duplicate-id', 'duplicate-id', 'invalid-patch', 'invalid-shape', 'missing-parent', 'missing-source'].sort());
    const oldRow = { ...original.exercises[0]!, actualSets: 3, actualReps: 8, actualWeightKg: 60 };
    delete oldRow.sets;
    delete oldRow.setModel;
    const legacy = { ...original, exercises: [oldRow] };
    expect(workoutLogEditableRows(legacy)[0]).toMatchObject({ canEditSummary: true, sets: [] });
    const fixed = resolveWorkoutLogHistory([legacy], [revision('old-summary', null, { summaries: [{ exerciseKey, weightKg: 62.5 }] })]).logs[0]!;
    expect(fixed.exercises[0]?.actualWeightKg).toBe(62.5);
    expect(fixed.exercises[0]?.sets).toBeUndefined();
    expect(computeTrainingVolume([fixed])).toEqual({ totalSets: 3, totalVolumeKg: null });
  });
});

describe('训练修订写入', () => {
  it('写失败不应用、不改活动训练或成就；重试一次成功，旧确认不能覆盖已保存值', async () => {
    storage.clear();
    await useUserStore.persist.rehydrate();
    const draft = { id: 'active-free', source: 'free' as const, startedAt: timestamp, updatedAt: timestamp, exercises: [] };
    useUserStore.setState({
      workoutLogs: [original], workoutLogRevisions: [], activeWorkout: draft, pendingWorkoutSave: null,
      pendingWorkoutLogRevisionId: null, achievements: [], achievementToastQueue: [], bodyWeightRecords: [],
    });
    expect(await useUserStore.getState().retryDataWrite()).toBe(true);
    const initial = useUserStore.getState();
    const upcoming = edit(null, { localDate: '2028-02-29' });
    vi.setSystemTime(new Date(2028, 1, 29));
    expect(previewWorkoutLogRevision(selectWorkoutLogHistory(initial).byLog.get(original.id), upcoming)).toMatchObject({ status: 'ready' });
    vi.setSystemTime(new Date(2028, 1, 28, 23, 59));
    expect(await initial.saveWorkoutLogRevision(upcoming, original)).toEqual({ status: 'blocked', message: '训练日期不能晚于今天。' });
    expect(useUserStore.getState().workoutLogRevisions).toEqual([]);
    const request = edit(null, { sets: [{ exerciseKey, setId: 'group', weightKg: 62.5 }] });
    const preview = previewWorkoutLogRevision(selectWorkoutLogHistory(initial).byLog.get(original.id), request);
    expect(preview.status).toBe('ready');
    if (preview.status !== 'ready') return;
    failNextWrite = true;
    expect(await initial.saveWorkoutLogRevision(request, preview.before)).toMatchObject({ status: 'blocked' });
    expect(selectEffectiveWorkoutLogs(useUserStore.getState())).toEqual([original]);
    expect(JSON.parse(storage.get(storageKey)!).state.workoutLogRevisions).toEqual([]);
    expect(await initial.saveWorkoutLogRevision(request, preview.before)).toMatchObject({ status: 'saved' });
    const now = useUserStore.getState();
    expect(now.workoutLogs).toBe(initial.workoutLogs);
    expect(now.activeWorkout).toBe(draft);
    expect(now.plans).toBe(initial.plans);
    expect(now.achievementToastQueue).toEqual([]);
    expect(now.bodyWeightRecords).toEqual([]);
    expect(selectEffectiveWorkoutLogs(now)).toBe(selectEffectiveWorkoutLogs(now));
    expect(computeTrainingVolume(selectEffectiveWorkoutLogs(now)).totalVolumeKg).toBe(500);
    expect(await initial.saveWorkoutLogRevision(request, preview.before)).toMatchObject({ status: 'blocked' });
    expect(useUserStore.getState().workoutLogRevisions).toHaveLength(1);
  });
});
