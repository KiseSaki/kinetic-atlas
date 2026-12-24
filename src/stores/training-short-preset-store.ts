import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { sha256Hex } from '@/services/media-cache-integrity';
import type { ShortStrategy } from '@/services/training-time-service';
import { isTrainingVenueCurrent, TRAINING_VENUE_STORAGE_KEY, useTrainingVenueStore, type TrainingVenue } from '@/stores/training-venue-store';
import { readFormatVersion, trainingConditionsIssue } from '@/stores/user-persistence';
import type { WorkoutConditions } from '@/types/training';

export const TRAINING_SHORT_PRESET_STORAGE_KEY = 'kinetic-atlas-short-presets-v1';
const version = 1;

type PresetSource = { readonly kind: 'fixed'; readonly conditions: WorkoutConditions }
  | { readonly kind: 'venue'; readonly venueId: string; readonly venueSignature: string };

export interface TrainingShortPreset {
  readonly id: string;
  readonly name: string;
  readonly minutes: number;
  readonly strategy: ShortStrategy;
  readonly source: PresetSource;
}

export type TrainingShortPresetInput = Pick<TrainingShortPreset, 'name' | 'minutes' | 'strategy'> & {
  source: { kind: 'fixed'; conditions: WorkoutConditions } | { kind: 'venue'; venue: TrainingVenue };
};

export interface TrainingShortPresetSelection {
  readonly preset: TrainingShortPreset;
  readonly minutes: number;
  readonly strategy: ShortStrategy;
  readonly venue: TrainingVenue | null;
  readonly conditions: WorkoutConditions;
  readonly venueChanged: boolean;
}

type Blocked = { status: 'blocked'; message: string };
type Selection = { status: 'ready'; value: TrainingShortPresetSelection } | Blocked;

interface State {
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string | null;
  presets: readonly TrainingShortPreset[];
  saving: boolean;
  editing: TrainingShortPreset | null;
  load: () => Promise<void>;
  save: (input: TrainingShortPresetInput, expected?: TrainingShortPreset) => Promise<{ status: 'saved'; preset: TrainingShortPreset } | Blocked>;
  remove: (expected: TrainingShortPreset) => Promise<{ status: 'deleted' } | Blocked>;
}

const invalid = '短练预设格式无效，已保留原数据。';
const stale = '短练预设已变化，请重新读取并核对。';
const blocked = (message: string): Blocked => ({ status: 'blocked', message });
const nameKey = (name: string) => name.normalize('NFKC').trim().toLowerCase();
const browser = () => typeof window === 'undefined' || typeof document === 'undefined' ? undefined : window;
const record = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const onlyKeys = (object: Record<string, unknown>, allowed: string[]) => Object.keys(object).every((key) => allowed.includes(key));

/** 只提取实际可用于重算的条件，不沿用可能携带原句或主观感受的表单对象。 */
function copyConditions({ location, equipment, facilities }: WorkoutConditions): WorkoutConditions {
  return Object.freeze({ location, equipment: Object.freeze([...equipment]), facilities: Object.freeze({
    ...(facilities.available?.length ? { available: Object.freeze([...facilities.available]) } : {}),
    ...(facilities.unavailable?.length ? { unavailable: Object.freeze([...facilities.unavailable]) } : {}),
  }) });
}

function venueSignature(venue: TrainingVenue) {
  const { name, location, equipment, facilities, minutes } = venue;
  return sha256Hex(new TextEncoder().encode(JSON.stringify([
    name, location, [...equipment].sort(), [...facilities.available ?? []].sort(), [...facilities.unavailable ?? []].sort(), minutes,
  ])));
}

function venueIsCurrent(venue: TrainingVenue) {
  if (!isTrainingVenueCurrent(venue)) return false;
  const web = browser();
  if (!web) return true;
  try {
    const current = JSON.parse(web.localStorage.getItem(TRAINING_VENUE_STORAGE_KEY) ?? 'null');
    const item = Array.isArray(current?.venues) ? current.venues.find((row: TrainingVenue) => row?.id === venue.id) : undefined;
    return current?.version === 1 && !!item && venueSignature(item) === venueSignature(venue);
  } catch {
    return false;
  }
}

function nameAndTimeIssue({ name, minutes, strategy }: { name: unknown; minutes: unknown; strategy: unknown }) {
  if (typeof name !== 'string' || !nameKey(name)) return '请填写短练预设名称。';
  if (typeof minutes !== 'number' || !Number.isSafeInteger(minutes) || minutes < 1 || minutes > 240) return '请填写 1–240 的整数分钟。';
  if (strategy !== 'priority' && strategy !== 'balanced' && strategy !== 'coverage') return '请核对时间不足时的取舍。';
}

