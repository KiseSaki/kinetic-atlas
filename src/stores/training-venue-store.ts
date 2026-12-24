import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { readFormatVersion, trainingConditionsIssue } from '@/stores/user-persistence';
import type { WorkoutConditions } from '@/types/training';

export const TRAINING_VENUE_STORAGE_KEY = 'kinetic-atlas-training-venues-v1';
const version = 1;

export interface TrainingVenue extends WorkoutConditions {
  readonly id: string;
  readonly name: string;
  readonly minutes?: number;
}

export type TrainingVenueInput = Omit<TrainingVenue, 'id'>;
type VenueIssue = { message: string; field?: keyof TrainingVenueInput };
type Blocked = { status: 'blocked' } & VenueIssue;

interface VenueState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string | null;
  venues: readonly TrainingVenue[];
  saving: boolean;
  editing: TrainingVenue | null;
  load: () => Promise<void>;
  save: (input: TrainingVenueInput, expected?: TrainingVenue) => Promise<{ status: 'saved'; venue: TrainingVenue } | Blocked>;
  remove: (expected: TrainingVenue) => Promise<{ status: 'deleted' } | Blocked>;
}

function venueIssue(input: TrainingVenueInput, venues: readonly TrainingVenue[], expected?: TrainingVenue): VenueIssue | null {
  if (typeof input.name !== 'string' || !input.name.trim()) return { field: 'name', message: '请填写场地名称。' };
  if (venues.some((venue) => venue !== expected && venue.name === input.name.trim())) {
    return { field: 'name', message: '已有同名场地，请换一个名称。' };
  }
  if (input.minutes !== undefined && (!Number.isSafeInteger(input.minutes) || input.minutes < 1 || input.minutes > 240)) {
    return { field: 'minutes', message: '请填写 1–240 的整数分钟，或留空。' };
  }
  return trainingConditionsIssue(input);
}

/** 显式提取字段，编辑中的数组与已保存档案互不影响。 */
function snapshot(id: string, { name, location, equipment, facilities, minutes }: TrainingVenueInput): TrainingVenue {
  return Object.freeze({
    id, name: name.trim(), location, equipment: Object.freeze([...equipment]),
    facilities: Object.freeze({
      ...(facilities.available ? { available: Object.freeze([...facilities.available]) } : {}),
      ...(facilities.unavailable ? { unavailable: Object.freeze([...facilities.unavailable]) } : {}),
    }),
    ...(minutes === undefined ? {} : { minutes }),
  });
}

function readVenues(raw: string | null): readonly TrainingVenue[] {
  if (raw === null) return [];
  const invalid = new Error('场地档案格式无效，已保留原数据。可手动设置本次条件。');
  let data: unknown;
  try { data = JSON.parse(raw); } catch { throw invalid; }
  if (!data || typeof data !== 'object' || !('version' in data)
    || readFormatVersion(data.version, version, '场地档案') !== version || !('venues' in data) || !Array.isArray(data.venues)) throw invalid;
  const venues: TrainingVenue[] = [];
  for (const item of data.venues) {
    if (!item || typeof item.id !== 'string' || !item.id.trim() || venues.some(({ id }) => id === item.id)
      || venueIssue(item, venues)) throw invalid;
    venues.push(snapshot(item.id, item));
  }
  return Object.freeze(venues);
}

function newVenueId(venues: readonly TrainingVenue[]) {
  const base = `venue-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const ids = new Set(venues.map(({ id }) => id));
  let id = base;
  for (let suffix = 1; ids.has(id); suffix += 1) id = `${base}-${suffix}`;
  return id;
}

/** 档案单独落盘，不参与用户主状态的导入、备份和同步。写成功才发布新列表。 */
export const useTrainingVenueStore = create<VenueState>()((set, get) => {
  function blocked(expected?: TrainingVenue): Blocked | null {
    const { status, saving, venues } = get();
    if (status !== 'ready') return { status: 'blocked', message: '请先成功读取本机场地档案。' };
    if (saving) return { status: 'blocked', message: '正在保存场地，请稍候。' };
    if (expected && !venues.includes(expected)) return { status: 'blocked', message: '场地已修改或删除，请重新选择。' };
    return null;
  }

  async function write(venues: TrainingVenue[], expected?: TrainingVenue): Promise<Blocked | null> {
    set({ saving: true, editing: expected ?? null });
    try {
      await AsyncStorage.setItem(TRAINING_VENUE_STORAGE_KEY, JSON.stringify({ version, venues }));
      set({ venues: Object.freeze(venues) });
      return null;
    } catch {
      return { status: 'blocked', message: '场地变更尚未保存到本机，请重试。' };
    } finally {
      set({ saving: false, editing: null });
    }
  }

  return {
    venues: [], status: 'idle', error: null, saving: false, editing: null,
    load: async () => {
      if (get().status === 'ready' || get().status === 'loading') return;
      set({ status: 'loading', error: null });
      try {
        const raw = await AsyncStorage.getItem(TRAINING_VENUE_STORAGE_KEY);
        set({ status: 'ready', venues: readVenues(raw) });
      } catch (error) {
        set({ status: 'error', error: error instanceof Error && error.message.startsWith('场地档案')
          ? error.message : '无法读取本机场地档案，原数据已保留。请重试或手动设置本次条件。' });
      }
    },
    save: async (input, expected) => {
      const unavailable = blocked(expected);
      if (unavailable) return unavailable;
      const { venues } = get();
      const issue = venueIssue(input, venues, expected);
      if (issue) return { status: 'blocked', ...issue };
      const venue = snapshot(expected?.id ?? newVenueId(venues), input);
      const next = expected ? venues.map((row) => row === expected ? venue : row) : [...venues, venue];
      return await write(next, expected) ?? { status: 'saved', venue };
    },
    remove: async (expected) => {
      const unavailable = blocked(expected);
      if (unavailable) return unavailable;
      return await write(get().venues.filter((row) => row !== expected), expected) ?? { status: 'deleted' };
    },
  };
});

/** 只有原对象仍是已保存版本才能应用。修改其他场地不影响当前预览。 */
export function isTrainingVenueCurrent(venue: object): boolean {
  const { status, venues, editing } = useTrainingVenueStore.getState();
  return status === 'ready' && venue !== editing && venues.some((item) => item === venue);
}
