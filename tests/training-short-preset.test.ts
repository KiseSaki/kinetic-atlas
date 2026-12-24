import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportBackup } from '@/services/backup-service';
import { buildTrainingAdjustment, trainingAdjustmentModelInput } from '@/services/training-adjustment-service';
import {
  isTrainingShortPresetSelectionCurrent, resolveTrainingShortPreset, TRAINING_SHORT_PRESET_STORAGE_KEY, useTrainingShortPresetStore,
  type TrainingShortPresetInput,
} from '@/stores/training-short-preset-store';
import { TRAINING_VENUE_STORAGE_KEY, useTrainingVenueStore } from '@/stores/training-venue-store';
import { migratePersistedState } from '@/stores/user-persistence';
import { adjustmentProfile, makeAdjustmentPlan } from './fixtures/training-adjustment';

const storage = new Map<string, string>();
let failWrite = false;
let releaseWrite: Promise<void> | undefined;
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {
  getItem: async (key: string) => storage.get(key) ?? null,
  setItem: async (key: string, value: string) => {
    if (releaseWrite) await releaseWrite;
    if (failWrite) throw new Error('模拟写入失败');
    storage.set(key, value);
  },
} }));

const presets = useTrainingShortPresetStore.getState;
const venues = useTrainingVenueStore.getState;
const key = TRAINING_SHORT_PRESET_STORAGE_KEY;
const at = '2026-08-01T10:00:00.000Z';
const gear = { location: 'gym' as const, equipment: ['barbell'], facilities: { available: ['bench', 'rack'] as const } };
const company = { ...gear, name: '私密场地名', minutes: 30 };
const fixed: TrainingShortPresetInput = { name: '午休 15 分钟', minutes: 15, strategy: 'coverage', source: { kind: 'fixed', conditions: gear } };
const plan = makeAdjustmentPlan([{ id: 'private-bench-row', exerciseId: '0025', order: 0, prescription: { sets: 4, repMin: 8, repMax: 10, restSeconds: 60 } }]);

beforeEach(() => {
  useTrainingShortPresetStore.setState(useTrainingShortPresetStore.getInitialState(), true);
  useTrainingVenueStore.setState(useTrainingVenueStore.getInitialState(), true);
  storage.clear();
  failWrite = false;
  releaseWrite = undefined;
});
afterEach(() => vi.unstubAllGlobals());