function readPresets(raw: string | null) {
  if (!raw) {
    if (raw !== null) throw new Error(invalid);
    return Object.freeze([]) as readonly TrainingShortPreset[];
  }
  const data = record(JSON.parse(raw));
  if (!data || readFormatVersion(data.version, version, '短练预设') !== version
    || !Array.isArray(data.presets) || !onlyKeys(data, ['version', 'presets'])) throw new Error(invalid);
  const ids = new Set<string>();
  const names = new Set<string>();
  const presets = data.presets.map((value: unknown): TrainingShortPreset => {
    const item = record(value);
    const source = record(item?.source);
    if (!item || !onlyKeys(item, ['id', 'name', 'minutes', 'strategy', 'source']) || !source || nameAndTimeIssue({
      name: item.name, minutes: item.minutes, strategy: item.strategy,
    }) || typeof item.id !== 'string' || !item.id.trim() || ids.has(item.id) || names.has(nameKey(item.name as string))) throw new Error(invalid);
    const { id, name, minutes, strategy } = item as Pick<TrainingShortPreset, 'id' | 'name' | 'minutes' | 'strategy'>;
    ids.add(id);
    names.add(nameKey(name));
    let saved: PresetSource;
    if (source.kind === 'fixed' && onlyKeys(source, ['kind', 'conditions'])) {
      const conditions = record(source.conditions);
      const facilities = record(conditions?.facilities);
      if (!conditions || !facilities || !onlyKeys(conditions, ['location', 'equipment', 'facilities'])
        || !onlyKeys(facilities, ['available', 'unavailable']) || trainingConditionsIssue(conditions)) throw new Error(invalid);
      saved = { kind: 'fixed', conditions: copyConditions(conditions as unknown as WorkoutConditions) };
    } else if (source.kind === 'venue' && onlyKeys(source, ['kind', 'venueId', 'venueSignature'])
      && typeof source.venueId === 'string' && !!source.venueId.trim()
      && typeof source.venueSignature === 'string' && /^[0-9a-f]{64}$/u.test(source.venueSignature)) {
      saved = { kind: 'venue', venueId: source.venueId, venueSignature: source.venueSignature };
    } else throw new Error(invalid);
    return Object.freeze({ id, name: name.trim(), minutes, strategy, source: Object.freeze(saved) });
  });
  return Object.freeze(presets);
}

let savedBrowserBytes: string | null | undefined;

function browserIsCurrent() {
  const web = browser();
  if (!web) return true;
  try { return web.localStorage.getItem(TRAINING_SHORT_PRESET_STORAGE_KEY) === savedBrowserBytes; } catch { return false; }
}

