import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isTrainingVenueCurrent, TRAINING_VENUE_STORAGE_KEY, useTrainingVenueStore, type TrainingVenueInput,
} from '@/stores/training-venue-store';

const storage = new Map<string, string>();
let failRead = false;
let failWrite = false;
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => {
      if (failRead) throw new Error('模拟设备读取失败');
      return storage.get(key) ?? null;
    },
    setItem: async (key: string, value: string) => {
      if (failWrite) throw new Error('模拟设备写入失败');
      storage.set(key, value);
    },
  },
}));

const home: TrainingVenueInput = {
  name: '  家里  ', location: 'home', equipment: ['body weight', 'dumbbell'], facilities: { unavailable: ['bench'] },
};
const gym: TrainingVenueInput = {
  name: '公司', location: 'gym', equipment: ['barbell'], facilities: { available: ['bench'] }, minutes: 30,
};
const read = useTrainingVenueStore.getState;
const reset = () => useTrainingVenueStore.setState(useTrainingVenueStore.getInitialState(), true);
const bytes = () => storage.get(TRAINING_VENUE_STORAGE_KEY);

beforeEach(() => {
  reset();
  storage.clear();
  failRead = false;
  failWrite = false;
});

describe('本机场地独立档案', () => {
  it('仅明确保存时写入，重载、同名编辑、删除均保留其他场地和稳定身份', async () => {
    await read().load();
    expect(bytes()).toBeUndefined();
    const equipment = [...home.equipment];
    const created = await read().save({ ...home, equipment });
    if (created.status !== 'saved') throw new Error(created.message);
    equipment.splice(0);
    expect(created.venue).toMatchObject({ ...home, name: '家里' });
    expect(await read().save({ ...gym, name: ' 家里' })).toMatchObject({ status: 'blocked', field: 'name' });
    const company = await read().save(gym);
    if (company.status !== 'saved') throw new Error(company.message);
    expect(JSON.parse(bytes()!)).toEqual({ version: 1, venues: [created.venue, company.venue] });
    reset();
    await read().load();
    const [first, second] = read().venues;
    expect(read().venues).toEqual([created.venue, company.venue]);
    expect(isTrainingVenueCurrent(created.venue)).toBe(false);
    expect(await read().save({ ...home, minutes: 240 }, first)).toMatchObject({
      status: 'saved', venue: { id: first!.id, name: '家里', minutes: 240 },
    });
    expect(isTrainingVenueCurrent(first!)).toBe(false);
    expect(isTrainingVenueCurrent(second!)).toBe(true);
    expect(await read().remove(first!)).toMatchObject({ status: 'blocked' });
    expect(await read().remove(second!)).toEqual({ status: 'deleted' });
    expect(JSON.parse(bytes()!).venues).toEqual([read().venues[0]]);
    expect(isTrainingVenueCurrent(second!)).toBe(false);
  });

  it.each([
    ['name', { name: '  ' }], ['minutes', { minutes: 0 }], ['minutes', { minutes: 241 }], ['minutes', { minutes: 1.5 }],
    ['location', { location: 'office' }], ['equipment', { equipment: ['unknown'] }], ['equipment', { equipment: [] }],
    ['facilities', { facilities: { available: ['unknown'] } }],
    ['facilities', { facilities: { available: ['bench'], unavailable: ['bench'] } }],
  ] as const)('非法 %s 标出对应输入项且不写入', async (field, patch) => {
    await read().load();
    expect(await read().save({ ...gym, ...patch } as TrainingVenueInput)).toMatchObject({ status: 'blocked', field });
    expect(bytes()).toBeUndefined();
  });

  it('损坏、重复身份、重名和过新档案均保留原字节，设备读取恢复后可重试', async () => {
    const saved = { ...gym, id: 'gym' };
    for (const raw of [
      '{', JSON.stringify({ version: 2, venues: [] }), JSON.stringify({ version: 1, venues: [null] }),
      JSON.stringify({ version: 1, venues: [saved, { ...home, id: 'gym' }] }),
      JSON.stringify({ version: 1, venues: [saved, { ...saved, id: 'other', name: ' 公司 ' }] }),
    ]) {
      storage.set(TRAINING_VENUE_STORAGE_KEY, raw);
      await read().load();
      expect(read().status).toBe('error');
      expect(await read().save(home)).toMatchObject({ status: 'blocked' });
      expect(bytes()).toBe(raw);
    }
    storage.set(TRAINING_VENUE_STORAGE_KEY, JSON.stringify({ version: 1, venues: [saved] }));
    failRead = true;
    await read().load();
    expect(read().status).toBe('error');
    failRead = false;
    await read().load();
    expect(read()).toMatchObject({ status: 'ready', error: null, venues: [saved] });
  });

  it('编辑或删除写失败不发布新列表，原场地仍可重试，同步点按只写一份', async () => {
    await read().load();
    const start = read().save(gym);
    expect(await read().save(home)).toMatchObject({ status: 'blocked' });
    const result = await start;
    if (result.status !== 'saved') throw new Error(result.message);
    const before = bytes();
    failWrite = true;
    const editing = read().save(home, result.venue);
    expect(isTrainingVenueCurrent(result.venue)).toBe(false);
    expect(await editing).toMatchObject({ status: 'blocked', message: expect.stringContaining('重试') });
    expect(await read().remove(result.venue)).toMatchObject({ status: 'blocked' });
    expect(bytes()).toBe(before);
    expect(isTrainingVenueCurrent(result.venue)).toBe(true);
    failWrite = false;
    expect(await read().save(home, result.venue)).toMatchObject({ status: 'saved', venue: { id: result.venue.id } });
    expect(read().venues).toHaveLength(1);
  });
});
