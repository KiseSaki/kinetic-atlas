import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exportBackup, parseBackup } from '@/services/backup-service';
import { latestWeight, weightTrend } from '@/services/body-weight-service';
import { overwriteBodyWeightData, previewBodyWeightMerge, reviseBodyWeight } from '@/services/body-weight-sync-service';
import { applyMergeSync, uploadBackup, type FetchLike } from '@/services/sync-service';
import { partializeUserState, USER_STATE_STORAGE_KEY, USER_STATE_VERSION } from '@/stores/user-persistence';
import { useUserStore } from '@/stores/user-store';
import type { BodyWeightData, BodyWeightRecord } from '@/types/body-weight';

const disk = new Map<string, string>();
let fail = false;
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {
  getItem: async (name: string) => disk.get(name) ?? null,
  getAllKeys: async () => [...disk.keys()],
  setItem: async (name: string, value: string) => {
    if (fail) throw new Error('模拟空间不足');
    disk.set(name, value);
  },
  removeItem: async (name: string) => { disk.delete(name); },
} }));

const at = '2026-12-16T08:00:00.000Z';
const original: BodyWeightRecord = { id: 'sample', weightKg: 82, localDate: '2026-12-16', recordedAt: at, source: 'manual' };
const rows = (...bodyWeightRecords: BodyWeightRecord[]): BodyWeightData => ({ bodyWeightRecords, bodyWeightDeletions: [] });
const localEdit = reviseBodyWeight(original, 81.5, 'test-local-head');
const remoteEdit = reviseBodyWeight(original, 80.8, 'test-remote-head');
const get = () => useUserStore.getState();

beforeEach(async () => {
  fail = false;
  disk.clear();
  await useUserStore.persist.rehydrate();
  await useUserStore.setState({ ...rows(original), activeWorkout: null, pendingWorkoutSave: null });
});

describe('体重版本和删除依据', () => {
  it('两端发起顺序互换，保留更正的后续版本，并核对实际旧值', () => {
    const newest = reviseBodyWeight(localEdit, 81.2, 'test-next-head');
    for (const old of [original, localEdit]) {
      for (const [remote, local] of [[old, newest], [newest, old]] as const) {
        expect(previewBodyWeightMerge(rows(remote), rows(local))).toMatchObject({ data: rows(newest), conflicts: [] });
      }
    }
    const anotherLegacyValue = { ...original, weightKg: 83 };
    expect(previewBodyWeightMerge(rows(anotherLegacyValue), rows(newest)).conflicts).toHaveLength(1);
    expect(previewBodyWeightMerge(rows(newest), rows(anotherLegacyValue)).conflicts).toHaveLength(1);
    expect(newest.revision?.supersedes).not.toContain('82');
  });

  it('同值分支记下两支来源，随后更新能跨任一较旧分支收敛', () => {
    const matching = reviseBodyWeight(original, localEdit.weightKg, 'test-matching-head');
    const left = previewBodyWeightMerge(rows(matching), rows(localEdit));
    const right = previewBodyWeightMerge(rows(localEdit), rows(matching));
    expect(left).toEqual(right);
    expect(left.conflicts).toEqual([]);
    const correction = reviseBodyWeight(left.data.bodyWeightRecords[0]!, 80, 'test-newest');
    for (const previous of [localEdit, matching]) {
      expect(previewBodyWeightMerge(rows(previous), rows(correction))).toMatchObject({ data: rows(correction), conflicts: [] });
    }
  });

  it('同时间两端排序一致，趋势每天只出现一笔，保留被采样记录的来源', () => {
    const duplicateDate: BodyWeightRecord = { ...original, id: 'z-sample', weightKg: 80, source: 'workout' };
    for (const records of [[original, duplicateDate], [duplicateDate, original]]) {
      expect(latestWeight(records)).toBe(duplicateDate);
      expect(weightTrend(records, 1, new Date(2026, 11, 16, 12))).toEqual([{ localDate: original.localDate, weightKg: 80 }]);
    }
  });

  it('v29 按原样读取，v30 备份保留删除，坏值、重复 ID 和未来文件拒写', async () => {
    const state = partializeUserState(get());
    const old = JSON.parse(exportBackup(state, at));
    old.stateVersion = 29;
    delete old.data.bodyWeightDeletions;
    expect(parseBackup(JSON.stringify(old)).data.bodyWeightRecords).toEqual([original]);
    const deleted = { ...rows(), bodyWeightDeletions: [original.id] };
    const file = exportBackup({ ...state, ...deleted }, at);
    expect(parseBackup(file)).toMatchObject({ stateVersion: 30, data: deleted });
    for (const [remote, local] of [[deleted, rows(localEdit)], [rows(localEdit), deleted]] as const) {
      expect(previewBodyWeightMerge(remote, local)).toEqual({ data: deleted, conflicts: [] });
      expect(overwriteBodyWeightData(local, remote)).toEqual(deleted);
    }
    const bad = { ...old, stateVersion: USER_STATE_VERSION };
    for (const bodyWeightRecords of [{}, [original, localEdit]]) {
      expect(() => parseBackup(JSON.stringify({ ...bad, data: { ...bad.data, bodyWeightRecords } }))).toThrow('体重记录格式无效');
    }
    await expect(get().importBackup(JSON.stringify({ ...bad, stateVersion: USER_STATE_VERSION + 1 }))).rejects.toThrow('较新版本');
    expect(get().bodyWeightRecords).toEqual([original]);
  });
});

