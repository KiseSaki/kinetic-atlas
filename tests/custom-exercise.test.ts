import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exerciseById, exercises } from '@/data';
import { trainingAdjustmentModelInput } from '@/services/training-adjustment-service';
import { makeLocalAdjustment } from './fixtures/training-adjustment';
import { buildAITrainingContext } from '@/services/ai-workout-context-service';
import { exerciseCatalog } from '@/services/custom-exercise-service';
import { emptyFilters, filterExercises } from '@/services/filter-service';
import { appendManualWorkoutExercise, createManualWorkoutDraft } from '@/services/manual-workout-service';
import { buildMuscleVolumeSnapshot } from '@/services/muscle-volume-service';
import { workoutPersonalRecords } from '@/services/personal-record-service';
import { previewPlanEdit } from '@/services/plan-editor-service';
import { missingWorkoutCombinationExercises } from '@/services/workout-combination-service';
import { findWorkoutExerciseCandidates } from '@/services/workout-exercise-eligibility';
import { defaultProfile, useUserStore } from '@/stores/user-store';
import type { CustomExerciseInput } from '@/types/exercise';

let saved: string | null = null;
let rejectWrite = false;
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async () => saved,
    setItem: async (_key: string, value: string) => {
      if (rejectWrite) throw new Error('模拟存储满');
      saved = value;
    },
    removeItem: async () => { saved = null; },
  },
}));

const get = useUserStore.getState;
const initial = useUserStore.getInitialState();
const fields: CustomExerciseInput = {
  chineseName: '独立哑铃推胸', englishName: 'My Press', exerciseType: 'compound',
  muscleId: 'pectoralis-major', equipment: 'dumbbell', laterality: 'bilateral', note: '仅存于本机的训练备注',
};
const catalog = () => exerciseCatalog(get().customExercises);

beforeEach(async () => {
  rejectWrite = false;
  await useUserStore.persist.rehydrate();
  await useUserStore.setState(initial);
});

async function createCustom() {
  const result = await get().createCustomExercise(fields);
  if (result.status !== 'saved') throw new Error('未创建测试自定义动作。');
  return result.exercise;
}

