import { describe, expect, it } from 'vitest';
import { exportBackup, parseBackup } from '@/services/backup-service';
import { createUserStateStorage, migratePersistedState, USER_STATE_VERSION } from '@/stores/user-persistence';
import { makePartialWorkoutLog } from './fixtures/correctness-baseline';

const startedAt = '2026-08-05T10:00:00.000Z';
const pausedAt = '2026-08-05T10:05:00.000Z';
const draft = {
  id: 'free-v25', source: 'free', startedAt, updatedAt: pausedAt, exercises: [],
  rest: { id: 'before-pause', startedAt: '2026-08-05T10:04:50.000Z', targetSeconds: 90, addedSeconds: 15 },
};
const log = makePartialWorkoutLog();
const old = { ...migratePersistedState({}), activeWorkout: draft, workoutLogs: [log] };

describe('v26 暂停时钟读取边界', () => {
  it('v25 无暂停起点或累计值的草稿与日志原样保留，升级副本仍可恢复', async () => {
    const key = 'v25';
    const memory = new Map([[key, JSON.stringify({ version: 25, state: old })]]);
    const adapter = createUserStateStorage({
      getItem: (id) => memory.get(id) ?? null,
      setItem: (id, value) => { memory.set(id, value); },
      removeItem: (id) => { memory.delete(id); },
    });
    const migrated = (await adapter.getItem(key))!.state;
    expect(migrated.activeWorkout).toEqual(draft);
    expect(migrated.workoutLogs).toEqual([log]);
    const copy = JSON.parse(memory.get(`${key}-before-v${USER_STATE_VERSION}`)!);
    expect(migratePersistedState(copy.state, copy.version).activeWorkout).toEqual(draft);
    expect(parseBackup(exportBackup(migrated, pausedAt)).data.activeWorkout).not.toHaveProperty('pausedAt');
    expect(() => migratePersistedState({ ...old, activeWorkout: { ...draft, pausedAt } }, 25)).toThrow('暂停时间');
  });

  it('草稿拒绝损坏的暂停时钟、早于休息的暂停或超过实际经过的累计', () => {
    const paused = { ...draft, pausedAt, pausedMs: 300 };
    const read = (patch: object) => migratePersistedState({ ...old, activeWorkout: { ...paused, ...patch } }, USER_STATE_VERSION);
    expect(read({}).activeWorkout).toEqual(paused);
    for (const patch of [
      { pausedAt: '无效' }, { pausedAt: null }, { pausedAt: '2026-08-05T09:59:59Z' }, { pausedAt: '2026-08-05T10:04:40Z' },
      { pausedMs: 0.5 }, { pausedMs: -1 }, { pausedMs: Number.MAX_SAFE_INTEGER + 1 }, { pausedMs: 300_001 },
    ]) expect(() => read(patch)).toThrow(/暂停时间|休息段/);
  });

  it('实时日志只允许累计毫秒，补录无暂停时钟', () => {
    const read = (entry: object) => migratePersistedState({ ...old, workoutLogs: [entry] }, USER_STATE_VERSION);
    expect(read({ ...log, pausedMs: 500 }).workoutLogs[0]).toMatchObject({ pausedMs: 500 });
    for (const patch of [{ pausedAt }, { pausedMs: -1 }, { pausedMs: 1.5 }, { pausedMs: Number.MAX_SAFE_INTEGER }]) {
      expect(() => read({ ...log, ...patch })).toThrow('暂停时间');
    }
    const manual = {
      id: 'manual', entryId: 'entry', source: 'manual', recordedAt: startedAt, localDate: '2026-08-05', exercises: [{
        exerciseId: '0025', exerciseInstanceId: 'manual-row', source: { kind: 'temporary' }, completed: true,
        chineseNameSnapshot: '卧推', englishNameSnapshot: 'Press', setModel: 'manual', sets: [{ id: 'manual-set', type: 'working', reps: 8 }],
      }],
    };
    expect(read(manual).workoutLogs).toEqual([manual]);
    expect(() => read({ ...manual, pausedAt })).toThrow('补录');
    expect(() => read({ ...manual, pausedMs: 0 })).toThrow('补录');
  });
});
