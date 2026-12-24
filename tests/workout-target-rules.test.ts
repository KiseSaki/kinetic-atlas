import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_REST_TARGET_SECONDS } from '@/services/training-cycle-service';
import { sessionWorkoutTargetBasis } from '@/services/workout-target-service';
import {
  createWorkoutTargetRules, selectWorkoutTargetRule, WORKOUT_TARGET_RULES_STORAGE_KEY, workoutTargetRuleKey, workoutTargetRuleSource,
} from '@/stores/workout-target-rules';
import { makeAdjustmentPlan } from './fixtures/training-adjustment';

const key = WORKOUT_TARGET_RULES_STORAGE_KEY;
const row = { id: 'press', order: 0, exerciseId: '0025', prescription: { sets: 4, repMin: 8, repMax: 10 } };
const plan = makeAdjustmentPlan([row]);
const session = plan.sessions[0]!;
const basis = sessionWorkoutTargetBasis(plan, session, row)!;
const rule = { enabled: true, incrementKg: 2.5, repMin: 8, repMax: 10 };
const memoryKey = workoutTargetRuleKey(basis);

function device(raw = new Map<string, string>()) {
  const getItem = (name: string) => raw.get(name) ?? null;
  const setItem = (name: string, value: string) => { raw.set(name, value); };
  return { raw, web: { getItem, setItem }, native: { getItem: vi.fn(async (name: string) => getItem(name)), setItem: vi.fn(async (name: string, value: string) => setItem(name, value)) } };
}

