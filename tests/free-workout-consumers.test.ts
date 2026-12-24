import { checkAchievements, computeAchievementMetrics } from '@/services/achievement-service';
import { buildAITrainingContext } from '@/services/ai-workout-context-service';
import { countLogsByDate } from '@/services/calendar-service';
import { homeSessionPreview } from '@/services/home-session-service';
import { computeCycleStats, computeExerciseFrequency, computeTrainingVolume, countWorkoutFrequency } from '@/services/statistics-service';
import { latestWorkoutExerciseReferences } from '@/services/training-cycle-service';
import type { FreeWorkoutDraft, FreeWorkoutLog, PlanWorkoutLog, TrainingPlan, WorkoutExerciseResult } from '@/types/training';
import { describe, expect, it } from 'vitest';

const now = new Date(2026, 7, 12, 12);
const session = {
  id: 'planned-entry', name: '推力训练', order: 0,
  exercises: [{ id: 'planned-press', exerciseId: '0025', order: 0, prescription: { sets: 1, repMin: 6, repMax: 6 } }],
};
const plan: TrainingPlan = {
  id: 'plan', name: '循环计划', splitCount: 3, sessions: [session], currentSessionIndex: 0, cycleNumber: 3,
  createdAt: '2026-08-01T09:00:00.000Z', updatedAt: '2026-08-11T10:00:00.000Z',
};
const press: WorkoutExerciseResult = {
  exerciseId: '0025', chineseNameSnapshot: '杠铃卧推', englishNameSnapshot: 'Barbell Bench Press', completed: true,
};

function planLog(date: string, cycleNumber: number): PlanWorkoutLog {
  return {
    id: `plan-${cycleNumber}`, source: 'plan', planId: plan.id, planNameSnapshot: plan.name, planSessionId: session.id,
    sessionNameSnapshot: session.name, sessionOrderSnapshot: 0, cycleNumber, completedCycle: true, localDate: date,
    startedAt: `${date}T09:00:00.000Z`, completedAt: `${date}T10:00:00.000Z`,
    exercises: [{ ...press, planExerciseId: 'planned-press', sets: [{ id: 'old-working', type: 'working', reps: 6, weightKg: 10 }] }],
  };
}

const free: FreeWorkoutLog = {
  id: 'free-log', source: 'free', sourceDraftId: 'free-draft', localDate: '2026-08-12',
  startedAt: '2026-08-12T09:00:00.000Z', completedAt: '2026-08-12T10:00:00.000Z',
  exercises: [
    { ...press, setModel: 'confirmed', sets: [
      { id: 'free-warmup', type: 'warmup', reps: 10, weightKg: 5, confirmedAt: '2026-08-12T09:05:00.000Z' },
      { id: 'free-drop', type: 'drop', reps: 5, weightKg: 20, confirmedAt: '2026-08-12T09:10:00.000Z' },
    ] },
    { exerciseId: '0001', chineseNameSnapshot: '四分之三仰卧起坐', englishNameSnapshot: '3/4 Sit-Up', completed: true,
      setModel: 'confirmed', sets: [{ id: 'free-timed', type: 'timed', durationSeconds: 45, confirmedAt: '2026-08-12T09:15:00.000Z' }] },
  ],
};
const earlierPlanLog = planLog('2026-08-05', 1);
const lastPlanLog = planLog('2026-08-11', 2);
const mixed = [earlierPlanLog, free, lastPlanLog];

describe('自由训练的历史读取', () => {
  it('混合历史计入频率、有效组、容量、成就与日历，只有计划日志完成周期', () => {
    expect(countWorkoutFrequency(mixed, now)).toEqual({ week: 2, month: 3, quarter: 3, total: 3 });
    expect(computeTrainingVolume(mixed)).toEqual({ totalSets: 3, totalVolumeKg: 220 });
    expect(computeCycleStats(mixed)).toEqual({ completedCycles: 2, averageDaysPerCycle: 6 });
    expect(computeCycleStats([free])).toEqual({ completedCycles: 0, averageDaysPerCycle: null });
    expect(computeAchievementMetrics(mixed)).toEqual({
      totalWorkouts: 3, completedCycles: 2, longestStreak: 2, uniqueExercises: 2, totalVolumeKg: 220,
    });
    expect(checkAchievements({ workoutLogs: [free], workoutSkips: [], todayKey: free.localDate, nowIso: free.completedAt })
      .map(({ id }) => id)).toEqual(['first-workout']);
    expect(countLogsByDate(mixed).get(free.localDate)).toBe(1);
  });

  it('动作上次数据可来自自由训练，AI 摘要标记来源并沿用有效组口径', () => {
    expect(computeExerciseFrequency(mixed).map(({ exerciseId, workouts }) => [exerciseId, workouts])).toEqual([['0025', 3], ['0001', 1]]);
    const references = latestWorkoutExerciseReferences(mixed, ['0025', '0001']);
    expect(references.get('0025')).toEqual({ logId: free.id, localDate: free.localDate, exerciseIndex: 0, sets: free.exercises[0]!.sets });
    expect(references.get('0001')).toMatchObject({ logId: free.id, sets: [{ durationSeconds: 45 }] });
    const { payload } = buildAITrainingContext(mixed, mixed.map(({ id }) => id), 'analysis');
    expect(payload.workouts.slice(0, 2)).toMatchObject([
      { localDate: '2026-08-12', source: 'free', completedActions: 2, effectiveSets: 1, timedSeconds: 45 },
      { localDate: '2026-08-11', source: 'plan', completedActions: 1, effectiveSets: 1 },
    ]);
    expect(JSON.stringify(payload)).not.toContain('推力训练');
  });

  it('首页恢复自由草稿时无计划周期，计划下一练只引用所属单元的计划日志', () => {
    const draft: FreeWorkoutDraft = {
      id: free.sourceDraftId, source: 'free', startedAt: free.startedAt, updatedAt: free.completedAt,
      exercises: [{ exerciseId: '0025', chineseNameSnapshot: '杠铃卧推', englishNameSnapshot: 'Barbell Bench Press',
        exerciseInstanceId: 'actual-press', sets: [], plannedSetCount: 0, nextSetSequence: 0 }],
    };
    const resumed = homeSessionPreview({ kind: 'resume', draft, pendingSave: false, label: '继续训练', plan, session }, mixed);
    expect(resumed).toMatchObject({ name: '自由训练', cycle: undefined, steps: [], stepIndex: -1, previous: undefined });
    expect(resumed.rows[0]).toMatchObject({ id: 'actual-press', prescription: null });
    const upcoming = homeSessionPreview({ kind: 'start', plan, session, label: '开始训练' }, mixed);
    expect(upcoming).toMatchObject({ name: session.name, cycle: plan.cycleNumber, previous: lastPlanLog });
  });
});
