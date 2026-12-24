import { describe, expect, it, vi } from 'vitest';
import { buildAITrainingContext } from '@/services/ai-workout-context-service';
import { appendManualWorkoutExercise, applyManualWorkoutSetCommand, createManualWorkoutDraft, createManualWorkoutLog, reviewManualWorkoutDraft } from '@/services/manual-workout-service';
import { workoutPersonalRecords } from '@/services/personal-record-service';
import { computeCycleStats, readWorkoutExerciseSession, trainingLogsForDate, trainingWindowComparison } from '@/services/statistics-service';
import { newestWorkoutLogs, workoutLogWasBefore } from '@/services/training-cycle-service';
import { prepareWorkoutLogRevision, previewWorkoutLogRevision, resolveWorkoutLogHistory } from '@/services/workout-log-revision-service';
import { workoutSummary } from '@/services/workout-summary-service';
import { workoutTargetReference } from '@/services/workout-target-service';
import { selectEffectiveWorkoutLogs, useUserStore } from '@/stores/user-store';
import type { ManualWorkoutDraft, PlanSession, PlanWorkoutLog } from '@/types/training';

const storage = new Map<string, string>();
const storageKey = 'kinetic-atlas-user-v1';
let failNextWrite = false;

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      if (failNextWrite) {
        failNextWrite = false;
        throw new Error('模拟补录写盘失败');
      }
      storage.set(key, value);
    },
    removeItem: async (key: string) => { storage.delete(key); },
  },
}));

const eventTime = new Date('2024-06-04T08:10:00Z');
const localDate = '2024-05-07';
const reference: PlanSession = {
  id: 'unit', order: 0, name: '上肢',
  exercises: [{ id: 'press', exerciseId: '0025', order: 0, prescription: { sets: 2, repMin: 8, repMax: 10 } }],
};

function strengthDraft(entryId: string, date = localDate): ManualWorkoutDraft {
  const draft = createManualWorkoutDraft(date, reference, entryId);
  const [exercise] = draft.exercises;
  const scope = { draftId: entryId, exerciseInstanceId: exercise!.exerciseInstanceId, setId: exercise!.sets[0]!.id };
  const result = applyManualWorkoutSetCommand(draft, { ...scope, kind: 'confirm', confirmedAt: eventTime.toISOString(), patch: { weightKg: 62.5, reps: 8 } });
  if (result.status === 'blocked') throw new Error(result.message);
  return result.draft;
}

