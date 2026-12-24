import { describe, expect, it, vi } from 'vitest';
import { exportBackup, parseBackup } from '@/services/backup-service';
import { applyMergeSync, downloadBackup, type FetchLike } from '@/services/sync-service';
import { summarizeWorkoutLog } from '@/services/training-cycle-service';
import { prepareWorkoutLogRevision, previewWorkoutLogRevision, resolveWorkoutLogHistory } from '@/services/workout-log-revision-service';
import { createUserStateStorage, migratePersistedState, USER_STATE_VERSION, type PersistedUserState } from '@/stores/user-persistence';
import type { CustomExercise } from '@/types/exercise';
import type { ManualWorkoutLog, PlanWorkoutLog, WorkoutDraft, WorkoutSetDraft } from '@/types/training';

const start = '2026-03-01T10:00:00.000Z';
const end = '2026-03-01T11:00:00.000Z';
const fixtureKey = 'fixture';
const config = { baseUrl: 'https://example.invalid/dav/', username: 'fixture', password: 'fixture' };
const exercise: CustomExercise = {
  id: 'custom-split-fixture', chineseName: '合成单侧动作', exerciseType: 'compound', muscleId: 'pectoralis-major',
  equipment: 'dumbbell', laterality: 'unilateral', createdAt: start, updatedAt: start,
};
const snapshot = {
  exerciseId: exercise.id, exerciseInstanceId: 'exercise-1', chineseNameSnapshot: exercise.chineseName, englishNameSnapshot: 'Fixture press',
};
const oldSet: WorkoutSetDraft = { id: 'set-1', type: 'working', reps: 8, weightKg: 10, effort: { unit: 'rir', value: 0 }, confirmedAt: end };
const fullSet: WorkoutSetDraft = {
  id: 'set-1', type: 'working', confirmedAt: end, effort: { unit: 'rpe', value: 8.5 },
  split: { left: { reps: 8, weightKg: 10, confirmed: true }, right: { reps: 6, weightKg: 10, confirmed: true } },
};
const onlyLeft: WorkoutSetDraft = {
  id: 'set-1', type: 'working', confirmedAt: end, effort: { unit: 'rir', value: 0 },
  split: { left: { reps: 8, weightKg: 10, confirmed: true }, right: {}, endedWith: 'left' },
};

function planLog(id: string, set: WorkoutSetDraft): PlanWorkoutLog {
  return {
    id, source: 'plan', sourceDraftId: `draft-${id}`, planId: 'plan-1', planNameSnapshot: '训练计划',
    planSessionId: 'session-1', sessionNameSnapshot: '第 1 练', sessionOrderSnapshot: 0, cycleNumber: 1,
    localDate: '2026-03-01', startedAt: start, completedAt: end, completedCycle: false,
    exercises: [{ ...snapshot, planExerciseId: 'plan-row-1', setModel: 'confirmed', completed: true, plannedSetCount: 1, sets: [set] }],
  };
}

function manualLog(id: string, source: WorkoutSetDraft): ManualWorkoutLog {
  const set = { ...source };
  delete set.confirmedAt;
  return {
    id, source: 'manual', entryId: `entry-${id}`, localDate: '2026-03-01', recordedAt: end,
    exercises: [{ ...snapshot, source: { kind: 'temporary' }, setModel: 'manual', completed: true, sets: [set] }],
  };
}

function draftWithSets(sets: WorkoutSetDraft[]): WorkoutDraft {
  return {
    id: 'live-draft', source: 'plan', planId: 'plan-1', planSessionId: 'session-1', cycleNumber: 2, startedAt: start, updatedAt: end,
    exercises: [{ ...snapshot, planExerciseId: 'plan-row-1', plannedSetCount: sets.length, nextSetSequence: sets.length, sets }],
  };
}