describe('计划动作的本机进阶记忆', () => {
  it('同动作的计划、练次和行分别隔离，临时启用不会写盘', async () => {
    const { native, raw } = device();
    const store = createWorkoutTargetRules(native, () => undefined);
    expect(store.getState().setRule(basis, rule)).toEqual({ status: 'saved' });
    expect(selectWorkoutTargetRule(store.getState(), basis)).toEqual(rule);
    for (const other of [{ ...basis, planId: '另一计划' }, { ...basis, planSessionId: '另一练次' },
      { ...basis, planExerciseId: '同名动作的另一行' }, { ...basis, exerciseId: '0289' }]) {
      expect(selectWorkoutTargetRule(store.getState(), other)).toBeUndefined();
    }
    expect(raw.size).toBe(0);
    const reopened = createWorkoutTargetRules(native, () => undefined);
    await reopened.getState().load();
    expect(selectWorkoutTargetRule(reopened.getState(), basis)).toBeUndefined();
  });

  it('本人记住后可冷启动、暂时覆盖、关闭，并在原行遗失后清除', async () => {
    const { native, raw } = device();
    const initial = createWorkoutTargetRules(native, () => undefined);
    await initial.getState().load();
    const privateDetails = { ...rule, prompt: '本地原句', load: 60 };
    expect(await initial.getState().remember(basis, privateDetails, undefined)).toEqual({ status: 'saved' });
    expect(JSON.parse(raw.get(key)!)).toEqual({ version: 1, remembered: [{
      planId: plan.id, planSessionId: session.id, planExerciseId: row.id, exerciseId: row.exerciseId, prescription: row.prescription, rule,
    }] });
    const reopened = createWorkoutTargetRules(native, () => undefined);
    await reopened.getState().load();
    expect(selectWorkoutTargetRule(reopened.getState(), basis)).toEqual(rule);
    reopened.getState().setRule(basis, { ...rule, incrementKg: 1 });
    expect(selectWorkoutTargetRule(reopened.getState(), basis)?.incrementKg).toBe(1);
    await expect(reopened.getState().disable(reopened.getState().remembered[memoryKey]!)).resolves.toEqual({ status: 'saved' });
    const disabled = createWorkoutTargetRules(native, () => undefined);
    await disabled.getState().load();
    expect(selectWorkoutTargetRule(disabled.getState(), basis)).toEqual({ ...rule, enabled: false });
    expect(workoutTargetRuleSource([], basis)).toBeUndefined();
    await expect(disabled.getState().clear(disabled.getState().remembered[memoryKey]!)).resolves.toEqual({ status: 'saved' });
    const cleared = createWorkoutTargetRules(native, () => undefined);
    await cleared.getState().load();
    expect(cleared.getState().remembered).toEqual({});
  });

  it('默认休息等于开练实际默认秒数，明确 0 与任何处方变化均需重新核对', () => {
    const { native } = device();
    const store = createWorkoutTargetRules(native, () => undefined);
    store.getState().setRule(basis, rule);
    const defaultRest = { ...basis, prescription: { ...row.prescription, restSeconds: DEFAULT_REST_TARGET_SECONDS } };
    expect(workoutTargetRuleSource([plan], defaultRest)?.prescription).toBe(row.prescription);
    expect(selectWorkoutTargetRule(store.getState(), defaultRest)).toEqual(rule);
    for (const change of [{ restSeconds: 0 }, { restSeconds: 150 }, { repMin: 6 }, { repMax: 12 }, { sets: 3 }, { durationSeconds: 20 }]) {
      const changed = { ...basis, prescription: { ...row.prescription, ...change } };
      expect(workoutTargetRuleSource([plan], changed)).toBeUndefined();
      expect(selectWorkoutTargetRule(store.getState(), changed)).toBeUndefined();
    }
    expect(workoutTargetRuleSource([{ ...plan, archivedAt: '2026-01-01T00:00:00Z' }], basis)).toBeUndefined();
  });

  it('格式无效与写入失败时保留原始字节，仅临时规则仍可用', async () => {
    const { native, raw } = device(new Map([[key, '{"version":2,"remembered":[]}']]));
    const store = createWorkoutTargetRules(native, () => undefined);
    await store.getState().load();
    expect(store.getState().status).toBe('error');
    expect((await store.getState().remember(basis, rule, undefined)).status).toBe('blocked');
    expect(raw.get(key)).toBe('{"version":2,"remembered":[]}');
    expect(store.getState().setRule(basis, rule).status).toBe('saved');
    raw.delete(key);
    await store.getState().load();
    await store.getState().remember(basis, rule, undefined);
    const before = raw.get(key);
    const memory = store.getState().remembered[memoryKey]!;
    native.setItem.mockRejectedValueOnce(new Error('disk full'));
    await expect(store.getState().clear(memory)).resolves.toMatchObject({ status: 'blocked' });
    expect(raw.get(key)).toBe(before);
    expect(store.getState().remembered[memoryKey]).toBe(memory);
  });

  it('另一页的更新即时拒用旧规则，等待写锁期间的变化也拒绝提交', async () => {
    const { native, web, raw } = device();
    let release: (() => void) | undefined;
    const locks = { request: (_: string, commit: () => boolean) => new Promise<boolean>((resolve) => {
      release = () => resolve(commit());
    }) } as unknown as LockManager;
    const left = createWorkoutTargetRules(native, () => ({ storage: web, locks }));
    const right = createWorkoutTargetRules(native, () => ({ storage: web }));
    await Promise.all([left.getState().load(), right.getState().load()]);
    const saving = left.getState().remember(basis, rule, undefined);
    expect(left.getState().saving).toBe(true);
    expect((await right.getState().remember(basis, { ...rule, incrementKg: 1 }, undefined)).status).toBe('saved');
    const before = raw.get(key);
    release!();
    expect((await saving).status).toBe('blocked');
    expect(left.getState().status).toBe('stale');
    expect(raw.get(key)).toBe(before);
    await left.getState().load();
    expect(selectWorkoutTargetRule(left.getState(), basis)?.incrementKg).toBe(1);
    await right.getState().clear(right.getState().remembered[memoryKey]!);
    expect(selectWorkoutTargetRule(left.getState(), basis)).toBeUndefined();
    expect((await left.getState().clear(left.getState().remembered[memoryKey]!)).status).toBe('blocked');
    expect(native.setItem).not.toHaveBeenCalled();
  });
});
