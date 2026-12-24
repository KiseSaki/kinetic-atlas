import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankPlanEditorInput, makePlanEditorExercise, parsePlanEditorNumber, planSections, previewPlanEdit, validatePlanEditor, type PlanEditPreview, type PlanEditorInput } from '@/services/plan-editor-service';
import { useUserStore } from '@/stores/user-store';
import type { SplitCount, TrainingPlan, WorkoutDraft } from '@/types/training';

const storage = new Map<string, string>();
const storageKey = 'kinetic-atlas-user-v1';
let failNextWrite = false;

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      if (failNextWrite) {
        failNextWrite = false;
        throw new Error('模拟编辑保存失败');
      }
      storage.set(key, value);
    },
    removeItem: async (key: string) => { storage.delete(key); },
  },
}));

function input(splitCount: SplitCount = 3): PlanEditorInput {
  return {
    name: '计划练习', splitCount,
    sessions: Array.from({ length: splitCount }, (_, index) => ({
      id: `editor-${index}`, order: index, name: `第 ${index + 1} 练`,
      exercises: [{ id: `editor-row-${index}`, exerciseId: '0025', order: 0, prescription: { sets: 1, repMin: 21, repMax: 201, restSeconds: 0 } }],
    })),
  };
}

function preview(base: TrainingPlan, next: PlanEditorInput, draft?: WorkoutDraft | null): PlanEditPreview {
  const result = previewPlanEdit(base, next, draft);
  if (result.status === 'blocked') throw new Error(result.message);
  return result.preview;
}

async function create(splitCount: SplitCount = 3): Promise<TrainingPlan> {
  const result = await useUserStore.getState().saveNewPlan(input(splitCount));
  if (result.status === 'blocked') throw new Error(result.message);
  return result.plan;
}

beforeEach(async () => {
  storage.clear();
  failNextWrite = false;
  await useUserStore.persist.rehydrate();
  useUserStore.setState({ plans: [], activePlanId: null, activeWorkout: null, pendingWorkoutSave: null, workoutLogs: [], workoutSkips: [] });
  await useUserStore.getState().retryDataWrite();
});