describe('自定义动作目录', () => {
  it('统一搜索已标注字段并隔离内置库、自动候选和私人备注，写盘失败仍可重试', async () => {
    rejectWrite = true;
    expect(await get().createCustomExercise(fields)).toMatchObject({ status: 'blocked' });
    expect(get().customExercises).toEqual([]);
    rejectWrite = false;
    const item = await createCustom();
    expect(await get().createCustomExercise({ ...fields, englishName: '其他', chineseName: ' 独立哑铃推胸 ' }))
      .toMatchObject({ status: 'blocked', field: 'chineseName' });
    expect(await get().createCustomExercise({ ...fields, englishName: 'ｍｙ  ｐｒｅｓｓ', chineseName: '另一个名称' }))
      .toMatchObject({ status: 'blocked', field: 'englishName' });
    expect(exerciseById.has(item.id)).toBe(false);
    expect(catalog().all).toHaveLength(exercises.length + 1);
    expect(catalog().byId.get(item.id)).not.toHaveProperty('note');
    expect(catalog().byId.get(item.id)).not.toHaveProperty('imagePath');
    expect(catalog().byId.get(item.id)).not.toHaveProperty('instructions');
    expect(filterExercises(catalog().selectable, 'Ｍｙ press', emptyFilters).map(({ id }) => id)).toEqual([item.id]);
    expect(filterExercises(catalog().selectable, '独立哑铃推胸', { ...emptyFilters, environments: ['home'] })).toEqual([]);
    expect(JSON.stringify(trainingAdjustmentModelInput(makeLocalAdjustment()))).not.toContain('独立哑铃推胸');
    expect(get().createBackup()).not.toContain(fields.note);

    const update = await get().updateCustomExercise(item, { ...fields, note: '本机修改' });
    expect(update).toMatchObject({ status: 'saved', exercise: { updatedAt: item.updatedAt, note: '本机修改' } });
    expect(await get().archiveCustomExercise(item)).toMatchObject({ status: 'blocked' });
  });

  it('自由训练完成并归档后保留旧名称和计划、组合、补录与图谱引用', async () => {
    const item = await createCustom();
    const plan = get().createPlan({ name: '自定义训练', splitCount: 3, sessions: [0, 1, 2].map((order) => ({
      name: `第 ${order + 1} 练`, exercises: [{ id: `row-${order}`, exerciseId: item.id, order: 0, prescription: { sets: 1, repMin: 8, repMax: 10 } }],
    })) });
    expect(get().startFreeWorkout().status).toBe('started');
    const draftId = get().activeWorkout!.id;
    expect(get().addWorkoutExercise(draftId, 0, item.id).status).toBe('changed');
    const action = get().activeWorkout!.exercises[0]!;
    const scope = { draftId, exerciseInstanceId: action.exerciseInstanceId, setId: action.sets[0]!.id };
    expect(get().applyWorkoutSetCommand({ ...scope, kind: 'edit', patch: { weightKg: 20, reps: 10 } }).status).toBe('changed');
    expect(get().applyWorkoutSetCommand({ ...scope, kind: 'confirm', confirmedAt: new Date().toISOString() }).status).toBe('changed');
    expect((await get().completeWorkout({ draftId, reviewedDraft: get().activeWorkout! })).status).toBe('completed');
    const log = get().workoutLogs[0]!;
    expect((await get().saveWorkoutCombination(log.id, '重用自定义训练', [0])).status).toBe('saved');

    const rename = await get().updateCustomExercise(item, { ...fields, chineseName: '已更名哑铃推胸' });
    if (rename.status !== 'saved') throw new Error('未更新测试自定义动作。');
    expect((await get().archiveCustomExercise(rename.exercise)).status).toBe('saved');
    expect(catalog().selectableById.has(item.id)).toBe(false);
    expect(catalog().byId.get(item.id)?.chineseName).toBe('已更名哑铃推胸');
    expect(log.exercises[0]?.chineseNameSnapshot).toBe(fields.chineseName);
    expect(workoutPersonalRecords([log], { catalog: catalog() })[0]?.name).toBe(fields.chineseName);
    expect(buildMuscleVolumeSnapshot([log], { range: 'latest', today: log.localDate }, catalog())
      .regions.find(({ muscle }) => muscle.id === 'pectoralis-major')?.primary[0]).toMatchObject({ name: fields.chineseName, sets: 1 });
    expect(JSON.stringify(buildAITrainingContext([log], [log.id], 'analysis').payload)).not.toContain(fields.note);

    const combination = get().workoutCombinations[0]!;
    expect(missingWorkoutCombinationExercises(combination, catalog())).toEqual([]);
    expect(get().startWorkoutCombination(combination, {}).status).toBe('started');
    const combined = get().activeWorkout!;
    expect(combined.exercises[0]?.exerciseId).toBe(item.id);
    expect(await get().discardWorkout(combined.id, combined)).toBe(true);
    expect(previewPlanEdit(plan, { ...plan, name: '保留原动作引用' }, null, catalog()).status).toBe('ready');
    expect(get().startWorkout(plan.id).status).toBe('started');
    expect(get().activeWorkout!.exercises[0]?.chineseNameSnapshot).toBe('已更名哑铃推胸');
    const manual = createManualWorkoutDraft(log.localDate, plan.sessions[0], 'event-fixture', catalog());
    expect(manual.exercises[0]?.exerciseId).toBe(item.id);
    expect(appendManualWorkoutExercise(manual, item.id, catalog()).status).toBe('blocked');
  });

  it('只在主动搜索和核对器械后允许手工替换自定义动作', async () => {
    const item = await createCustom();
    const profile = { ...defaultProfile, location: 'gym' as const, availableEquipment: ['barbell', 'dumbbell'] };
    const request = { kind: 'replace', originalExerciseId: '0025', profile } as const;
    expect(findWorkoutExerciseCandidates(request, '', catalog()).candidates.some(({ exercise }) => exercise.id === item.id)).toBe(false);
    expect(findWorkoutExerciseCandidates(request, fields.chineseName, catalog()).candidates[0])
      .toMatchObject({ exercise: { id: item.id }, reason: expect.stringContaining('未核实') });
    useUserStore.setState({ profile });
    expect(get().startFreeWorkout().status).toBe('started');
    const draftId = get().activeWorkout!.id;
    expect(get().addWorkoutExercise(draftId, 0, '0025').status).toBe('changed');
    const exercise = get().activeWorkout!.exercises[0]!;
    const options = { draftId, exercise, exerciseId: item.id };
    expect(get().replaceWorkoutExercise(options).status).toBe('blocked');
    useUserStore.setState({ profile: { ...profile, excludedEquipment: ['dumbbell'] } });
    expect(get().replaceWorkoutExercise({ ...options, manual: true }).status).toBe('blocked');
    useUserStore.setState({ profile });
    expect(get().replaceWorkoutExercise({ ...options, manual: true }).status).toBe('changed');
    expect(get().activeWorkout!.exercises[0]?.exerciseId).toBe(item.id);
  });
});