const original = planLog('two-sides', fullSet);
const partial = manualLog('left-only', onlyLeft);
const legacy = planLog('ordinary', oldSet);
const oneSideConfirmed: WorkoutSetDraft = {
  id: 'live-incomplete', type: 'working', effort: { unit: 'rir', value: 0 },
  split: { left: { reps: 8, weightKg: 10, confirmed: true }, right: { reps: 7, weightKg: 12 } },
};
const endedInDraft: WorkoutSetDraft = {
  ...oneSideConfirmed, id: 'live-ended', confirmedAt: end, split: { ...oneSideConfirmed.split!, endedWith: 'left' },
};

function fixture(): PersistedUserState {
  return {
    ...migratePersistedState({}), customExercises: [exercise], activeWorkout: draftWithSets([oneSideConfirmed, endedInDraft]),
    workoutLogs: [original, partial, legacy],
  };
}

function memoryDisk(raw: string) {
  const values = new Map([[fixtureKey, raw]]);
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, data: string) => { values.set(key, data); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

function editAndUndo() {
  const view = resolveWorkoutLogHistory([original], []).byLog.get(original.id);
  const edit = prepareWorkoutLogRevision(view, {
    kind: 'edit', logId: original.id, expectedHeadId: null, changes: { sets: [
      { exerciseKey: 'instance:exercise-1', setId: 'set-1', side: 'right', weightKg: 12 },
      { exerciseKey: 'instance:exercise-1', setId: 'set-1', effort: { unit: 'rir', value: 0 } },
      { exerciseKey: 'instance:exercise-1', setId: 'set-1', side: 'left', reps: 9 },
    ] },
  }, 'edit', end);
  if (edit.status !== 'ready') throw new Error(edit.message);
  const revised = resolveWorkoutLogHistory([original], [edit.revision]).byLog.get(original.id);
  const undo = prepareWorkoutLogRevision(revised, { kind: 'undo', logId: original.id, expectedHeadId: 'edit' }, 'undo', end);
  if (undo.status !== 'ready') throw new Error(undo.message);
  return { edit: edit.revision, undo: undo.revision, revised };
}

describe('左右组的持久数据及单侧更正', () => {
  it('v21 普通组两次迁移不翻倍，v22 重启保留在途侧和已结算侧', async () => {
    const v21State = { ...fixture(), workoutLogs: [legacy], activeWorkout: draftWithSets([oldSet]) };
    const disk = memoryDisk(JSON.stringify({ version: 21, state: v21State }));
    const adapter = createUserStateStorage(disk);
    const upgraded = (await adapter.getItem(fixtureKey))!.state;
    expect(migratePersistedState(upgraded, USER_STATE_VERSION)).toEqual(v21State);
    expect(summarizeWorkoutLog(upgraded.workoutLogs[0]!)).toMatchObject({ totalSets: 1, totalVolumeKg: 80 });
    const recovered = JSON.parse(disk.getItem(`${fixtureKey}-before-v${USER_STATE_VERSION}`)!);
    expect(recovered).toMatchObject({ version: 21, state: { workoutLogs: [legacy], activeWorkout: v21State.activeWorkout } });

    const state = fixture();
    await adapter.setItem(fixtureKey, { version: USER_STATE_VERSION, state });
    expect(await createUserStateStorage(disk).getItem(fixtureKey)).toEqual({ version: USER_STATE_VERSION, state });
    expect(summarizeWorkoutLog(partial)).toMatchObject({ totalSets: 1, totalVolumeKg: 80 });
  });

  it('同组左右和评分可一起更正，撤销恢复 140 kg 与原评分，无权补写未确认侧', () => {
    const { edit, undo, revised } = editAndUndo();
    expect(summarizeWorkoutLog(original)).toMatchObject({ totalSets: 1, totalVolumeKg: 140 });
    expect(summarizeWorkoutLog(revised!.effective)).toMatchObject({ totalSets: 1, totalVolumeKg: 162 });
    expect(revised!.effective.exercises[0]!.sets![0]).toMatchObject({
      effort: { unit: 'rir', value: 0 }, split: { left: { reps: 9, weightKg: 10 }, right: { reps: 6, weightKg: 12 } },
    });
    const reversed = resolveWorkoutLogHistory([original], [undo, edit]);
    expect(reversed.diagnostics).toEqual([]);
    expect(reversed.logs).toEqual([original]);
    expect(reversed.logs[0]!.exercises[0]!.sets![0]!.effort).toEqual({ unit: 'rpe', value: 8.5 });

    const partialView = resolveWorkoutLogHistory([partial], []).byLog.get(partial.id);
    for (const target of [{ side: 'right' as const }, {}]) {
      expect(previewWorkoutLogRevision(partialView, { kind: 'edit', logId: partial.id, expectedHeadId: null,
        changes: { sets: [{ exerciseKey: 'instance:exercise-1', setId: 'set-1', ...target, reps: 7 }] },
      })).toMatchObject({ status: 'blocked' });
    }
  });

  it('JSON 和重复 WebDAV 合并保留已结算侧、进行中输入与更正撤销', async () => {
    const { edit, undo } = editAndUndo();
    const local = { ...fixture(), workoutLogRevisions: [edit] };
    const remote = { ...local, activeWorkout: null, workoutLogRevisions: [undo, edit] };
    const file = parseBackup(exportBackup(local, end));
    expect(file).toMatchObject({ backupVersion: 1, stateVersion: USER_STATE_VERSION, data: local });

    let raw = exportBackup(remote, end);
    const fetchImpl: FetchLike = async (_url, request) => {
      if (request.method === 'PUT') raw = request.body!;
      return { status: 200, headers: { get: (name) => name === 'ETag' ? '"fixture-v1"' : null }, text: async () => raw };
    };
    const first = await applyMergeSync(local, config, end, fetchImpl);
    const again = await applyMergeSync(local, config, end, fetchImpl);
    expect(again.merged).toEqual(first.merged);
    const downloaded = await downloadBackup(config, fetchImpl);
    expect(downloaded.summary).toMatchObject({ logs: 3, revisions: 2, revisionDiagnostics: 0, revisionConflicts: 0 });
    expect(downloaded.backup).toMatchObject({ activeWorkout: local.activeWorkout, workoutLogs: local.workoutLogs });
    expect(resolveWorkoutLogHistory(downloaded.backup.workoutLogs, downloaded.backup.workoutLogRevisions).logs).toEqual(local.workoutLogs);
  });

  it('草稿完成标记冲突、日志未确认侧有数值和计时分侧均被拒绝', async () => {
    const state = fixture();
    const invalid = { ...state, activeWorkout: draftWithSets([{ ...oneSideConfirmed, confirmedAt: end }]) };
    const raw = JSON.stringify({ version: USER_STATE_VERSION, state: invalid });
    const disk = memoryDisk(raw);
    const adapter = createUserStateStorage(disk);
    await expect(adapter.getItem(fixtureKey)).rejects.toThrow('训练草稿中的组格式无效');
    await expect(adapter.setItem(fixtureKey, { version: USER_STATE_VERSION, state })).rejects.toThrow('请先完成恢复');
    expect(disk.getItem(fixtureKey)).toBe(raw);

    const badLogs = [planLog('bad-ended', endedInDraft), planLog('bad-timed', { ...fullSet, type: 'timed' })];
    for (const log of badLogs) {
      const remote = exportBackup({ ...state, workoutLogs: [log] }, end);
      const fetchImpl = vi.fn<FetchLike>(async () => ({ status: 200, headers: { get: () => null }, text: async () => remote }));
      await expect(applyMergeSync(state, config, end, fetchImpl)).rejects.toThrow('训练历史记录格式无效');
      expect(fetchImpl.mock.calls.map(([, request]) => request.method)).toEqual(['GET']);
    }
  });
});
