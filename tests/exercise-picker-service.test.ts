import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exerciseCatalog } from '@/services/custom-exercise-service';
import { arrangeExercisePickerRows, canPickPlanExercise, exerciseQuickPicks, firstSetExerciseChoices, freeWorkoutPickerOptions } from '@/services/exercise-picker-service';
import { emptyFilters, filterExercises } from '@/services/filter-service';
import { appendPlanEditorExercises } from '@/services/plan-editor-service';
import { findWorkoutExerciseCandidates } from '@/services/workout-exercise-eligibility';
import { defaultProfile, useUserStore } from '@/stores/user-store';
import type { CustomExercise } from '@/types/exercise';
import type { FreeWorkoutLog, ManualWorkoutLog, PlanSession, WorkoutExerciseResult } from '@/types/training';

let stored: string | null = null;
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async () => stored,
    setItem: async (_key: string, value: string) => { stored = value; },
    removeItem: async () => { stored = null; },
  },
}));

const now = '2026-12-22T10:00:00.000Z';
const archived: CustomExercise = {
  id: 'custom-retired', chineseName: '已归档自定卧推', exerciseType: 'compound', muscleId: 'pectoralis-major',
  equipment: 'dumbbell', laterality: 'bilateral', createdAt: now, updatedAt: now, archivedAt: now,
};

function row(exerciseId: string, completed = true): WorkoutExerciseResult {
  return { exerciseId, completed, chineseNameSnapshot: exerciseId, englishNameSnapshot: exerciseId,
    sets: [{ id: `set-${exerciseId}`, type: 'working', reps: 8, weightKg: 10 }],
  };
}

function freeLog(id: string, day: string, exercises: WorkoutExerciseResult[]): FreeWorkoutLog {
  return { id, source: 'free', sourceDraftId: `draft-${id}`, localDate: day,
    startedAt: `${day}T08:00:00.000Z`, completedAt: `${day}T09:00:00.000Z`, exercises,
  };
}

beforeEach(async () => {
  stored = null;
  await useUserStore.persist.rehydrate();
  await useUserStore.setState(useUserStore.getInitialState());
});