describe('日历独立补录', () => {
  it('借用计划模板但只保存实际确认组，训练发生时间和持续时间保持未知', () => {
    const draft = strengthDraft('editor-one');
    expect(draft.exercises[0]?.sets).toHaveLength(2);
    expect(reviewManualWorkoutDraft(draft)).toMatchObject({ confirmedSetCount: 1, effectiveSetCount: 1, canComplete: true });
    const result = createManualWorkoutLog(draft, eventTime);
    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(result.log).toEqual({
      id: 'manual-editor-one', entryId: 'editor-one', source: 'manual', localDate, recordedAt: eventTime.toISOString(),
      exercises: [{
        exerciseId: '0025', exerciseInstanceId: 'manual-exercise-0', chineseNameSnapshot: '杠铃卧推', englishNameSnapshot: 'barbell bench press',
        completed: true, source: { kind: 'temporary' }, setModel: 'manual', sets: [{ id: draft.exercises[0]!.sets[0]!.id, type: 'working', weightKg: 62.5, reps: 8 }],
      }],
    });
    expect(workoutSummary([result.log], result.log.id)).toMatchObject({ durationSeconds: null, plannedActions: null, effectiveSets: 1, volumeKg: 500 });
    expect(computeCycleStats([result.log]).completedCycles).toBe(0);
    expect(createManualWorkoutLog({ ...draft, localDate: '2024-06-20' }, eventTime)).toMatchObject({ status: 'blocked' });
    expect(createManualWorkoutLog(createManualWorkoutDraft(localDate, reference, 'empty'), eventTime)).toMatchObject({ status: 'blocked' });
    expect(reference.exercises[0]?.prescription).toEqual({ sets: 2, repMin: 8, repMax: 10 });
  });

  it('空白可新增动作，取消编辑不产生历史，命令不能命中另一份补录', () => {
    const empty = createManualWorkoutDraft(localDate, undefined, 'blank');
    const appended = appendManualWorkoutExercise(empty, '0001');
    expect(appended.status).toBe('changed');
    if (appended.status !== 'changed') return;
    const exercise = appended.draft.exercises[0]!;
    expect(empty.exercises).toEqual([]);
    expect(applyManualWorkoutSetCommand(appended.draft, {
      kind: 'confirm', draftId: 'different', exerciseInstanceId: exercise.exerciseInstanceId, setId: exercise.sets[0]!.id, confirmedAt: eventTime.toISOString(),
    })).toMatchObject({ status: 'blocked' });
    expect(createManualWorkoutLog(appended.draft, eventTime)).toMatchObject({ status: 'blocked' });
  });

  it('上月补录按训练日而非录入时刻排序，已知同日时刻优先，统计/PR/AI 一起读取', () => {
    const result = createManualWorkoutLog(strengthDraft('history'), eventTime);
    if (result.status !== 'ready') throw new Error(result.message);
    const live: PlanWorkoutLog = {
      id: 'live', source: 'plan', sourceDraftId: 'live-draft', localDate: '2024-05-10', startedAt: '2024-05-10T08:00:00Z', completedAt: '2024-05-10T09:00:00Z',
      planId: 'p', planNameSnapshot: '力量', planSessionId: 's', sessionNameSnapshot: '上肢', sessionOrderSnapshot: 0, cycleNumber: 1, completedCycle: false,
      exercises: [{ ...result.log.exercises[0]!, setModel: 'confirmed', sets: [{ id: 'live-set', type: 'working', reps: 8, weightKg: 65, confirmedAt: '2024-05-10T08:30:00Z' }] }],
    };
    const sameDay = { ...live, id: 'same-day', sourceDraftId: 'same', localDate, startedAt: `${localDate}T08:00:00Z`, completedAt: `${localDate}T09:00:00Z` };
    const logs = [result.log, sameDay, live];
    expect(newestWorkoutLogs(logs).map(({ id }) => id)).toEqual(['live', 'same-day', result.log.id]);
    expect(trainingLogsForDate(logs, localDate)).toEqual([sameDay, result.log]);
    expect(trainingWindowComparison(logs, 'month', '2024-05-31').current).toMatchObject({ logCount: 3, totalSets: 3, totalVolumeKg: 1540 });
    expect(readWorkoutExerciseSession(result.log, '0025')?.source).toEqual({ kind: 'manual' });
    expect(workoutPersonalRecords([live, result.log])[0]?.sessions[0]?.records.filter(({ kind }) => kind === 'record')).toMatchObject([
      { metric: 'weight', previous: 62.5, value: 65 }, { metric: 'set-volume', previous: 500, value: 520 },
    ]);
    const { payload } = buildAITrainingContext(logs, logs.map(({ id }) => id), 'analysis');
    expect(payload.workouts.at(-1)).toMatchObject({ localDate: '2024-05-07', source: 'manual' });
    expect(JSON.stringify(payload)).not.toContain('2024-06-04');
    expect(workoutLogWasBefore(result.log, new Date(2024, 4, 7, 20).toISOString())).toBe(false);
    expect(workoutLogWasBefore(result.log, new Date(2024, 4, 8, 12).toISOString())).toBe(true);
    expect(workoutTargetReference([result.log], {
      planId: 'p', planSessionId: reference.id, planExerciseId: 'press', exerciseId: '0025', prescription: reference.exercises[0]?.prescription,
      targetSnapshot: {
        sessionIds: [reference.id, 'b', 'c'], isDeload: false,
        rows: [{ planExerciseId: 'press', exerciseId: '0025', originalExerciseId: '0025', originalSets: 2, targetSets: 2, type: 'working' }],
      },
      rule: { enabled: true, repMin: 8, repMax: 10, incrementKg: 2.5 },
    })).toBeNull();
  });

  it('补录日期更正可跨日与撤销，录入时刻不变，新更正不允许订到未来', () => {
    const result = createManualWorkoutLog(strengthDraft('date-correction'), eventTime);
    if (result.status !== 'ready') throw new Error(result.message);
    const { log } = result;
    const view = resolveWorkoutLogHistory([log], []).byLog.get(log.id)!;
    const leapDay = '2028-02-29';
    const request = { kind: 'edit' as const, logId: log.id, expectedHeadId: null, changes: { localDate: leapDay } };
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2028, 1, 28, 23, 59) });
    try {
      const pending = strengthDraft('midnight', leapDay);
      expect(createManualWorkoutLog(pending, new Date())).toMatchObject({ status: 'blocked' });
      const blocked = { status: 'blocked', message: '训练日期不能晚于今天。' };
      expect(previewWorkoutLogRevision(view, request)).toEqual(blocked);
      expect(prepareWorkoutLogRevision(view, request, 'future', new Date().toISOString())).toEqual(blocked);
      vi.setSystemTime(new Date(2028, 1, 29));
      expect(createManualWorkoutLog(pending, new Date())).toMatchObject({ status: 'ready', log: { localDate: leapDay } });
      expect(previewWorkoutLogRevision(view, request)).toMatchObject({ status: 'ready', after: { ...log, localDate: leapDay } });
    } finally { vi.useRealTimers(); }
    const correction = prepareWorkoutLogRevision(view, { kind: 'edit', logId: log.id, expectedHeadId: null, changes: { localDate: '2024-05-08' } }, 'date-fix', eventTime.toISOString());
    expect(correction).toMatchObject({ status: 'ready', revision: { changes: { localDate: '2024-05-08' } } });
    if (correction.status !== 'ready') return;
    expect(correction.revision.changes.effectiveCompletedAt).toBeUndefined();
    const changed = resolveWorkoutLogHistory([log], [correction.revision]).byLog.get(log.id)!;
    expect(changed.effective).toEqual({ ...log, localDate: '2024-05-08' });
    const inverse = prepareWorkoutLogRevision(changed, { kind: 'undo', logId: log.id, expectedHeadId: 'date-fix' }, 'date-undo', eventTime.toISOString());
    if (inverse.status !== 'ready') throw new Error(inverse.message);
    expect(resolveWorkoutLogHistory([log], [inverse.revision, correction.revision]).logs).toEqual([log]);
  });

  it('保存失败可重试，重复点按同一事件一次写入，以及同日新增后的衔接确认不覆盖实时草稿', async () => {
    storage.clear();
    await useUserStore.persist.rehydrate();
    useUserStore.setState({ workoutLogs: [], workoutLogRevisions: [], activeWorkout: null, activePlanId: null, plans: [], pendingWorkoutSave: null, pendingManualWorkoutSaveId: null, pendingWorkoutLogRevisionId: null });
    const actions = useUserStore.getState();
    const plan = actions.createPlan({ name: '实时训练计划', splitCount: 3, sessions: ['上肢', '下肢', '全身'].map((name) => ({ name, exercises: reference.exercises })) });
    expect(actions.startWorkout(plan.id).status).toBe('started');
    const active = useUserStore.getState();
    expect(await active.retryDataWrite()).toBe(true);

    const draft = strengthDraft('same-entry');
    failNextWrite = true;
    expect(await actions.saveManualWorkout(draft)).toMatchObject({ status: 'blocked' });
    expect(useUserStore.getState().workoutLogs).toEqual([]);
    expect(useUserStore.getState().pendingManualWorkoutSaveId).toBeNull();
    expect(useUserStore.getState().activeWorkout).toBe(active.activeWorkout);
    const saved = { status: 'saved', logId: 'manual-same-entry' };
    expect(await Promise.all([actions.saveManualWorkout(draft), actions.saveManualWorkout(draft)])).toEqual([saved, saved]);
    expect(await actions.saveManualWorkout(draft)).toEqual({ ...saved, status: 'already-saved' });

    const second = strengthDraft('second-entry');
    const third = strengthDraft('third-entry');
    expect(await actions.saveManualWorkout(second)).toMatchObject({ status: 'conflict', existingLogs: [{ id: 'manual-same-entry' }] });
    expect(await actions.saveManualWorkout(third, ['manual-same-entry'])).toMatchObject({ status: 'saved' });
    expect(await actions.saveManualWorkout(second, ['manual-same-entry'])).toMatchObject({ status: 'conflict', existingLogs: [{ id: 'manual-same-entry' }, { id: 'manual-third-entry' }] });
    expect(await actions.saveManualWorkout(second, ['manual-third-entry', 'manual-same-entry'])).toMatchObject({ status: 'saved' });
    const savedState = useUserStore.getState();
    expect(selectEffectiveWorkoutLogs(savedState)).toHaveLength(3);
    expect(savedState.activeWorkout).toBe(active.activeWorkout);
    expect(savedState.plans).toBe(active.plans);
    expect(savedState.workoutSummaryReceipt).toBe(active.workoutSummaryReceipt);
    expect(savedState.achievementToastQueue).toBe(active.achievementToastQueue);
    expect(JSON.parse(storage.get(storageKey)!).state.workoutLogs).toHaveLength(3);
  });
});
