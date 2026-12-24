import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exportBackup } from '@/services/backup-service';
import { workoutSetId } from '@/services/training-cycle-service';
import { migratePersistedState } from '@/stores/user-persistence';
import { WORKOUT_TRIAL_HISTORY_STORAGE_KEY, useWorkoutTrialHistoryStore } from '@/stores/workout-trial-history-store';

const storage = new Map<string, string>();
const key = WORKOUT_TRIAL_HISTORY_STORAGE_KEY;
let writes = 0;
let fail = false;
let readBarrier: Promise<void> | undefined;
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {
  getItem: async (name: string) => {
    if (readBarrier) await readBarrier;
    return storage.get(name) ?? null;
  },
  setItem: async (name: string, raw: string) => {
    writes++;
    if (fail) throw new Error('模拟写入失败');
    storage.set(name, raw);
  },
} }));

const store = useWorkoutTrialHistoryStore.getState;
const ref = (name: string) => {
  const scope = { draftId: 'draft-' + name, exerciseInstanceId: 'exercise-' + name };
  return { ...scope, logId: 'log-' + name, setId: workoutSetId(scope, 1) };
};
const entry = (name: string) => ({
  planId: 'plan', planSessionId: 'session', planExerciseId: 'row', exerciseId: '0025', target: { weightKg: 62.5, reps: 8 },
  source: ref('source'), result: ref(name),
});
const clock = '2026-08-01T10:00:00.000Z';

beforeEach(() => {
  useWorkoutTrialHistoryStore.setState(useWorkoutTrialHistoryStore.getInitialState(), true);
  storage.clear();
  writes = 0;
  fail = false;
  readBarrier = undefined;
});

describe('本机尝试留存', () => {
  it('明确留存写独立键，重开保留；定长、同一组只计一次、没有备份字段', async () => {
    await store().load();
    expect(writes).toBe(0);
    expect(await store().save(() => undefined)).toMatchObject({ status: 'blocked' });
    const first = entry('private-result');
    expect(await store().save(() => first)).toEqual({ status: 'saved' });
    expect(await store().save(() => first)).toEqual({ status: 'already-saved' });
    expect(writes).toBe(1);
    expect(JSON.parse(storage.get(key)!)).toEqual({ version: 1, entries: [first] });
    expect(exportBackup(migratePersistedState({ workoutTrialHistory: [first] }), clock)).not.toContain(first.result.logId);
    for (let i = 0; i < 4; i++) expect(await store().save(() => entry(String(i)))).toEqual({ status: 'saved' });
    expect(await store().save(() => entry('sixth'))).toMatchObject({ status: 'blocked', message: expect.stringContaining('上限') });
    expect(writes).toBe(5);
    useWorkoutTrialHistoryStore.setState(useWorkoutTrialHistoryStore.getInitialState(), true);
    await store().load();
    expect(store().entries).toHaveLength(5);
    expect(store().entries[4]).toEqual(first);
  });

  it('保存或清理失败保留旧内容，成功后重开仍按删除结果显示', async () => {
    await store().load();
    await store().save(() => entry('first'));
    const before = store().entries;
    const bytes = storage.get(key);
    fail = true;
    expect(await store().save(() => entry('second'))).toMatchObject({ status: 'blocked' });
    expect(await store().remove(before[0]!)).toMatchObject({ status: 'blocked' });
    expect(await store().clear(before)).toMatchObject({ status: 'blocked' });
    expect(store().entries).toBe(before);
    expect(storage.get(key)).toBe(bytes);
    fail = false;
    expect(await store().save(() => entry('second'))).toEqual({ status: 'saved' });
    expect(await store().clear(before)).toMatchObject({ status: 'blocked' });
    expect(await store().remove(before[0]!)).toEqual({ status: 'cleared' });
    expect(store().entries).toHaveLength(1);
    expect(await store().clear(store().entries)).toEqual({ status: 'cleared' });
    await store().load();
    expect(store().entries).toHaveLength(0);
  });

  it('错误格式、未知版本、重复身份以及额外私密字段避免覆盖', async () => {
    const first = entry('bad-shape');
    const bad = [
      '{', JSON.stringify({ version: 2, entries: [first] }),
      JSON.stringify({ version: 1, entries: [first, first] }),
      JSON.stringify({ version: 1, entries: [{ ...first, rawChat: '私密对话' }] }),
      JSON.stringify({ version: 1, entries: [{ ...first, target: { weightKg: 0, reps: 8 } }] }),
    ];
    for (const raw of bad) {
      storage.set(key, raw);
      await store().load();
      expect(store().status).toBe('error');
      expect(await store().save(() => first)).toMatchObject({ status: 'blocked' });
      expect(await store().clear(store().entries)).toMatchObject({ status: 'blocked' });
      expect(storage.get(key)).toBe(raw);
    }
    expect(writes).toBe(0);
  });

  it('清理和保存期间重读旧状态被阻止，等待时失效的尝试不会写入', async () => {
    await store().load();
    let isCurrent = true;
    let release!: () => void;
    readBarrier = new Promise<void>((resolve) => { release = resolve; });
    const pending = store().save(() => isCurrent ? entry('stale') : undefined);
    expect(await store().clear(store().entries)).toMatchObject({ status: 'blocked', message: expect.stringContaining('正在保存') });
    isCurrent = false;
    release();
    expect(await pending).toMatchObject({ status: 'blocked', message: expect.stringContaining('尝试已变化') });
    expect(writes).toBe(0);
  });

  it('另一处写入时不覆盖新留存，重新读取才可清理', async () => {
    await store().load();
    const elsewhere = entry('elsewhere');
    storage.set(key, JSON.stringify({ version: 1, entries: [elsewhere] }));
    expect(await store().save(() => entry('local'))).toMatchObject({ status: 'blocked', message: expect.stringContaining('另一处') });
    expect(writes).toBe(0);
    await store().load();
    expect(store().entries).toEqual([elsewhere]);
    expect(await store().clear(store().entries)).toEqual({ status: 'cleared' });
  });
});
