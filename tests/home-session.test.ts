import { describe, expect, it } from 'vitest';
import { exerciseById } from '@/data';
import { homeSessionPreview } from '@/services/home-session-service';
import { homeTrainingWeek } from '@/services/home-week-service';
import { workoutSetId } from '@/services/training-cycle-service';
import { resolveWorkoutEntry } from '@/services/workout-entry-service';
import { createWorkoutTargetSnapshot } from '@/services/workout-goal-service';
import { resolveWorkoutLogHistory } from '@/services/workout-log-revision-service';
import type { PlanWorkoutLog, TrainingPlan, WorkoutDraft } from '@/types/training';
import { makePartialWorkoutLog } from './fixtures/correctness-baseline';

const now = '2026-12-18T08:30:00.000Z';
const session = {
  id: 'draft-session', name: '胸背训练', order: 1,
  exercises: [
    { id: 'timed', exerciseId: '0662', order: 1, prescription: { sets: 2, durationSeconds: 30 } },
    { id: 'reps', exerciseId: '0025', order: 0, prescription: { sets: 3, repMin: 8, repMax: 12 } },
  ],
};
const plan: TrainingPlan = {
  id: 'draft-plan', name: '原计划', createdAt: now, updatedAt: now, splitCount: 7, cycleNumber: 5, currentSessionIndex: 1,
  sessions: Array.from({ length: 7 }, (_, order) => order === 1 ? session : {
    ...session, id: `session-${order}`, name: `训练 ${order + 1}`, order,
  }),
};
const draft: WorkoutDraft = {
  source: 'plan',
  id: 'current-draft', planId: plan.id, planSessionId: session.id, cycleNumber: 3, startedAt: now, updatedAt: now,
  exercises: [
    { planExerciseId: 'reps', exerciseInstanceId: 'draft-reps', exerciseId: '0025', chineseNameSnapshot: '草稿动作名称', englishNameSnapshot: 'Draft Exercise',
      plannedSetCount: 1, nextSetSequence: 1, sets: [{ id: 'set-a', type: 'working', reps: 8, confirmedAt: now }] },
  ],
};
const base = { plans: [plan], activePlanId: plan.id, activeWorkout: null, pendingWorkoutSave: null };
const recentLog = {
  ...makePartialWorkoutLog(), id: 'previous-log', planId: plan.id, planSessionId: session.id,
  localDate: '2026-12-17', completedAt: '2026-12-17T16:30:00.000+08:00',
};
const legacyLog = { ...recentLog, id: 'legacy-log' };
Reflect.deleteProperty(legacyLog, 'sourceDraftId');

const press = { id: 'press', exerciseId: '0025', order: 0, prescription: { sets: 10, repMin: 8, repMax: 12 } };
const push = { ...session, name: '推力', exercises: [press] };
const pushPlan = { ...plan, sessions: plan.sessions.map((row) => row.id === push.id ? push : row) };
const pushEntry = { kind: 'start', label: '开始训练', plan: pushPlan, session: push } as const;

function pushLog(day: string, replaced = false): PlanWorkoutLog {
  const draftId = `draft-${day}`;
  const exerciseInstanceId = `press-${day}`;
  const exerciseId = replaced ? '0289' : press.exerciseId;
  const sets = replaced ? 6 : 10;
  const selected = [{ sourceRowId: press.id, exerciseId, prescription: { ...press.prescription, sets } }];
  const completedAt = `${day}T09:00:00Z`;
  return {
    ...recentLog, id: `push-${day}`, sourceDraftId: draftId, sessionOrderSnapshot: push.order, sessionNameSnapshot: push.name,
    targetSnapshot: createWorkoutTargetSnapshot(pushPlan, push, selected)!,
    localDate: day, startedAt: `${day}T08:30:00Z`, completedAt,
    exercises: [{
      exerciseId, exerciseInstanceId, planExerciseId: press.id, completed: true, setModel: 'confirmed', plannedSetCount: sets,
      chineseNameSnapshot: replaced ? '哑铃卧推' : '杠铃卧推', englishNameSnapshot: 'Press',
      ...(replaced ? { source: { kind: 'replacement', originalExerciseId: press.exerciseId } as const } : {}),
      sets: Array.from({ length: sets }, (_, index) => ({
        id: workoutSetId({ draftId, exerciseInstanceId }, index), type: 'working', reps: 8, weightKg: replaced ? 20 : 60, confirmedAt: completedAt,
      })),
    }],
  };
}