describe('动作选择器常用来源', () => {
  it('首次能先看适合现有条件的原始中文步骤，已知名称仍可搜索偏好外的本次动作', () => {
    const choices = firstSetExerciseChoices(defaultProfile);
    expect(choices.map(({ id }) => id)).toEqual(['0659', '0662', '0294', '0334']);
    expect(choices[0]).toMatchObject({ requiresWall: true, steps: [expect.stringContaining('墙'), ...choices[0]!.steps.slice(1)] });
    expect(choices.every(({ steps }) => steps.length && steps.every((step) => /\p{Script=Han}/u.test(step)))).toBe(true);
    const bodyweightOnly = { ...defaultProfile, availableEquipment: ['body weight'] };
    expect(firstSetExerciseChoices(bodyweightOnly).map(({ id }) => id)).toEqual(['0659', '0662']);
    expect(firstSetExerciseChoices({ ...bodyweightOnly, avoidedPatterns: ['水平推'] })).toEqual([]);
    const { exercises, notices } = freeWorkoutPickerOptions(bodyweightOnly);
    expect(filterExercises(exercises, '杠铃卧推', emptyFilters).some(({ id }) => id === '0025')).toBe(true);
    expect(notices.get('0025')).toContain('仅本次');
  });

  it('按实际训练时间和独立场次取常练，合并所有来源并过滤已归档动作', () => {
    const latest = freeLog('latest', '2026-12-21', [row('0289'), row('0292'), row('0292'), row('0025', false), row(archived.id)]);
    const older: ManualWorkoutLog = { id: 'old-day', source: 'manual', localDate: '2026-11-01',
      entryId: 'event-older', recordedAt: '2026-12-22T09:00:00.000Z', exercises: [row('0292'), row('0001')],
    };
    const catalog = exerciseCatalog([archived]);
    const picks = exerciseQuickPicks([older, latest, latest], ['0662', '0292', '0289', '0289', archived.id, 'custom-missing'], catalog);
    expect(picks.recent).toEqual(['0289', '0292', '0001']);
    expect(picks.frequent).toEqual(['0292', '0289', '0001']);
    expect(picks.favorites).toEqual(['0662', '0292', '0289']);
    expect(picks.all).toEqual(['0289', '0292', '0001', '0662']);
    expect(picks.sourcesById.get('0292')).toEqual(['recent', 'frequent', 'favorites']);
    expect(picks.sourcesById.has('0025')).toBe(false);
    expect(exerciseQuickPicks([], ['0662'], catalog)).toMatchObject({ recent: [], frequent: [], all: ['0662'] });
  });

  it('关键词相关度、正式筛选与明确排除优先于快速来源', () => {
    const { selectable } = exerciseCatalog();
    const fixtures = ['0025', '0289', '0292', '0662'];
    const profile = { ...defaultProfile, excludedEquipment: ['dumbbell'] };
    const options = selectable.filter((item) => fixtures.includes(item.id) && canPickPlanExercise(item, profile));
    expect(options.map(({ id }) => id)).toEqual(['0025', '0662']);
    const matches = filterExercises(options, '俯卧撑', { ...emptyFilters, equipment: ['body weight'] });
    expect(arrangeExercisePickerRows(matches, ({ id }) => id, ['0289', '0025', '0662'], true).map(({ id }) => id)).toEqual(['0662']);
    const ordered = [{ id: '0025' }, { id: '0662' }, { id: '0025' }];
    expect(arrangeExercisePickerRows(ordered, ({ id }) => id, ['0662', '0025', '0662']).map(({ id }) => id)).toEqual(['0662', '0025']);
    expect(arrangeExercisePickerRows(ordered, ({ id }) => id, ['0662', '0025'], true).map(({ id }) => id)).toEqual(['0025', '0662']);
    expect(findWorkoutExerciseCandidates({ kind: 'add', profile }, '哑铃卧推').candidates.some(({ exercise }) => exercise.id === '0289')).toBe(false);
  });

  it('计划批量去重并保留原有处方，新增项获得同一套默认组次', () => {
    const original: PlanSession = {
      id: 'unit', name: '上肢', order: 0,
      exercises: [{ id: 'bench', exerciseId: '0289', order: 0, prescription: { sets: 4, repMin: 8, repMax: 10, restSeconds: 0 } }],
    };
    const selection = ['0289', '0025', '1512', '1512', '0662'];
    const result = appendPlanEditorExercises(original, selection, exerciseCatalog(), defaultProfile);
    if (result.status !== 'ready') throw new Error(result.message);
    expect(result.session.exercises.map(({ exerciseId }) => exerciseId)).toEqual(['0289', '0025', '1512', '0662']);
    expect(result.session.exercises[0]).toBe(original.exercises[0]);
    expect(result.session.exercises[1]?.prescription).toEqual({ sets: 3, repMin: 8, repMax: 12 });
    expect(result.session.exercises[2]?.prescription).toEqual({ sets: 3, durationSeconds: 30 });
    expect(appendPlanEditorExercises(original, ['0025', archived.id], exerciseCatalog([archived]), defaultProfile).status).toBe('blocked');
    expect(appendPlanEditorExercises(original, ['0025'], exerciseCatalog(), { ...defaultProfile, excludedEquipment: ['barbell'] }).status).toBe('blocked');
    expect(original.exercises).toHaveLength(1);
  });

  it('自由训练一次原子添加原偏好外的动作，拒绝归档动作和过期提交，重启保留草稿', async () => {
    const get = useUserStore.getState;
    useUserStore.setState({ customExercises: [archived] });
    const profile = get().profile;
    expect(get().startFreeWorkout().status).toBe('started');
    const current = get().activeWorkout!;
    expect(get().addWorkoutExercises(current.id, 0, ['0289', archived.id]).status).toBe('blocked');
    expect(get().activeWorkout).toBe(current);
    expect(get().addWorkoutExercises(current.id, 0, ['0289', '0662', '0289', '0292', '0025']).status).toBe('changed');
    expect(get().activeWorkout?.exercises.map(({ exerciseId }) => exerciseId)).toEqual(['0289', '0662', '0292', '0025']);
    expect(get().activeWorkout?.nextExerciseSequence).toBe(4);
    expect(get().profile).toBe(profile);
    const added = get().activeWorkout;
    expect(get().addWorkoutExercises(current.id, 0, ['0662']).status).toBe('blocked');
    expect(get().activeWorkout).toBe(added);
    // 不同次的明确添加仍可记录同一动作再次训练。
    expect(get().addWorkoutExercises(current.id, 4, ['0289']).status).toBe('changed');
    const saved = get().activeWorkout;
    await useUserStore.persist.rehydrate();
    expect(get().activeWorkout).toEqual(saved);
    expect(get().profile).toEqual(profile);
    expect(get().plans).toEqual([]);
  });

  it('自由训练的搜索、常用与收藏共用资格，提交时执行最新的排除和回避', () => {
    const get = useUserStore.getState;
    const catalog = exerciseCatalog([archived]);
    const log = freeLog('old-bench', '2026-12-21', [row('0025')]);
    const quick = exerciseQuickPicks([log], ['0025', archived.id], catalog);
    expect(quick.sourcesById.get('0025')).toEqual(['recent', 'frequent', 'favorites']);
    const options = () => freeWorkoutPickerOptions(get().profile, catalog);
    const quickRows = () => arrangeExercisePickerRows(options().exercises, ({ id }) => id, quick.all);
    expect(quickRows()).toMatchObject([{ id: '0025' }]);
    expect(options().notices.get('0025')).toBe('仅本次 · 超出器械或场地偏好');
    expect(options().exercises.some(({ id }) => id === archived.id)).toBe(false);
    expect(get().activeWorkout).toBeNull();

    expect(get().startFreeWorkout().status).toBe('started');
    const draft = get().activeWorkout!;
    get().updateProfile({ excludedEquipment: ['barbell'] });
    expect(quickRows()).toEqual([]);
    expect(options().notices.has('0025')).toBe(false);
    expect(get().addWorkoutExercises(draft.id, 0, ['0294', '0025']).status).toBe('blocked');
    expect(get().activeWorkout).toBe(draft);

    get().updateProfile({ excludedEquipment: [], avoidedPatterns: ['水平推'] });
    const search = findWorkoutExerciseCandidates({ kind: 'free-add', profile: get().profile }, '杠铃卧推', catalog);
    expect(search.blockedMatch?.exercise.id).toBe('0025');
    expect(search.candidates.some(({ exercise }) => exercise.id === '0025')).toBe(false);
    expect(get().addWorkoutExercises(draft.id, 0, ['0294', '0025']).status).toBe('blocked');
    expect(get().activeWorkout).toBe(draft);
  });
});