describe('具名短练预设', () => {
  it('明确保存才写设备键，重载可复用，无处方、锁、感受、原句或备份字段', async () => {
    await presets().load();
    expect(storage.has(key)).toBe(false);
    const equipment = [...gear.equipment];
    const created = await presets().save({
      ...fixed, source: { kind: 'fixed', conditions: { ...gear, equipment } },
      lockedRowIds: ['private-lock'], subjectiveEffort: '私密感受', input: '私密原句', session: plan.sessions[0],
    } as TrainingShortPresetInput);
    if (created.status !== 'saved') throw new Error(created.message);
    equipment.push('dumbbell');
    expect(JSON.parse(storage.get(key)!)).toEqual({ version: 1, presets: [{ id: created.preset.id, ...fixed }] });
    const raw = storage.get(key)!;
    for (const hidden of ['private-lock', '私密感受', '私密原句', 'private-bench-row', 'prescription', 'session']) expect(raw).not.toContain(hidden);
    expect(exportBackup(migratePersistedState({ presets: [created.preset] }), at)).not.toContain(created.preset.name);
    useTrainingShortPresetStore.setState(useTrainingShortPresetStore.getInitialState(), true);
    await presets().load();
    expect(resolveTrainingShortPreset(created.preset).status).toBe('blocked');
    const restored = resolveTrainingShortPreset(presets().presets[0]!);
    if (restored.status !== 'ready') throw new Error(restored.message);
    expect(restored.value).toMatchObject({ minutes: 15, strategy: 'coverage', conditions: gear, venue: null });
    expect(isTrainingShortPresetSelectionCurrent(restored.value)).toBe(true);
    expect(isTrainingShortPresetSelectionCurrent({ ...restored.value })).toBe(false);
    expect(storage.get(key)).toBe(raw);
  });

  it('跟随关联场地当前条件，修改和删除会使旧选择失效，并按现有器械和锁重新计算', async () => {
    await presets().load();
    await venues().load();
    const original = await venues().save(company);
    if (original.status !== 'saved') throw new Error(original.message);
    const created = await presets().save({ ...fixed, source: { kind: 'venue', venue: original.venue } });
    if (created.status !== 'saved') throw new Error(created.message);
    expect(storage.get(key)).toContain(original.venue.id);
    for (const hidden of [company.name, 'barbell', 'bench', 'rack', 'conditions']) expect(storage.get(key)).not.toContain(hidden);
    const first = resolveTrainingShortPreset(created.preset);
    if (first.status !== 'ready') throw new Error(first.message);
    expect(first.value.venueChanged).toBe(false);
    expect(first.value.minutes).toBe(15);
    const rebuild = ({ minutes, strategy, conditions, venue }: typeof first.value) => buildTrainingAdjustment({
      scope: 'session', profile: adjustmentProfile, plan, minutes, strategy, ...conditions, ...(venue ? { venue } : {}),
      lockedRowIds: ['private-bench-row'],
    });
    const okay = rebuild(first.value);
    expect(okay.canApply).toBe(true);
    for (const hidden of [created.preset.id, created.preset.name, original.venue.id, company.name]) {
      expect(JSON.stringify(trainingAdjustmentModelInput(okay))).not.toContain(hidden);
    }

    let unlock!: () => void;
    releaseWrite = new Promise((resolve) => { unlock = resolve; });
    const write = venues().save({ ...company, equipment: ['body weight'], facilities: { unavailable: ['bench'] } }, original.venue);
    expect(isTrainingShortPresetSelectionCurrent(first.value)).toBe(false);
    expect(resolveTrainingShortPreset(created.preset)).toMatchObject({ status: 'blocked', message: expect.stringContaining('正在保存') });
    unlock();
    const updated = await write;
    releaseWrite = undefined;
    if (updated.status !== 'saved') throw new Error(updated.message);
    const second = resolveTrainingShortPreset(created.preset);
    if (second.status !== 'ready') throw new Error(second.message);
    expect(second.value).toMatchObject({ venueChanged: true, venue: updated.venue, conditions: {
      equipment: ['body weight'], facilities: { unavailable: ['bench'] },
    } });
    expect(rebuild(second.value).canApply).toBe(false);
    expect(isTrainingShortPresetSelectionCurrent(first.value)).toBe(false);
    expect(await venues().remove(updated.venue)).toEqual({ status: 'deleted' });
    expect(resolveTrainingShortPreset(created.preset)).toMatchObject({ status: 'blocked', message: expect.stringContaining('已删除') });
  });

  it('失败时保留旧预设与原选择，更新时阻断同一预设，删除后不可重用', async () => {
    await presets().load();
    const result = await presets().save(fixed);
    if (result.status !== 'saved') throw new Error(result.message);
    const original = result.preset;
    const chosen = resolveTrainingShortPreset(original);
    if (chosen.status !== 'ready') throw new Error(chosen.message);
    const before = storage.get(key);
    let release!: () => void;
    releaseWrite = new Promise((resolve) => { release = resolve; });
    failWrite = true;
    const pending = presets().save({ ...fixed, minutes: 20 }, original);
    expect(isTrainingShortPresetSelectionCurrent(chosen.value)).toBe(false);
    expect((await presets().remove(original)).status).toBe('blocked');
    release();
    expect((await pending).status).toBe('blocked');
    expect(isTrainingShortPresetSelectionCurrent(chosen.value)).toBe(true);
    expect(storage.get(key)).toBe(before);
    expect((await presets().remove(original)).status).toBe('blocked');
    expect(storage.get(key)).toBe(before);
    failWrite = false;
    const next = await presets().save({ ...fixed, minutes: 20 }, original);
    if (next.status !== 'saved') throw new Error(next.message);
    expect(next.preset).toMatchObject({ id: original.id, minutes: 20 });
    expect(isTrainingShortPresetSelectionCurrent(chosen.value)).toBe(false);
    expect((await presets().remove(original)).status).toBe('blocked');
    expect(await presets().remove(next.preset)).toEqual({ status: 'deleted' });
    expect(resolveTrainingShortPreset(next.preset).status).toBe('blocked');
    expect(JSON.parse(storage.get(key)!)).toEqual({ version: 1, presets: [] });
  });

  it('设备内未来或损坏格式拒写，修复后可重试，异常时间或同名不改变已保存内容', async () => {
    for (const raw of ['{', JSON.stringify({ version: 2, presets: [] }), JSON.stringify({ version: 1, presets: [null] })]) {
      storage.set(key, raw);
      await presets().load();
      expect(presets().status).toBe('error');
      expect((await presets().save(fixed)).status).toBe('blocked');
      expect(storage.get(key)).toBe(raw);
    }
    storage.set(key, JSON.stringify({ version: 1, presets: [] }));
    await presets().load();
    expect((await presets().save(fixed)).status).toBe('saved');
    const before = storage.get(key);
    expect((await presets().save({ ...fixed, name: '午休 １５ 分钟' })).status).toBe('blocked');
    for (const minutes of [0, 15.5, 241]) expect((await presets().save({ ...fixed, name: '另一套', minutes })).status).toBe('blocked');
    expect(storage.get(key)).toBe(before);
  });

  it('同源旧页不覆盖另一页预设，也不套用已被另一页更新的场地', async () => {
    vi.stubGlobal('document', {});
    vi.stubGlobal('window', { navigator: {}, localStorage: {
      getItem: (item: string) => storage.get(item) ?? null, setItem: (item: string, value: string) => storage.set(item, value),
    } });
    await presets().load();
    await venues().load();
    const venue = await venues().save(company);
    if (venue.status !== 'saved') throw new Error(venue.message);
    const result = await presets().save({ ...fixed, source: { kind: 'venue', venue: venue.venue } });
    if (result.status !== 'saved') throw new Error(result.message);
    const reviewed = resolveTrainingShortPreset(result.preset);
    if (reviewed.status !== 'ready') throw new Error(reviewed.message);
    storage.set(TRAINING_VENUE_STORAGE_KEY, JSON.stringify({ version: 1, venues: [{ ...venue.venue, equipment: ['body weight'] }] }));
    expect(isTrainingShortPresetSelectionCurrent(reviewed.value)).toBe(false);
    expect(resolveTrainingShortPreset(result.preset).status).toBe('blocked');
    storage.set(key, JSON.stringify({ version: 1, presets: [] }));
    expect((await presets().save(fixed, result.preset)).status).toBe('blocked');
    await presets().load();
    expect(presets().presets).toEqual([]);
  });
});
