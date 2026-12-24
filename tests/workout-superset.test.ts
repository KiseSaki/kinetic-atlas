import { describe, expect, it } from 'vitest';
import { exerciseById } from '@/data';
import { previewPlanEdit } from '@/services/plan-editor-service';
import {
  applyWorkoutDraftSetCommand, clonePlan, createWorkoutDraftExercises, finishReviewedWorkoutDraft, projectWorkoutDraftForCompletion, validatePlanInput, workoutSetReuse,
} from '@/services/training-cycle-service';
import { dissolveWorkoutSuperset, moveWorkoutExerciseToEnd, replaceWorkoutDraftExercise } from '@/services/workout-adjustment-service';
import { applyWorkoutSetReuseToDraft, currentWorkoutFocus, latestRecordedWorkoutSet, nextWorkoutFocusAfterConfirmation,
  recordedWorkoutSetEffortCommand } from '@/services/workout-focus-service';
import { formatWorkoutSetEffort } from '@/services/workout-set-effort';
import { isPlanSupersets, prunePlanSupersets } from '@/services/workout-superset-service';
import type { PlanSession, PlanWorkoutDraft, TrainingPlan, WorkoutExerciseSetCommand } from '@/types/training';

const now = '2026-12-22T08:00:00.000Z';
const nextTime = '2026-12-22T08:02:00.000Z';
const session: PlanSession = {
  id: 'unit', name: '一练', order: 0,
  exercises: ['0292', '0289', '0662'].map((exerciseId, order) => ({
    id: ['A', 'B', 'C'][order]!, exerciseId, order,
    prescription: { sets: [3, 2, 1][order]!, repMin: 8, repMax: 10, restSeconds: 90 },
  })),
  supersets: [{ exerciseIds: ['A', 'B'], restSeconds: 45 }],
};
const plan: TrainingPlan = {
  id: 'plan', name: '对照计划', splitCount: 3, currentSessionIndex: 0, cycleNumber: 1, createdAt: now, updatedAt: now,
  sessions: [session, ...[1, 2].map((order): PlanSession => ({
    id: `unit-${order}`, name: `第 ${order + 1} 练`, order, exercises: [{ ...session.exercises[2]!, order: 0 }],
  }))],
};

function start(): PlanWorkoutDraft {
  const draftId = 'draft';
  return {
    id: draftId, source: 'plan', planId: plan.id, planSessionId: session.id, cycleNumber: 1, startedAt: now, updatedAt: now,
    exercises: createWorkoutDraftExercises(draftId, session, (id) => ({ chineseName: id, englishName: id }), new Map()),
    supersets: [{ exerciseIds: ['A', 'B'], restSeconds: 45 }],
  };
}

function focused(draft: PlanWorkoutDraft) {
  const focus = currentWorkoutFocus(draft.exercises, draft.supersets);
  if (!focus) return undefined;
  const row = draft.exercises.find(({ exerciseInstanceId }) => exerciseInstanceId === focus.exerciseInstanceId)!;
  return { focus, row, label: `${row.planExerciseId}${focus.setNumber}` };
}

function command(draft: PlanWorkoutDraft, next: WorkoutExerciseSetCommand, timestamp = now): PlanWorkoutDraft {
  const result = applyWorkoutDraftSetCommand(draft, next, timestamp);
  if (result.status !== 'changed' || result.draft.source !== 'plan') throw new Error('超级组测试命令未生效。');
  return result.draft;
}

function confirmCurrent(draft: PlanWorkoutDraft, timestamp = now) {
  const current = focused(draft)!;
  return command(draft, { ...current.focus, draftId: draft.id, kind: 'confirm', confirmedAt: timestamp }, timestamp);
}

