import { describe, expect, it } from 'vitest';
import { exerciseById } from '@/data';
import { buildAITrainingContext } from '@/services/ai-workout-context-service';
import { exportBackup, parseBackup } from '@/services/backup-service';
import { createWorkoutDraftExercises, createWorkoutLog } from '@/services/training-cycle-service';
import { replaceWorkoutDraftExercise } from '@/services/workout-adjustment-service';
import { createWorkoutTargetSnapshot, projectWorkoutGoals } from '@/services/workout-goal-service';
import { resolveWorkoutLogHistory } from '@/services/workout-log-revision-service';
import { migratePersistedState, USER_STATE_VERSION } from '@/stores/user-persistence';
import type { PlanWorkoutDraft } from '@/types/training';
import { makeAdjustmentPlan } from './fixtures/training-adjustment';

const plan = makeAdjustmentPlan();
const session = plan.sessions[0]!;
const now = plan.createdAt;

function splitDraft() {
  const id = 'draft-v25';
  const exercises = createWorkoutDraftExercises(id, session, () => ({ chineseName: '测试', englishName: 'Fixture' }), new Map());
  const draft: PlanWorkoutDraft = {
    id, source: 'plan', planId: plan.id, planSessionId: session.id, cycleNumber: plan.cycleNumber, exercises,
    planSnapshot: { planName: plan.name, sessionName: session.name, sessionOrder: session.order },
    targetSnapshot: createWorkoutTargetSnapshot(plan, session)!, startedAt: now, updatedAt: now,
  };
  const original = exercises[0]!;
  original.sets[3]!.confirmedAt = now;
  const result = replaceWorkoutDraftExercise(draft, original, exerciseById.get('0032')!, {
    transferRemaining: true, targets: original.prescriptionTargets!, restTargetSeconds: 60, previous: undefined,
  }, now);
  if (result.status !== 'changed' || result.draft.source !== 'plan') throw new Error('拆段样例生成失败');
  return result.draft;
}