describe('计划编辑规则', () => {
  it.each([3, 4, 5, 6, 7] as const)('空白计划从偏好的每轮 %i 练开始', (splitCount) => {
    const blank = createBlankPlanEditorInput(splitCount);
    expect(blank).toMatchObject({ name: '', splitCount });
    expect(blank.sessions).toHaveLength(splitCount);
    expect(blank.sessions.map(({ order, name, exercises }) => [order, name, exercises])).toEqual(
      Array.from({ length: splitCount }, (_, order) => [order, `第 ${order + 1} 练`, []]),
    );
  });
  it('处方保留合法的 21、201 次、计时及零休息，错误给出单元和动作行', () => {
    const form = input(7);
    expect(validatePlanEditor(form)).toBeNull();
    expect(parsePlanEditorNumber('sets', '２０')).toEqual({ kind: 'value', value: 20 });
    expect(parsePlanEditorNumber('sets', '21')).toMatchObject({ kind: 'invalid' });
    expect(parsePlanEditorNumber('sets', '')).toMatchObject({ kind: 'invalid' });
    expect(parsePlanEditorNumber('repMin', '21')).toEqual({ kind: 'value', value: 21 });
    expect(parsePlanEditorNumber('repMax', '２０１')).toEqual({ kind: 'value', value: 201 });
    expect(parsePlanEditorNumber('restSeconds', '0')).toEqual({ kind: 'value', value: 0 });
    expect(parsePlanEditorNumber('restSeconds', '')).toEqual({ kind: 'empty' });
    expect(parsePlanEditorNumber('durationSeconds', '2.5')).toMatchObject({ kind: 'invalid' });
    form.sessions[5]!.exercises[0]!.prescription = { sets: 20, durationSeconds: 45, restSeconds: 0 };
    expect(validatePlanEditor(form)).toBeNull();
    form.sessions[5]!.exercises[0]!.prescription = { sets: 20, repMin: 201, repMax: 21 };
    expect(validatePlanEditor(form)).toMatchObject({ sessionId: 'editor-5', exerciseId: 'editor-row-5', exerciseIndex: 0, field: 'repMax' });
    form.sessions[5]!.exercises = [];
    expect(validatePlanEditor(form)).toMatchObject({ sessionIndex: 5, field: 'exercises' });
    const invalid = { ...input(), sessions: input().sessions.slice(0, 2) };
    expect(validatePlanEditor(invalid)).toMatchObject({ field: 'sessions' });
  });

  it('3 和 7 分化可创建、复制、归档、还原，新计划及副本每层 ID 都独立', async () => {
    const three = await create(3);
    const seven = await create(7);
    const state = useUserStore.getState();
    expect(planSections(state.plans, state.activePlanId)).toMatchObject({ active: seven, other: [three], archived: [] });
    const first = state.duplicatePlan(seven.id)!;
    const second = state.duplicatePlan(seven.id)!;
    expect(first).toMatchObject({ cycleNumber: 1, currentSessionIndex: 0, splitCount: 7 });
    const keys = [seven, first, second].flatMap((plan) => [plan.id, ...plan.sessions.flatMap((unit) => [unit.id, ...unit.exercises.map(({ id }) => id)])]);
    // 原创建表单在不同计划间可沿用输入行 ID，副本的新单元和新动作行不能沿用原 ID。
    expect(new Set(keys).size).toBe(keys.length);
    state.archivePlan(seven.id);
    expect(planSections(useUserStore.getState().plans, useUserStore.getState().activePlanId).archived.map(({ id }) => id)).toEqual([seven.id]);
    state.restorePlan(seven.id);
    expect(planSections(useUserStore.getState().plans, useUserStore.getState().activePlanId).archived).toEqual([]);
    expect(useUserStore.getState().workoutLogs).toEqual([]);
  });

  it('归一顺序不换 ID，其他练的编辑保留实时草稿，移动当前单元先预览影响', async () => {
    const plan = await create();
    const actions = useUserStore.getState();
    expect(actions.startWorkout(plan.id).status).toBe('started');
    const draft = useUserStore.getState().activeWorkout!;
    const [one, two, three] = plan.sessions;
    const otherUnit = { ...two!, exercises: [...two!.exercises, makePlanEditorExercise(two!, '0289')] };
    const harmless = preview(plan, { ...plan, sessions: [one!, three!, otherUnit] }, draft);
    expect(harmless.affectedDraft).toBeUndefined();
    expect(harmless.changes).toMatchObject({ orderChanged: true, changedSessions: [two!.id], nextSessionChanged: false });
    const edit = await actions.savePlanEdit(harmless);
    expect(edit.status).toBe('saved');
    if (edit.status !== 'saved') return;
    expect(edit.plan.sessions.map(({ id, order }) => [id, order])).toEqual([[one!.id, 0], [three!.id, 1], [two!.id, 2]]);
    expect(useUserStore.getState().activeWorkout).toBe(draft);

    const moved = preview(edit.plan, { ...edit.plan, sessions: [...edit.plan.sessions.slice(1), edit.plan.sessions[0]!] }, draft);
    expect(moved.affectedDraft).toBe(draft);
    expect(moved.plan.currentSessionIndex).toBe(2);
    expect(moved.plan.sessions[2]?.id).toBe(one!.id);
    expect(await actions.savePlanEdit(moved)).toMatchObject({ status: 'blocked' });
    expect(await actions.savePlanEdit(moved, draft)).toMatchObject({ status: 'saved', plan: { currentSessionIndex: 2, cycleNumber: 1 } });
    expect(useUserStore.getState().activeWorkout).toBeNull();
  });

  it('保存预览过期不得覆盖较新计划或草稿；写失败恢复原计划及原草稿', async () => {
    const plan = await create();
    const actions = useUserStore.getState();
    const renamed = preview(plan, { ...plan, name: '较早的预览' });
    actions.updatePlan(plan.id, { name: '较新的名称' });
    expect(await actions.savePlanEdit(renamed)).toMatchObject({ status: 'blocked' });
    expect(useUserStore.getState().plans[0]?.name).toBe('较新的名称');

    const current = useUserStore.getState().plans[0]!;
    expect(actions.startWorkout(current.id).status).toBe('started');
    const originalDraft = useUserStore.getState().activeWorkout!;
    const edited = { ...current, sessions: current.sessions.map((session, index) => index === 0 ? {
      ...session, exercises: session.exercises.map((row) => ({ ...row, prescription: { ...row.prescription, restSeconds: 10 } })),
    } : session) };
    const oldPreview = preview(current, edited, originalDraft);
    const row = originalDraft.exercises[0]!;
    actions.updateWorkoutSet(row.planExerciseId, row.sets[0]!.id, { weightKg: 62.5 });
    const draft = useUserStore.getState().activeWorkout!;
    expect(draft).not.toBe(originalDraft);
    expect(await actions.savePlanEdit(oldPreview, originalDraft)).toMatchObject({ status: 'blocked' });

    await actions.retryDataWrite();
    const updatedPreview = preview(current, edited, draft);
    failNextWrite = true;
    expect(await actions.savePlanEdit(updatedPreview, draft)).toMatchObject({ status: 'blocked' });
    expect(useUserStore.getState().activeWorkout).toBe(draft);
    expect(useUserStore.getState().plans[0]).toBe(current);
    expect(JSON.parse(storage.get(storageKey)!).state.plans[0].sessions[0].exercises[0].prescription.restSeconds).toBe(0);
    expect(await actions.savePlanEdit(updatedPreview, draft)).toMatchObject({ status: 'saved' });
    expect(useUserStore.getState().plans[0]?.sessions[0]?.exercises[0]?.prescription.restSeconds).toBe(10);
    expect(useUserStore.getState().workoutLogs).toEqual([]);
  });

  it('新建落盘失败不会覆盖当前训练或产生重复，原因跳过不改变循环', async () => {
    const plan = await create();
    const actions = useUserStore.getState();
    actions.startWorkout(plan.id);
    const draft = useUserStore.getState().activeWorkout!;
    await actions.retryDataWrite();
    expect(await actions.saveNewPlan(input())).toMatchObject({ status: 'blocked' });
    failNextWrite = true;
    expect(await actions.saveNewPlan(input(), draft)).toMatchObject({ status: 'blocked' });
    const afterFailure = useUserStore.getState();
    expect(afterFailure.activeWorkout).toBe(draft);
    expect(afterFailure.activePlanId).toBe(plan.id);
    expect(afterFailure.plans).toEqual([plan]);
    expect(() => actions.skipWorkout(plan.id, ' ')).toThrow('请填写跳过原因');
    actions.skipWorkout(plan.id, ' 时间不足 ');
    const afterSkip = useUserStore.getState();
    expect(afterSkip.workoutSkips).toMatchObject([{ reason: '时间不足', sessionOrderSnapshot: 0, cycleNumber: 1 }]);
    expect(afterSkip.plans[0]).toBe(plan);
    expect(afterSkip.activeWorkout).toBe(draft);
    expect(afterSkip.workoutLogs).toEqual([]);
  });
});
