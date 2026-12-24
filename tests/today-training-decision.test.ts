import { describe, expect, it } from 'vitest';
import { todayTrainingAdvice, todayTrainingFacts, todayTrainingInterval } from '@/services/today-training-decision-service';
import { workoutSetId } from '@/services/training-cycle-service';
import { createWorkoutTargetSnapshot } from '@/services/workout-goal-service';
import { resolveWorkoutLogHistory } from '@/services/workout-log-revision-service';
import type { ManualWorkoutLog, PlanWorkoutLog, WorkoutDraft, WorkoutLog } from '@/types/training';
import { makeAdjustmentPlan } from './fixtures/training-adjustment';

const plan = makeAdjustmentPlan([{ id: 'bench', exerciseId: '0025', order: 0, prescription: { sets: 4, repMin: 8, repMax: 10, restSeconds: 90 } }]);
const session = plan.sessions[0]!;
const { id: rowId, exerciseId, prescription } = session.exercises[0]!;
const today = new Date(2026, 11, 19, 16).toISOString();

function planLog(day: string, target: number, done: number, key = day): PlanWorkoutLog {
  const sourceDraftId = `today-${key}`;
  const exerciseInstanceId = `bench-${key}`;
  const completedAt = new Date(`${day}T10:00:00`).toISOString();
  return {
    id: key, source: 'plan', planId: plan.id, planNameSnapshot: plan.name, planSessionId: session.id, sessionNameSnapshot: session.name,
    sessionOrderSnapshot: session.order, cycleNumber: 2, completedCycle: false, sourceDraftId,
    localDate: day, startedAt: new Date(`${day}T09:00:00`).toISOString(), completedAt,
    targetSnapshot: createWorkoutTargetSnapshot(plan, session, [{ sourceRowId: rowId, exerciseId, prescription: { ...prescription, sets: target } }])!,
    exercises: [{
      planExerciseId: rowId, exerciseId, exerciseInstanceId, chineseNameSnapshot: '杠铃卧推', englishNameSnapshot: 'Bench Press',
      completed: done > 0, plannedSetCount: target, setModel: 'confirmed',
      sets: Array.from({ length: done }, (_, index) => ({
        id: workoutSetId({ draftId: sourceDraftId, exerciseInstanceId }, index), type: 'working', reps: 8, weightKg: 25, confirmedAt: completedAt,
      })),
    }],
  };
}

function factsFor(logs: WorkoutLog[], now = today) {
  return todayTrainingFacts({ plan, session, history: resolveWorkoutLogHistory(logs, []), now });
}

describe('本机今日训练判断', () => {
  it('只回查同一练的开练缩组，同样实做一组的漏项、旧记录和其他计划不算', () => {
    const shortened = planLog('2026-12-17', 2, 1);
    const earlier = planLog('2026-12-14', 1, 1);
    const legacy = planLog('2026-12-15', 2, 1);
    delete legacy.targetSnapshot;
    const skipped = planLog('2026-12-18', 1, 0);
    const omitted = planLog('2026-12-16', 4, 1);
    const wrongPlan = { ...shortened, id: 'other-plan', planId: 'other' };
    const wrongUnit = { ...shortened, id: 'other-unit', planSessionId: plan.sessions[1]!.id };
    const before = JSON.stringify([shortened, earlier, legacy, skipped, omitted]);
    const facts = factsFor([earlier, skipped, omitted, wrongPlan, legacy, wrongUnit, shortened]);
    expect(facts.shortened).toMatchObject({ observed: 4, entries: [
      { logId: shortened.id, originalSets: 4, targetSets: 2, completedSets: 1 },
      { logId: earlier.id, originalSets: 4, targetSets: 1, completedSets: 1 },
    ] });
    expect(factsFor([wrongPlan, shortened, omitted]).shortened).toBeUndefined();
    expect(factsFor([shortened, { ...shortened }, earlier]).shortened).toBeUndefined();
    expect(todayTrainingAdvice(facts, {}).kind).toBe('original');
    expect(JSON.stringify([shortened, earlier, legacy, skipped, omitted])).toBe(before);
  });

  it('用最近可核对的实际记录判断14天，今日补录和其他有效训练会更新间隔', () => {
    const old = planLog('2026-12-05', 4, 1);
    const future = planLog('2026-12-20', 4, 1);
    const skipped = planLog('2026-12-16', 4, 0);
    const facts = factsFor([old, future, skipped]);
    expect(facts.lastTraining).toMatchObject({ logId: old.id, daysSince: 14 });
    expect(todayTrainingInterval(facts)).toContain('14 天');
    expect(todayTrainingAdvice(facts, {}).kind).toBe('return');
    const thirteen = factsFor([old], new Date(2026, 11, 18, 16).toISOString());
    expect(thirteen.lastTraining?.daysSince).toBe(13);
    expect(todayTrainingInterval(thirteen)).toBeUndefined();
    const manual: ManualWorkoutLog = {
      source: 'manual', id: 'today-manual', entryId: 'entry', localDate: '2026-12-19', recordedAt: today,
      exercises: [{ ...old.exercises[0]!, setModel: 'manual' }],
    };
    expect(factsFor([old, manual]).lastTraining).toMatchObject({ logId: manual.id, daysSince: 0 });
    expect(factsFor([manual]).shortened).toBeUndefined();
  });

  it('赶时间按精确预算判断，感受可跳过，主动休息优先于其他提示', () => {
    const facts = { originalSeconds: 901 };
    expect(todayTrainingAdvice(facts, {}, 15)).toMatchObject({ kind: 'time', facts: [expect.stringContaining('16 分钟')] });
    expect(todayTrainingAdvice(facts, {}, 16).kind).toBe('original');
    expect(todayTrainingAdvice(facts, {}, 0).kind).toBe('original');
    expect(todayTrainingAdvice({ originalSeconds: null }, {}, 15).kind).toBe('original');
    expect(todayTrainingAdvice(facts, { energy: 'low' })).toMatchObject({ kind: 'feeling', facts: [expect.stringContaining('精力一般')] });
    expect(todayTrainingAdvice(facts, { sleep: 'short' }).kind).toBe('feeling');
    expect(todayTrainingAdvice(facts, { energy: 'usual', sleep: 'usual' }).kind).toBe('original');
    expect(todayTrainingAdvice(facts, { rest: true, energy: 'low' }, 15).kind).toBe('rest');
  });

  it('待保存优先于暂停，已有稿先返回当前训练而不重估', () => {
    const history = resolveWorkoutLogHistory([planLog('2026-12-17', 2, 1)], []);
    const draft: WorkoutDraft = { source: 'free', id: 'active', startedAt: today, updatedAt: today, exercises: [], nextExerciseSequence: 0 };
    const input = { plan, session, history, now: today, activeWorkout: draft };
    const active = todayTrainingFacts(input);
    const paused = todayTrainingFacts({ ...input, activeWorkout: { ...draft, pausedAt: today } });
    const pending = todayTrainingFacts({ ...input, activeWorkout: { ...draft, pausedAt: today }, pendingSave: true });
    expect([active.continuation, paused.continuation, pending.continuation]).toEqual(['workout', 'paused', 'pending-save']);
    for (const facts of [active, paused, pending]) {
      expect(facts.originalSeconds).toBeNull();
      expect(facts.shortened).toBeUndefined();
      expect(todayTrainingAdvice(facts, { rest: true, energy: 'low' }, 1).kind).toBe('continue');
    }
  });
});