describe('v25 只读取开练时的目标证据', () => {
  it('v24 仍可恢复拆段草稿和日志，不能从仍在的原计划倒填目标', () => {
    const draft = splitDraft();
    delete draft.targetSnapshot;
    const log = createWorkoutLog(draft, plan, session, now, '2026-08-01', false);
    const migrated = migratePersistedState({ activeWorkout: draft, plans: [plan], workoutLogs: [log] }, 24);
    expect(migrated.activeWorkout).toEqual(draft);
    expect(migrated.activeWorkout?.exercises[0]?.plannedSequenceLimit).toBe(4);
    expect(migrated.workoutLogs[0]).not.toHaveProperty('targetSnapshot');
    expect(log.exercises[0]).not.toHaveProperty('plannedSequenceLimit');
    expect(projectWorkoutGoals(migrated.workoutLogs[0]!)).toBeUndefined();
    expect(migratePersistedState(migrated, USER_STATE_VERSION)).toEqual(migrated);
  });

  it('草稿和日志都拒绝越界或错位的单元、原行、目标组数与组型', () => {
    const draft = splitDraft();
    const log = createWorkoutLog(draft, plan, session, now, '2026-08-01', false);
    const snapshot = draft.targetSnapshot!;
    const { sessionIds, rows } = snapshot;
    const changeFirst = (patch: object) => ({ ...snapshot, rows: [{ ...rows[0], ...patch }, ...rows.slice(1)] });
    for (const targetSnapshot of [
      null, { ...snapshot, isDeload: 1 }, { ...snapshot, sessionIds: sessionIds.slice(0, 2) },
      { ...snapshot, sessionIds: [...sessionIds, '4', '5', '6', '7', '8'] },
      { ...snapshot, sessionIds: [...sessionIds, sessionIds[0]] }, { ...snapshot, sessionIds: [...sessionIds].reverse() },
      { ...snapshot, rows: [...rows, rows[0]] }, { ...snapshot, rows: rows.slice(1) },
      changeFirst({ originalSets: 0 }), changeFirst({ targetSets: -1 }), changeFirst({ targetSets: 2.5 }),
      changeFirst({ targetSets: 5 }), changeFirst({ targetSets: 3 }), changeFirst({ type: 'warmup' }),
      changeFirst({ originalExerciseId: rows[1]!.exerciseId }), changeFirst({ exerciseId: rows[1]!.exerciseId }),
    ]) {
      expect(() => migratePersistedState({ activeWorkout: { ...draft, targetSnapshot }, workoutLogs: [] }, USER_STATE_VERSION)).toThrow('开练目标');
      expect(() => migratePersistedState({ activeWorkout: null, workoutLogs: [{ ...log, targetSnapshot }] }, USER_STATE_VERSION)).toThrow('开练目标');
    }
  });

  it('按原行核对拆段组数、序号上限和组身份，允许不连续的原目标位及未做段', () => {
    const draft = splitDraft();
    const log = createWorkoutLog(draft, plan, session, now, '2026-08-01', false);
    const valid = migratePersistedState({ activeWorkout: draft, workoutLogs: [log] }, USER_STATE_VERSION);
    expect(projectWorkoutGoals(valid.workoutLogs[0]!)).toMatchObject({ completedSets: 1 });
    const [first, second, other] = draft.exercises;
    for (const patch of [
      { planExerciseId: other!.planExerciseId }, { source: { kind: 'replacement', originalExerciseId: 'different' } },
      { plannedSetCount: second!.plannedSetCount + 1 },
    ]) {
      const exercises = draft.exercises.map((row) => row === second ? { ...row, ...patch } : row);
      expect(() => migratePersistedState({ activeWorkout: { ...draft, exercises }, workoutLogs: [] }, USER_STATE_VERSION)).toThrow('开练目标');
    }
    for (const patch of [
      { plannedSequenceLimit: 5 }, { plannedSequenceLimit: 1 }, { plannedSequenceLimit: undefined },
      { sets: [{ ...first!.sets[0], id: second!.sets[0]!.id }] }, { plannedSetCount: 0 },
    ]) {
      const exercises = [{ ...log.exercises[0], ...patch }, ...log.exercises.slice(1)];
      expect(() => migratePersistedState({ activeWorkout: null, workoutLogs: [{ ...log, exercises }] }, USER_STATE_VERSION)).toThrow('开练目标');
    }
  });

  it('原处方证据往返保留且不从计划补造旧缺项，非法数值和类型组合拒读', () => {
    const draft = splitDraft();
    const snapshot = draft.targetSnapshot!;
    const first = snapshot.rows[0]!;
    const evidence = first.prescriptionEvidence!;
    expect(evidence).toEqual({ original: { repMin: 8, repMax: 10, durationSeconds: null, restSeconds: 60 },
      target: { repMin: 8, repMax: 10, durationSeconds: null, restSeconds: 60 } });
    const log = createWorkoutLog(draft, plan, session, now, '2026-08-01', false);
    const persisted = migratePersistedState({ plans: [], activeWorkout: draft, workoutLogs: [log] }, USER_STATE_VERSION);
    const roundTrip = parseBackup(exportBackup(persisted, now)).data;
    expect(roundTrip.activeWorkout).toMatchObject({ targetSnapshot: snapshot });
    expect(roundTrip.workoutLogs[0]).toMatchObject({ targetSnapshot: snapshot });
    const recorded = log.exercises[0]!;
    const setId = recorded.sets![0]!.id;
    const history = resolveWorkoutLogHistory(roundTrip.workoutLogs, [{ id: 'correct-reps', logId: log.id, parentId: null,
      createdAt: '2026-08-01T12:00:00.000Z', changes: { sets: [{ exerciseKey: `instance:${recorded.exerciseInstanceId}`, setId, reps: 9 }] } }]);
    expect(history.byLog.get(log.id)).toMatchObject({ headId: 'correct-reps', diagnostics: [] });
    expect(history.logs[0]).toMatchObject({ targetSnapshot: snapshot });
    const { payload } = buildAITrainingContext(history.logs, [log.id], 'analysis');
    expect(payload.workouts).toHaveLength(1);
    expect(JSON.stringify(payload)).not.toMatch(/prescriptionEvidence|repMin|repMax/);
    const oldSnapshot = { ...snapshot, rows: snapshot.rows.map(({ prescriptionEvidence: _evidence, ...row }) => row) };
    const old = migratePersistedState({ plans: [plan], activeWorkout: { ...draft, targetSnapshot: oldSnapshot },
      workoutLogs: [{ ...log, targetSnapshot: oldSnapshot }] }, 30);
    expect(old.activeWorkout).toMatchObject({ targetSnapshot: oldSnapshot });
    expect(old.workoutLogs[0]).toMatchObject({ targetSnapshot: oldSnapshot });
    for (const value of [
      { ...evidence, original: { ...evidence.original, restSeconds: -1 } },
      { ...evidence, target: { ...evidence.target, repMin: 11 } },
      { ...evidence, target: { ...evidence.target, durationSeconds: 40 } },
      { ...evidence, target: null },
      { ...evidence, original: { repMin: 8, repMax: 10, restSeconds: 60 } },
      { ...evidence, original: { ...evidence.original, note: '不允许存处方备注' } },
    ]) {
      const bad = { ...snapshot, rows: [{ ...first, prescriptionEvidence: value }, ...snapshot.rows.slice(1)] };
      expect(() => migratePersistedState({ activeWorkout: null, workoutLogs: [{ ...log, targetSnapshot: bad }] }, USER_STATE_VERSION)).toThrow('开练目标');
    }
  });

  it('超级组开练证据随记录往返，v29 与旧 v30 缺省不倒填，组证据和标记均严格校验', () => {
    const draft = splitDraft();
    const group = { exerciseIds: session.exercises.slice(0, 2).map(({ id }) => id), restSeconds: 173 };
    const grouped = { ...session, supersets: [group] };
    const targetSnapshot = createWorkoutTargetSnapshot(plan, grouped)!;
    const log = createWorkoutLog({ ...draft, targetSnapshot }, plan, grouped, now, '2026-08-01', false);
    const state = migratePersistedState({ plans: [], activeWorkout: draft, workoutLogs: [log] }, USER_STATE_VERSION);
    const backup = parseBackup(exportBackup(state, now)).data;
    expect(backup.activeWorkout).toMatchObject({ targetSnapshot: { supersets: [] } });
    expect(backup.workoutLogs[0]).toMatchObject({ targetSnapshot: { supersets: [group], supersetsChanged: true } });
    const { payload } = buildAITrainingContext(backup.workoutLogs, [log.id], 'analysis');
    expect(payload.workouts).toHaveLength(1);
    expect(JSON.stringify(payload)).not.toMatch(/supersets|supersetsChanged|173/);
    const withoutSupersets = { ...targetSnapshot };
    delete withoutSupersets.supersets;
    for (const version of [29, USER_STATE_VERSION]) {
      const restored = migratePersistedState({ plans: [plan], activeWorkout: null, workoutLogs: [{ ...log, targetSnapshot: withoutSupersets }] }, version);
      expect(restored.workoutLogs[0]).toMatchObject({ targetSnapshot: withoutSupersets });
      expect(restored.workoutLogs[0]).not.toHaveProperty('targetSnapshot.supersets');
    }
    const badSnapshots = [
      { ...targetSnapshot, supersets: null },
      { ...targetSnapshot, supersets: [{ ...group, exerciseIds: ['missing-row', group.exerciseIds[1]] }] },
      { ...targetSnapshot, supersets: [{ ...group, exerciseIds: [group.exerciseIds[0], group.exerciseIds[0]] }] },
      { ...targetSnapshot, supersets: [{ ...group, restSeconds: -1 }] },
      { ...targetSnapshot, supersets: [{ ...group, note: '不允许存轮休备注' }] },
      { ...targetSnapshot, supersetsChanged: false },
      { ...withoutSupersets, supersetsChanged: true },
    ];
    for (const bad of badSnapshots) {
      expect(() => migratePersistedState({ activeWorkout: null, workoutLogs: [{ ...log, targetSnapshot: bad }] }, USER_STATE_VERSION)).toThrow('开练目标');
    }
    expect(() => migratePersistedState({ activeWorkout: { ...draft, targetSnapshot: { ...targetSnapshot, supersetsChanged: true } },
      workoutLogs: [] }, USER_STATE_VERSION)).toThrow('开练目标');
  });

  it('自由训练和补录不接收计划分母', () => {
    const targetSnapshot = splitDraft().targetSnapshot;
    const free = { id: 'free', source: 'free', startedAt: now, updatedAt: now, exercises: [] };
    const manual = { id: 'manual', source: 'manual', entryId: 'entry', recordedAt: now, localDate: '2026-08-01', exercises: [{
      exerciseId: '0025', exerciseInstanceId: 'manual-row', source: { kind: 'temporary' }, completed: true,
      chineseNameSnapshot: '卧推', englishNameSnapshot: 'Press', setModel: 'manual', sets: [{ id: 'manual-set', type: 'working', reps: 8 }],
    }] };
    const state = { activeWorkout: free, workoutLogs: [manual] };
    expect(migratePersistedState(state, USER_STATE_VERSION)).toMatchObject(state);
    expect(() => migratePersistedState({ ...state, activeWorkout: { ...free, targetSnapshot } }, USER_STATE_VERSION)).toThrow('开练目标');
    expect(() => migratePersistedState({ ...state, workoutLogs: [{ ...manual, targetSnapshot }] }, USER_STATE_VERSION)).toThrow('补录');
  });
});