describe('首页训练概览', () => {
  it('本周轨迹跨年按周一至周日呈现，聚合同日的多场有效记录并排除未来日期', () => {
    const logs = ['2025-12-28', '2025-12-30', '2026-01-01', '2026-01-01', '2026-01-02']
      .map((localDate) => ({ localDate }));
    expect(homeTrainingWeek(logs, '2026-01-01')).toEqual({
      sessions: 3,
      trainingDays: 2,
      days: [
        { date: '2025-12-29', sessions: 0, status: 'past' },
        { date: '2025-12-30', sessions: 1, status: 'past' },
        { date: '2025-12-31', sessions: 0, status: 'past' },
        { date: '2026-01-01', sessions: 2, status: 'today' },
        { date: '2026-01-02', sessions: 0, status: 'future' },
        { date: '2026-01-03', sessions: 0, status: 'future' },
        { date: '2026-01-04', sessions: 0, status: 'future' },
      ],
    });
  });

  it('同单元最后一场和更早的原行动作实做各有来源，不混进其他单元或未来记录', () => {
    const first = pushLog('2026-12-05');
    const last = pushLog('2026-12-12', true);
    const legs = { ...pushLog('2026-12-15'), planSessionId: 'legs' };
    const view = homeSessionPreview(pushEntry, [legs, first, pushLog('2026-12-19'), last], null, undefined, { nowIso: now });
    expect(view.previous).toBe(last);
    expect(view.previousReview).toMatchObject({
      headlineBase: '上次推力 · 实做 6/6 组，原定 10 组', replacements: 1,
      headline: '上次推力 · 实做 6/6 组，原定 10 组，替换 1 项', arrangement: '本次按原动作和组数', canOpenLog: true,
      details: expect.arrayContaining([`${exerciseById.get('0025')!.chineseName} 替换为 哑铃卧推`]),
      comparisons: [{ name: '杠铃卧推', value: '60 kg × 8 次', logId: first.id, exerciseNumber: 1, setNumber: 1, setId: first.exercises[0]!.sets![0]!.id }],
    });
    const same = homeSessionPreview(pushEntry, [first], null, undefined, { nowIso: now });
    expect(same.previousReview?.comparisons[0]?.logId).toBe(same.previous?.id);
    expect(same.previousReview?.headlineBase).toBe(same.previousReview?.headline);
    expect(same.previousReview?.replacements).toBeUndefined();
    expect(same.previousReview?.arrangement).toBeUndefined();
  });

  it('计划修改、缺少原行、旧记录或重复场次均不宣称恢复原安排', () => {
    const log = pushLog('2026-12-12', true);
    const edited = { ...push, exercises: [{ ...press, prescription: { ...press.prescription, sets: 8 } }] };
    const view = homeSessionPreview({ ...pushEntry, session: edited }, [log], null, undefined, { nowIso: now });
    expect(view.previousReview?.arrangement).toBe('计划已调整');
    const missing = { ...log, exercises: [] };
    expect(homeSessionPreview(pushEntry, [missing], null, undefined, { nowIso: now }).previousReview?.arrangement).toBeUndefined();
    const older = { ...log };
    delete older.targetSnapshot;
    const previous = homeSessionPreview(pushEntry, [older], null, undefined, { nowIso: now }).previousReview;
    expect(previous?.arrangement).toBeUndefined();
    expect(previous?.headline).not.toContain('原定');
    const history = resolveWorkoutLogHistory([log, { ...log }], []);
    const duplicate = homeSessionPreview(pushEntry, history.logs, null, undefined, { nowIso: now, byLog: history.byLog }).previousReview;
    expect(duplicate?.canOpenLog).toBe(false);
    expect(duplicate?.arrangement).toBeUndefined();
    const repeated = homeSessionPreview(pushEntry, [log, { ...log }], null, undefined, { nowIso: now });
    expect(repeated.previousReview?.canOpenLog).toBe(false);
  });

  it('原动作与组数相同但休息不同，说明差别；旧场有分母却不声称处方一致', () => {
    const log = pushLog('2026-12-12', true);
    const edited = { ...push, exercises: [{ ...press, prescription: { ...press.prescription, repMax: 10, restSeconds: 0 } }] };
    const view = homeSessionPreview({ ...pushEntry, session: edited }, [log], null, undefined, { nowIso: now });
    expect(view.previousReview).toMatchObject({ arrangement: '计划已调整', details: expect.arrayContaining([
      expect.stringContaining('次数 8–12 次 → 8–10 次，组间休息 90 秒 → 0 秒'),
    ]) });
    const snapshot = log.targetSnapshot!;
    const legacy = { ...log, targetSnapshot: { ...snapshot, rows: snapshot.rows.map(({ prescriptionEvidence: _evidence, ...row }) => row) } };
    const previous = homeSessionPreview(pushEntry, [legacy], null, undefined, { nowIso: now }).previousReview;
    expect(previous).toMatchObject({ headlineBase: '上次推力 · 实做 6/6 组，原定 10 组', arrangement: '上次处方资料不足',
      details: expect.arrayContaining([expect.stringContaining('无法核对次数、时长和组间休息')]) });
  });

  it('未记重量、分侧与不同原行不冒充普通原组，按真实行和组号定位', () => {
    const first = pushLog('2026-12-05');
    const row = first.exercises[0]!;
    row.sets!.unshift({ id: 'warmup', type: 'warmup', reps: 10, confirmedAt: first.completedAt });
    first.exercises.unshift({ ...row, planExerciseId: 'other', exerciseInstanceId: 'other', sets: [] });
    const missing = pushLog('2026-12-09');
    delete missing.exercises[0]!.sets![0]!.weightKg;
    const split = pushLog('2026-12-10');
    const side = split.exercises[0]!.sets![0]!;
    delete side.reps;
    delete side.weightKg;
    side.split = { left: { confirmed: true, weightKg: 10, reps: 8 }, right: {}, endedWith: 'left' };
    const moved = pushLog('2026-12-12');
    moved.exercises[0]!.planExerciseId = 'other';
    const preview = homeSessionPreview(pushEntry, [first, missing, split, moved], null, undefined, { nowIso: now });
    expect(preview.previousReview?.comparisons).toMatchObject([{ logId: first.id, exerciseNumber: 2, setNumber: 2 }]);
  });

  it('展示下一练的真实轮次、顺序与次数或时长，保留无草稿来源字段的旧记录', () => {
    const entry = resolveWorkoutEntry(base, true);
    if (entry.kind !== 'start') throw new Error('应有可开始的训练单元');

    const preview = homeSessionPreview(entry, [
      legacyLog,
      { ...recentLog, id: 'older-log', completedAt: '2026-12-17T09:00:00.000+01:00' },
      { ...recentLog, id: 'other-session', completedAt: now, planSessionId: 'session-0' },
    ]);
    expect(preview).toMatchObject({
      name: session.name, cycle: 5, stepIndex: 1, completed: 0, totalSets: 5, estimatedSeconds: 714, previous: { id: 'legacy-log' },
      rows: [
        { id: 'reps', name: exerciseById.get('0025')?.chineseName, prescription: { label: '3 组 × 8–12 次' } },
        { id: 'timed', name: exerciseById.get('0662')?.chineseName, prescription: { label: '2 组 × 30 秒' } },
      ],
    });
    expect(preview.steps).toHaveLength(7);
    expect(preview.targets).toContain('胸');
  });

  it('已换当前计划时仍展示草稿所属单元及完成量，同源打卡不算作上次记录', () => {
    const otherPlan: TrainingPlan = { ...plan, id: 'other-plan', name: '当前显示计划', currentSessionIndex: 4 };
    const entry = resolveWorkoutEntry({
      ...base, plans: [otherPlan, plan], activePlanId: otherPlan.id, pendingWorkoutSave: { draft },
    }, true);
    if (entry.kind !== 'resume') throw new Error('应继续现有草稿');

    const preview = homeSessionPreview(entry, [
      { ...recentLog, id: 'duplicate', sourceDraftId: draft.id, completedAt: now },
      { ...recentLog, id: 'later', localDate: '2026-12-18', completedAt: '2026-12-18T08:30:01.000Z' },
      legacyLog,
    ]);
    expect(preview).toMatchObject({
      name: session.name, cycle: 3, stepIndex: 1, completed: 1, totalSets: 3, estimatedSeconds: null, previous: { id: 'legacy-log' },
      rows: [{ id: 'draft-reps', name: '草稿动作名称', completed: true, prescription: { label: '3 组 × 8–12 次' } }],
    });
  });

  it('部分动作仅有组数或失去原处方时不展示处方总组数', () => {
    const incomplete = {
      ...session,
      exercises: [...session.exercises, { id: 'legacy-action', exerciseId: '0289', order: 2, prescription: { sets: 2 } }],
    };
    const next = homeSessionPreview({ kind: 'start', plan, session: incomplete, label: '开始训练' }, []);
    expect(next.totalSets).toBeNull();
    expect(next.estimatedSeconds).toBeNull();
    expect(next.rows[2]?.prescription?.label).toBe('2 组');

    const resume = homeSessionPreview({
      kind: 'resume', plan: undefined, session: undefined, draft, pendingSave: false, label: '继续训练',
    }, []);
    expect(resume.totalSets).toBeNull();
    expect(resume.rows[0]?.prescription).toBeNull();
  });

  it('开练前按计划提示减量，续练按原快照保留，不从修改后的计划补写', () => {
    const deload = { ...session, isDeload: true };
    expect(homeSessionPreview({ kind: 'start', plan, session: deload, label: '开始训练' }, []).isDeload).toBe(true);
    const resume = { kind: 'resume', plan, session: deload, draft, label: '继续训练', pendingSave: false } as const;
    expect(homeSessionPreview(resume, []).isDeload).toBeUndefined();
    const targetSnapshot = { isDeload: false, rows: [], sessionIds: plan.sessions.map(({ id }) => id) };
    expect(homeSessionPreview({ ...resume, draft: { ...draft, targetSnapshot } }, []).isDeload).toBe(false);
  });

  it('计时按处方而非次数估计，使用真实休息目标，超级组不套用逐动作休息', () => {
    const mixed = {
      ...session,
      exercises: session.exercises.map((row) => ({ ...row, prescription: { ...row.prescription, restSeconds: row.id === 'timed' ? 45 : 0 } })),
    };
    const entry = { kind: 'start', plan, session: mixed, label: '开始训练' } as const;
    expect(homeSessionPreview(entry, []).estimatedSeconds).toBe(489);

    const grouped = { ...mixed, supersets: [{ exerciseIds: ['timed', 'reps'], restSeconds: 30 }] };
    expect(homeSessionPreview({ ...entry, session: grouped }, [])).toMatchObject({ totalSets: 5, estimatedSeconds: 504 });
  });

  it('预览第七练只读取目标单元并保留真实指针，退出或计划变化后回到下一练', () => {
    const seventh = { ...session, id: 'last-session', order: 6, name: '计时活动', exercises: session.exercises.slice(0, 1) };
    const currentPlan = { ...plan, sessions: [...plan.sessions.slice(0, 6), seventh] };
    const entry = { kind: 'start', plan: currentPlan, session, label: '开始训练' } as const;
    const selection = { planId: plan.id, nextSessionId: session.id, sessionId: seventh.id };
    const preview = homeSessionPreview(entry, [recentLog], selection);

    expect(preview).toMatchObject({
      name: '计时活动', stepIndex: 1, cycle: 5, totalSets: 2, estimatedSeconds: 360, previewSessionId: seventh.id, nextSessionName: session.name,
    });
    expect(preview.rows.map((row) => row.prescription?.label)).toEqual(['2 组 × 30 秒']);
    expect(preview.previous).toBeUndefined();
    const last = { ...recentLog, id: 'last-preview', planSessionId: seventh.id };
    const other = homeSessionPreview(entry, [recentLog, last], selection, undefined, { nowIso: now });
    expect(other.previous).toBe(last);
    expect(other.stepIndex).toBe(1);
    expect(entry.plan).toMatchObject({ cycleNumber: 5, currentSessionIndex: 1 });
    expect(homeSessionPreview(entry, [recentLog], null)).toMatchObject({ name: session.name, previous: recentLog });
    expect(homeSessionPreview(entry, [], { ...selection, planId: 'another-plan' }).previewSessionId).toBeUndefined();
    expect(homeSessionPreview(entry, [], { ...selection, nextSessionId: 'previous-session' }).previewSessionId).toBeUndefined();
  });

  it('换计划后仍有进行中的草稿时忽略已选预览', () => {
    const selection = { planId: plan.id, nextSessionId: session.id, sessionId: 'session-0' };
    const preview = homeSessionPreview({ kind: 'resume', label: '继续训练', draft, pendingSave: false, plan, session }, [], selection);
    expect(preview).toMatchObject({ name: session.name, cycle: 3, completed: 1 });
    expect(preview.previewSessionId).toBeUndefined();
  });

  it('有计划时继续自由草稿依然显示实际动作，不代入计划的预计时长', () => {
    const free = { source: 'free', id: 'free-draft', startedAt: now, updatedAt: now, exercises: draft.exercises } as const;
    const entry = resolveWorkoutEntry({ ...base, activeWorkout: free }, true);
    if (entry.kind !== 'resume') throw new Error('应恢复自由草稿');
    expect(homeSessionPreview(entry, [])).toMatchObject({ name: '自由训练', completed: 1, stepIndex: -1, estimatedSeconds: null });
    expect(entry.label).toBe('继续自由训练');
  });
});