describe('超级组计划与在途排程', () => {
  it('刚完成的分侧组和轮末组可按原实例补分，运动定位及轮休起止保持不变', () => {
    const initial = start();
    const first = focused(initial)!.focus;
    const target = { draftId: initial.id, exerciseInstanceId: first.exerciseInstanceId, setId: first.setId };
    let draft = command(initial, { ...target, kind: 'set-side-mode', enabled: true });
    draft = command(draft, { ...target, kind: 'confirm-side', side: 'left', confirmedAt: now, patch: { reps: 8, weightKg: 10 } });
    expect(latestRecordedWorkoutSet(draft)).toBeUndefined();
    draft = command(draft, { ...target, kind: 'confirm-side', side: 'right', confirmedAt: now, patch: { reps: 8, weightKg: 10 } });
    const splitGroup = latestRecordedWorkoutSet(draft)!;
    expect(splitGroup).toMatchObject({ ...target, setNumber: 1, set: { confirmedAt: now, supersetRound: 0 } });
    expect(focused(draft)?.label).toBe('B1');
    const zero = { unit: 'rir', value: 0 } as const;
    draft = command(draft, recordedWorkoutSetEffortCommand(draft, splitGroup, zero)!);
    expect(latestRecordedWorkoutSet(draft)?.set).toEqual({ ...splitGroup.set, effort: zero });
    expect(draft.exercises[1]!.sets[0]).not.toHaveProperty('effort');
    expect(recordedWorkoutSetEffortCommand(draft, splitGroup, null)).toBeUndefined();

    draft = confirmCurrent(draft);
    const focusAfterRound = focused(draft)?.focus;
    expect(focused(draft)?.label).toBe('A2');
    const roundEnd = latestRecordedWorkoutSet(draft)!;
    expect(roundEnd.exerciseInstanceId).toBe(draft.exercises[1]!.exerciseInstanceId);
    // 当确认时间相同，仍可指定确实刚完成的实例。
    expect(latestRecordedWorkoutSet(draft, target)?.setId).toBe(first.setId);
    const rest = draft.rest;
    expect(rest).toMatchObject({ startedAt: now, targetSeconds: 45, addedSeconds: 0, sourceSetId: roundEnd.setId });
    draft = command(draft, recordedWorkoutSetEffortCommand(draft, roundEnd, zero)!, nextTime);
    const rated = latestRecordedWorkoutSet(draft)!;
    expect(formatWorkoutSetEffort(rated.set.effort!)).toBe('RIR 0');
    expect(rated.set).toEqual({ ...roundEnd.set, effort: zero });
    expect(draft.rest).toBe(rest);
    expect(focused(draft)?.focus).toEqual(focusAfterRound);
    expect(recordedWorkoutSetEffortCommand({ ...draft, id: '另一份训练草稿' }, rated, null)).toBeUndefined();

    draft = command(draft, recordedWorkoutSetEffortCommand(draft, rated, null)!, nextTime);
    expect(latestRecordedWorkoutSet(draft)?.set).toEqual(roundEnd.set);
    expect(draft.rest).toBe(rest);
    expect(focused(draft)?.focus).toEqual(focusAfterRound);
  });

  it('拒绝越界、重复或嵌套组，复制使用新动作行身份，编辑影响保护已有草稿', () => {
    const knownIds = ['A', 'B', 'C'];
    expect(isPlanSupersets([{ exerciseIds: ['A', 'C'], restSeconds: 0 }], knownIds)).toBe(true);
    for (const groups of [
      [{ exerciseIds: ['A'], restSeconds: 0 }],
      [{ exerciseIds: ['A', 'A'], restSeconds: 45 }],
      [{ exerciseIds: ['A', 'missing'], restSeconds: 45 }],
      [{ exerciseIds: ['A', 'B'], restSeconds: 45 }, { exerciseIds: ['B', 'C'], restSeconds: 0 }],
      [{ exerciseIds: ['A', 'B'], restSeconds: 2.5 }],
      [{ exerciseIds: ['A', 'B'], restSeconds: 0, groups: [] }],
    ]) expect(isPlanSupersets(groups, knownIds)).toBe(false);
    expect(prunePlanSupersets(session.supersets, ['A', 'C'])).toEqual([]);
    expect(validatePlanInput({ ...plan, sessions: [{ ...session, supersets: [{ exerciseIds: ['A', 'A'], restSeconds: 45 }] }, ...plan.sessions.slice(1)] }, (id) => exerciseById.has(id))).toContain('超级组');
    const copied = clonePlan(plan, now, 'copied');
    expect(copied.sessions[0]?.supersets).toEqual([{ exerciseIds: ['copied-unit-0-row-0', 'copied-unit-0-row-1'], restSeconds: 45 }]);
    const draft = start();
    const nextPlan = { ...plan, sessions: [{ ...session, supersets: [{ exerciseIds: ['B', 'A'], restSeconds: 0 }] }, ...plan.sessions.slice(1)] };
    const preview = previewPlanEdit(plan, nextPlan, draft);
    expect(preview).toMatchObject({ status: 'ready', preview: { affectedDraft: draft, changes: { changedSessions: ['unit'] } } });
    expect(draft.supersets?.[0]?.exerciseIds).toEqual(['A', 'B']);
  });

  it('按 A1、B1、A2、B2、A3 前进，只有还有下一轮的轮末休息', () => {
    let draft = start();
    expect(focused(draft)?.focus.superset).toMatchObject({ round: 1, exercisePosition: 1, nextExerciseInstanceId: draft.exercises[1]!.exerciseInstanceId });
    draft = command(draft, { ...focused(draft)!.focus, draftId: draft.id, kind: 'edit', patch: { weightKg: 62.5 } });
    for (const [label, rest] of [['A1', null], ['B1', 45], ['A2', null], ['B2', 45], ['A3', null]] as const) {
      const current = focused(draft)!;
      expect(current.label).toBe(label);
      if (label === 'B1' || label === 'A2') {
        const row = draft.exercises[0]!;
        const proposal = workoutSetReuse(row, row.sets[1]!.id)!;
        const copied = applyWorkoutSetReuseToDraft(draft, { draftId: draft.id, exerciseInstanceId: row.exerciseInstanceId }, proposal, now);
        if (label === 'B1') expect(copied.status).toBe('blocked');
        else {
          if (copied.status !== 'changed' || copied.draft.source !== 'plan') throw new Error('轮到 A2 时应能沿用 A1');
          expect(copied.draft.rest).toBe(draft.rest);
          expect(focused(copied.draft)?.focus).toEqual(current.focus);
          expect(copied.draft.exercises[0]!.sets[1]).toEqual({ ...row.sets[1], weightKg: 62.5 });
          draft = copied.draft;
        }
      }
      const commandInput = { ...current.focus, draftId: draft.id, kind: 'confirm' as const, confirmedAt: now };
      draft = command(draft, commandInput);
      expect(draft.rest?.targetSeconds ?? null).toBe(rest);
      const next = nextWorkoutFocusAfterConfirmation(current.focus, null, commandInput, draft.exercises, draft.supersets);
      expect(next).toEqual(focused(draft)?.focus ?? null);
      // 导入或重启可从事实数据重新定位，无需额外前进指针。
      const restored = JSON.parse(JSON.stringify(draft)) as PlanWorkoutDraft;
      expect(focused(restored)?.focus).toEqual(focused(draft)?.focus);
    }
    expect(focused(draft)?.label).toBe('C1');
    const recorded = projectWorkoutDraftForCompletion(finishReviewedWorkoutDraft(draft)).exercises;
    expect(recorded.map(({ sets }) => sets?.length)).toEqual([3, 2, undefined]);
    expect(recorded[0]?.sets?.[0]).not.toHaveProperty('supersetRound');
  });

  it('热身、分侧首侧和同轮确认都不会推进轮次或启动轮休，撤销会重新定位', () => {
    const original = start();
    const action = original.exercises[0]!;
    const scope = { draftId: original.id, exerciseInstanceId: action.exerciseInstanceId };
    let draft = command(original, { ...scope, kind: 'add', sequence: action.nextSetSequence, type: 'warmup' });
    const warmup = focused(draft)!;
    expect(warmup.focus.superset).toBeUndefined();
    expect(warmup.row.sets[warmup.focus.setNumber - 1]?.type).toBe('warmup');
    draft = command(draft, { ...scope, kind: 'confirm', setId: warmup.focus.setId, confirmedAt: now, patch: { reps: 5 } });
    expect(draft.rest).toBeUndefined();
    expect(focused(draft)?.focus.superset?.round).toBe(1);
    const setId = focused(draft)!.focus.setId;
    draft = command(draft, { ...scope, kind: 'set-side-mode', enabled: true, setId });
    draft = command(draft, { ...scope, kind: 'confirm-side', side: 'left', setId, confirmedAt: now, patch: { reps: 8, weightKg: 10 } });
    expect(focused(draft)?.focus.setId).toBe(setId);
    expect(draft.rest).toBeUndefined();
    draft = command(draft, { ...scope, kind: 'finish-side', side: 'left', setId, confirmedAt: now });
    expect(focused(draft)?.label).toBe('B1');
    draft = confirmCurrent(draft);
    expect(draft.rest?.targetSeconds).toBe(45);
    draft = command(draft, { ...scope, kind: 'undo-side', side: 'left', setId }, nextTime);
    expect(focused(draft)?.focus.setId).toBe(setId);
    expect(draft.rest).toBeUndefined();
  });

  it('替换延续原轮次，跳过、移除和解组后余下动作回到有效顺序', () => {
    const afterFirst = confirmCurrent(start());
    const oldA = afterFirst.exercises[0]!;
    const replaced = replaceWorkoutDraftExercise(afterFirst, oldA, exerciseById.get('0327')!, {
      transferRemaining: true, previous: [], targets: { repMin: 8, repMax: 10 }, restTargetSeconds: 90,
    }, now);
    if (replaced.status !== 'changed' || replaced.draft.source !== 'plan') throw new Error('测试替换未应用。');
    let draft = replaced.draft;
    expect(focused(draft)?.label).toBe('B1');
    expect(draft.exercises[1]?.sets.map(({ supersetRound }) => supersetRound)).toEqual([1, 2]);
    draft = confirmCurrent(draft);
    expect(focused(draft)?.focus.superset?.round).toBe(2);
    expect(focused(draft)?.row.exerciseId).toBe('0327');
    const dissolve = dissolveWorkoutSuperset(draft, draft.exercises[1]!.exerciseInstanceId, nextTime);
    expect(dissolve.status).toBe('changed');
    if (dissolve.status === 'changed' && dissolve.draft.source === 'plan') {
      expect(dissolve.draft.supersets).toBeUndefined();
      expect(dissolve.draft.rest).toBeUndefined();
      expect(dissolve.draft.exercises.flatMap(({ sets }) => sets).some(({ supersetRound }) => supersetRound !== undefined)).toBe(false);
      expect(focused(dissolve.draft)?.focus.superset).toBeUndefined();
    }
    const fresh = start();
    const scope = { draftId: fresh.id, exerciseInstanceId: fresh.exercises[1]!.exerciseInstanceId };
    expect(focused(command(fresh, { ...scope, kind: 'skip' }))?.focus.superset).toBeUndefined();
    const removed = fresh.exercises[1]!.sets.reduce((current, { id }) => command(current, { ...scope, kind: 'remove', setId: id }), fresh);
    expect(confirmCurrent(removed).rest?.targetSeconds).toBe(90);
    const moved = moveWorkoutExerciseToEnd(fresh, scope.exerciseInstanceId, now);
    expect(moved).toMatchObject({ status: 'changed', draft: { exercises: [{ planExerciseId: 'A' }, { planExerciseId: 'C' }, { planExerciseId: 'B' }] } });
    if (moved.status === 'changed' && moved.draft.source === 'plan') expect(moved.draft.supersets).toBeUndefined();
  });
});
