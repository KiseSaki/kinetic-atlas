import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import {
  readWorkoutTrialHistoryEntry, workoutTrialHistoryKey, workoutTrialHistoryLimit, type WorkoutTrialHistoryEntry,
} from '@/services/workout-trial-history-service';

export const WORKOUT_TRIAL_HISTORY_STORAGE_KEY = 'kinetic-atlas-workout-trial-history-v1';
const stale = '另一处的留存已改变，请重新读取。';
const invalid = '无法读取本机留存。原数据已保留，可以重试。';
const version = 1;
const empty: readonly WorkoutTrialHistoryEntry[] = Object.freeze([]);

type ActionResult = { status: 'saved' | 'already-saved' | 'cleared' } | { status: 'blocked'; message: string };
type Decision = { entries: readonly WorkoutTrialHistoryEntry[]; result: ActionResult } | { result: ActionResult };

interface State {
  status: 'idle' | 'loading' | 'ready' | 'error';
  entries: readonly WorkoutTrialHistoryEntry[];
  saving: boolean;
  error: string | null;
  load: () => Promise<void>;
  save: (readCurrent: () => WorkoutTrialHistoryEntry | undefined) => Promise<ActionResult>;
  remove: (expected: WorkoutTrialHistoryEntry) => Promise<ActionResult>;
  clear: (expected: readonly WorkoutTrialHistoryEntry[]) => Promise<ActionResult>;
}

const blocked = (message: string): ActionResult => ({ status: 'blocked', message });

function read(raw: string | null): readonly WorkoutTrialHistoryEntry[] {
  if (raw === null) return empty;
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== 'object' || Array.isArray(value) || !('version' in value)) throw new Error(invalid);
  if (typeof value.version === 'number' && value.version > version) throw new Error('留存来自更新版本。原数据已保留。');
  if (value.version !== version || Object.keys(value).length !== 2 || !('entries' in value)
    || !Array.isArray(value.entries) || value.entries.length > workoutTrialHistoryLimit) throw new Error(invalid);
  const entries = value.entries.map((item: unknown) => {
    const entry = readWorkoutTrialHistoryEntry(item);
    if (!entry) throw new Error(invalid);
    return entry;
  });
  if (new Set(entries.map(workoutTrialHistoryKey)).size !== entries.length) throw new Error(invalid);
  return Object.freeze(entries);
}

function browser() {
  return typeof window !== 'undefined' && typeof document !== 'undefined' ? window : undefined;
}

/** 留存使用独立本机键，不写入用户快照及其备份构建路径。 */
export const useWorkoutTrialHistoryStore = create<State>()((set, get) => {
  let savedBytes: string | null | undefined;

  async function write(decide: (entries: readonly WorkoutTrialHistoryEntry[]) => Decision): Promise<ActionResult> {
    const state = get();
    if (state.saving) return blocked('本机留存正在保存，请稍候。');
    if (state.status !== 'ready') return blocked('请先成功读取本机留存。');
    set({ saving: true, error: null });
    try {
      const web = browser();
      const plan = (current: string | null) => {
        if (current !== savedBytes) {
          set({ status: 'error', entries: empty, error: stale });
          return { result: blocked(stale) };
        }
        return decide(state.entries);
      };
      const commit = (entries: readonly WorkoutTrialHistoryEntry[], raw: string) => {
        savedBytes = raw;
        set({ entries: Object.freeze(entries) });
      };
      if (web) {
        const update = () => {
          const change = plan(web.localStorage.getItem(WORKOUT_TRIAL_HISTORY_STORAGE_KEY));
          if ('entries' in change) {
            const raw = JSON.stringify({ version, entries: change.entries });
            web.localStorage.setItem(WORKOUT_TRIAL_HISTORY_STORAGE_KEY, raw);
            commit(change.entries, raw);
          }
          return change.result;
        };
        return web.navigator.locks ? await web.navigator.locks.request(WORKOUT_TRIAL_HISTORY_STORAGE_KEY, update) : update();
      }
      const change = plan(await AsyncStorage.getItem(WORKOUT_TRIAL_HISTORY_STORAGE_KEY));
      if ('entries' in change) {
        const raw = JSON.stringify({ version, entries: change.entries });
        await AsyncStorage.setItem(WORKOUT_TRIAL_HISTORY_STORAGE_KEY, raw);
        commit(change.entries, raw);
      }
      return change.result;
    } catch {
      const message = '本机留存尚未更新，请重试。';
      set({ error: message });
      return blocked(message);
    } finally {
      set({ saving: false });
    }
  }

  return {
    status: 'idle', entries: empty, saving: false, error: null,
    load: async () => {
      const state = get();
      if (state.status === 'loading' || state.saving) return;
      set({ status: 'loading', error: null });
      try {
        const web = browser();
        const current = web ? web.localStorage.getItem(WORKOUT_TRIAL_HISTORY_STORAGE_KEY) : await AsyncStorage.getItem(WORKOUT_TRIAL_HISTORY_STORAGE_KEY);
        const entries = read(current);
        savedBytes = current;
        set({ status: 'ready', entries });
      } catch (error) {
        set({ status: 'error', entries: empty, error: error instanceof Error && error.message.startsWith('留存来自') ? error.message : invalid });
      }
    },
    save: (readCurrent) => write((entries) => {
      const entry = readWorkoutTrialHistoryEntry(readCurrent());
      if (!entry) return { result: blocked('尝试已变化，或找不到可留存的本次确认组。') };
      if (entries.some((item) => workoutTrialHistoryKey(item) === workoutTrialHistoryKey(entry))) return { result: { status: 'already-saved' } };
      if (entries.length >= workoutTrialHistoryLimit) return { result: blocked('已达留存上限，请先在「训练工具」清理。') };
      return { entries: [entry, ...entries], result: { status: 'saved' } };
    }),
    remove: (expected) => write((entries) => entries.includes(expected)
      ? { entries: entries.filter((entry) => entry !== expected), result: { status: 'cleared' } }
      : { result: blocked('留存已变化，请重新选择。') }),
    clear: (expected) => write((entries) => {
      if (entries !== expected) return { result: blocked('留存已变化，请重新确认。') };
      return entries.length ? { entries: empty, result: { status: 'cleared' } } : { result: { status: 'cleared' } };
    }),
  };
});