export const useTrainingShortPresetStore = create<State>()((set, get) => {
  const check = (expected?: TrainingShortPreset) => {
    const state = get();
    if (state.saving) return blocked('短练预设正在保存，请稍候。');
    if (state.status !== 'ready') return blocked('请先成功读取本机短练预设。');
    if ((expected && !state.presets.includes(expected)) || !browserIsCurrent()) return blocked(stale);
  };

  const write = async (presets: TrainingShortPreset[], expected?: TrainingShortPreset, venue?: TrainingVenue) => {
    set({ saving: true, editing: expected ?? null });
    try {
      const raw = JSON.stringify({ version, presets });
      const web = browser();
      if (!web) {
        if (venue && !venueIsCurrent(venue)) return blocked('场地档案已变化，请重新选择。');
        await AsyncStorage.setItem(TRAINING_SHORT_PRESET_STORAGE_KEY, raw);
      } else {
        const writeShared = () => {
          if (!browserIsCurrent()) return blocked(stale);
          if (venue && !venueIsCurrent(venue)) return blocked('场地档案已变化，请重新选择。');
          web.localStorage.setItem(TRAINING_SHORT_PRESET_STORAGE_KEY, raw);
          savedBrowserBytes = raw;
        };
        const result = web.navigator.locks ? await web.navigator.locks.request(TRAINING_SHORT_PRESET_STORAGE_KEY, writeShared) : writeShared();
        if (result) return result;
      }
      set({ presets: Object.freeze(presets) });
    } catch {
      return blocked('短练预设尚未保存到本机，请重试。');
    } finally {
      set({ saving: false, editing: null });
    }
  };

  return {
    status: 'idle', error: null, presets: [], saving: false, editing: null,
    load: async () => {
      const state = get();
      if (state.saving || state.status === 'loading' || (state.status === 'ready' && browserIsCurrent())) return;
      set({ status: 'loading', error: null });
      try {
        const web = browser();
        const raw = web ? web.localStorage.getItem(TRAINING_SHORT_PRESET_STORAGE_KEY) : await AsyncStorage.getItem(TRAINING_SHORT_PRESET_STORAGE_KEY);
        const presets = readPresets(raw);
        if (web) savedBrowserBytes = raw;
        set({ status: 'ready', presets });
      } catch (error) {
        set({ status: 'error', error: error instanceof Error && error.message.startsWith('短练预设') ? error.message : '无法读取本机短练预设。原数据已保留，可以重试。' });
      }
    },
    save: async (input, expected) => {
      const unavailable = check(expected);
      if (unavailable) return unavailable;
      const issue = nameAndTimeIssue(input);
      if (issue) return blocked(issue);
      const { presets } = get();
      if (presets.some((preset) => preset !== expected && nameKey(preset.name) === nameKey(input.name))) return blocked('已有同名短练预设，请换一个名称。');
      const venue = input.source.kind === 'venue' ? input.source.venue : undefined;
      if (input.source.kind === 'fixed') {
        const conditionsIssue = trainingConditionsIssue(input.source.conditions);
        if (conditionsIssue) return blocked(conditionsIssue.message);
      } else if (!venue || !venueIsCurrent(venue)) return blocked('场地档案已变化，请重新选择。');
      const savedSource: PresetSource = input.source.kind === 'fixed'
        ? { kind: 'fixed', conditions: copyConditions(input.source.conditions) }
        : { kind: 'venue', venueId: input.source.venue.id, venueSignature: venueSignature(input.source.venue) };
      const base = `short-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      let id = expected?.id ?? base;
      if (!expected) for (let suffix = 1; presets.some((preset) => preset.id === id); suffix++) id = `${base}-${suffix}`;
      const preset = Object.freeze({ id, name: input.name.trim(), minutes: input.minutes, strategy: input.strategy, source: Object.freeze(savedSource) });
      return await write(expected ? presets.map((item) => item === expected ? preset : item) : [...presets, preset], expected, venue)
        ?? { status: 'saved', preset };
    },
    remove: async (expected) => {
      const unavailable = check(expected);
      if (unavailable) return unavailable;
      return await write(get().presets.filter((preset) => preset !== expected), expected) ?? { status: 'deleted' };
    },
  };
});

const issuedSelections = new WeakSet<TrainingShortPresetSelection>();

function isPresetCurrent(preset: TrainingShortPreset) {
  const { status, presets, editing } = useTrainingShortPresetStore.getState();
  return status === 'ready' && presets.includes(preset) && editing !== preset && browserIsCurrent();
}

/** 重用只发出当前有效的条件供调用方重新预览，不建立训练草稿。 */
export function resolveTrainingShortPreset(preset: TrainingShortPreset): Selection {
  if (!isPresetCurrent(preset)) return blocked(stale);
  const { source, minutes, strategy } = preset;
  let venue: TrainingVenue | null = null;
  let conditions: WorkoutConditions;
  let venueChanged = false;
  if (source.kind === 'fixed') conditions = source.conditions;
  else {
    const { status, venues, editing } = useTrainingVenueStore.getState();
    if (status !== 'ready') return blocked('请先成功读取本机场地档案。');
    venue = venues.find((item) => item.id === source.venueId) ?? null;
    if (!venue) return blocked('关联场地已删除。请更新预设或手动设置本次条件。');
    if (venue === editing) return blocked('关联场地正在保存，请稍后重试。');
    if (!venueIsCurrent(venue)) return blocked('关联场地已变化，请重新打开并核对。');
    conditions = copyConditions(venue);
    venueChanged = venueSignature(venue) !== source.venueSignature;
  }
  const value = Object.freeze({ preset, minutes, strategy, venue, conditions, venueChanged });
  issuedSelections.add(value);
  return { status: 'ready', value };
}

export function isTrainingShortPresetSelectionCurrent(selection: TrainingShortPresetSelection) {
  return issuedSelections.has(selection) && isPresetCurrent(selection.preset) && (!selection.venue || venueIsCurrent(selection.venue));
}