describe('体重的远端提交和本机恢复', () => {
  it('并行不同值不发 PUT，明确选择后双方不再报告同一冲突', async () => {
    const state = partializeUserState(get());
    const config = { baseUrl: 'https://dav.example.test', username: 'fake', password: 'fake' };
    for (const [chosen, other] of [[localEdit, remoteEdit], [remoteEdit, localEdit]] as const) {
      let raw = exportBackup({ ...state, ...rows(other) }, at);
      let puts = 0;
      const fetch: FetchLike = async (_url, request) => {
        if (request.method === 'PUT') {
          expect(request.headers['If-Match']).toBe('"quoted-version"');
          raw = request.body!;
          puts += 1;
        }
        return { status: 200, headers: { get: (name) => name === 'ETag' ? '"quoted-version"' : null }, text: async () => raw };
      };
      const localState = { ...state, ...rows(chosen) };
      await expect(applyMergeSync(localState, config, at, fetch)).rejects.toThrow('不同的体重更正');
      expect(puts).toBe(0);
      const uploaded = overwriteBodyWeightData(localState, parseBackup(raw).data);
      await uploadBackup(localState, config, at, fetch);
      expect(puts).toBe(1);
      const resolved = parseBackup(raw).data;
      expect(resolved).toMatchObject(uploaded);
      expect(resolved.bodyWeightRecords[0]).toMatchObject({ weightKg: chosen.weightKg });
      expect(previewBodyWeightMerge(resolved, rows(other))).toMatchObject({ data: uploaded, conflicts: [] });
      const editedBeforeReceivingDecision = reviseBodyWeight(chosen, 79, 'test-older-editor');
      const later = previewBodyWeightMerge(resolved, rows(editedBeforeReceivingDecision)).data;
      expect(later.bodyWeightRecords[0]).toMatchObject({ weightKg: 79 });
      expect(previewBodyWeightMerge(later, rows(other)).conflicts).toEqual([]);
    }
  });

  it('更正、删除和覆盖的失败都不发布，成功重开保留墓碑并过滤旧文件', async () => {
    const before = disk.get(USER_STATE_STORAGE_KEY);
    const position = get().bodyWeightRecords[0]!;
    fail = true;
    await expect(get().updateBodyWeight(position, 81.5)).resolves.toBe(false);
    await expect(get().deleteBodyWeight(position.id, position)).resolves.toBe(false);
    expect(get().bodyWeightRecords[0]).toBe(position);
    expect(disk.get(USER_STATE_STORAGE_KEY)).toBe(before);

    fail = false;
    await expect(get().updateBodyWeight(position, 81.5)).resolves.toBe(true);
    await expect(get().deleteBodyWeight(position.id, position)).resolves.toBe(false);
    const oldBackup = exportBackup({ ...partializeUserState(get()), ...rows(original) }, at);
    await expect(get().deleteBodyWeight(position.id, get().bodyWeightRecords[0])).resolves.toBe(true);
    const committed = disk.get(USER_STATE_STORAGE_KEY);
    fail = true;
    await expect(get().importBackup(oldBackup)).rejects.toThrow('备份尚未保存');
    expect(disk.get(USER_STATE_STORAGE_KEY)).toBe(committed);
    fail = false;
    await get().importBackup(oldBackup);
    await useUserStore.persist.rehydrate();
    expect(get().bodyWeightRecords).toEqual([]);
    expect(get().bodyWeightDeletions).toEqual([position.id]);
  });
});
