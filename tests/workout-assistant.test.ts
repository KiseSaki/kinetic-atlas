import { describe, expect, it, vi } from 'vitest';
import { getExerciseSourceConflict } from '@/data';
import { buildAIContext, prepareAIRequest, sendAIRequest } from '@/services/ai-service';
import { applyWorkoutDraftSetCommand, createWorkoutExerciseSetState, settleWorkoutRest } from '@/services/training-cycle-service';
import {
  isWorkoutAssistantCurrent, isWorkoutAssistantReplyCurrent, localWorkoutAssistant, previewWorkoutAssistant, WORKOUT_ASSISTANT_DATA_MARKER,
} from '@/services/workout-assistant-service';
import { createWorkoutTargetSnapshot } from '@/services/workout-goal-service';
import { defaultProfile } from '@/stores/user-persistence';
import type { AISettings } from '@/types/ai';
import type { FreeWorkoutDraft, PlanWorkoutDraft, PlanWorkoutLog, WorkoutDraft, WorkoutExerciseSetCommand } from '@/types/training';
import { makePartialWorkoutLog } from './fixtures/correctness-baseline';
import { makeAdjustmentPlan } from './fixtures/training-adjustment';

const now = '2026-08-05T10:00:00.000Z';
const later = '2026-08-05T10:01:00.000Z';
const ids = { draftId: 'private-draft', exerciseInstanceId: 'private-row' };
const profile = { ...defaultProfile, location: 'gym' as const, availableEquipment: ['dumbbell', 'barbell'] };
const context = buildAIContext({ ...profile, age: 89 }, null, [makePartialWorkoutLog()], []);
const settings: AISettings = { enabled: true, apiKey: 'sk-test', selectedModelId: 'deepseek-fixture', consentAccepted: false, sceneConsent: { chat: true } };

function change(draft: FreeWorkoutDraft, step: WorkoutExerciseSetCommand): FreeWorkoutDraft {
  const result = applyWorkoutDraftSetCommand(draft, step, later, 45);
  if (result.status !== 'changed' || result.draft.source !== 'free') throw new Error('训练命令应已生效。');
  return result.draft;
}

function initial() {
  const prep = createWorkoutExerciseSetState(ids, { sets: 3, repMin: 8, repMax: 10 });
  const draft: FreeWorkoutDraft = {
    id: ids.draftId, source: 'free', startedAt: now, updatedAt: now,
    exercises: [{
      ...prep, sets: [...prep.sets], note: '私人动作备注', exerciseId: '0025', chineseNameSnapshot: '恶意动作名', englishNameSnapshot: 'private-name',
    }],
  };
  return change(draft, { ...ids, kind: 'confirm', setId: prep.sets[0]!.id, confirmedAt: now, patch: { reps: 8, weightKg: 60 } });
}

function reply(text: string) {
  return new Response(JSON.stringify({ choices: [{ message: { content: text } }] }));
}

function setup(draft = initial()) {
  const scope = previewWorkoutAssistant(draft, ids.exerciseInstanceId)!;
  let active: WorkoutDraft | null = draft;
  let currentSettings = settings;
  const listeners = new Set<() => void>();
  const authority = {
    getSettings: () => currentSettings,
    getActiveWorkout: () => active,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
  return {
    scope, authority,
    request: prepareAIRequest({
      scenario: 'chat', context, message: '下一组注意什么？', workoutAssistant: scope, bodyFieldIds: ['age'],
      includePreferences: true, selectedLogIds: [context.workoutLogs[0]!.id],
    }, settings),
    update: (next: WorkoutDraft | null, nextSettings = settings) => {
      active = next;
      currentSettings = nextSettings;
      listeners.forEach((notify) => notify());
    },
  };
}

describe('训练中本地与显式 AI 助手', () => {
  it('改题、取消和重新预览同一句话都不能沿用旧答复', () => {
    const draft = initial();
    const ask = () => previewWorkoutAssistant(draft, ids.exerciseInstanceId)!;
    const first = ask();
    const second = ask();
    const again = ask();
    expect(isWorkoutAssistantReplyCurrent(first, first, draft)).toBe(true);
    expect(isWorkoutAssistantReplyCurrent(first, null, draft)).toBe(false);
    expect(isWorkoutAssistantReplyCurrent(first, second, draft)).toBe(false);
    expect(isWorkoutAssistantReplyCurrent(first, again, draft)).toBe(false);
    expect(isWorkoutAssistantReplyCurrent(second, again, draft)).toBe(false);
    expect(isWorkoutAssistantReplyCurrent(again, again, draft)).toBe(true);
  });

  it('结束休息或手填未确认数字不改变答复依据，新增确认或改动已发组后必须重新预览', () => {
    const draft = initial();
    const scope = previewWorkoutAssistant(draft, ids.exerciseInstanceId)!;
    const second = draft.exercises[0]!.sets[1]!.id;
    const edited = change(draft, { ...ids, kind: 'edit', setId: second, patch: { reps: 7, weightKg: 62.5 } });
    expect(isWorkoutAssistantReplyCurrent(scope, scope, settleWorkoutRest(edited, later))).toBe(true);
    const confirmed = change(edited, { ...ids, kind: 'confirm', setId: second, confirmedAt: later });
    expect(isWorkoutAssistantReplyCurrent(scope, scope, confirmed)).toBe(false);
    const next = previewWorkoutAssistant(confirmed, ids.exerciseInstanceId)!;
    expect(isWorkoutAssistantReplyCurrent(next, next, confirmed)).toBe(true);
    const undo = change(confirmed, { ...ids, kind: 'undo', setId: second });
    const revised = change(undo, { ...ids, kind: 'confirm', setId: second, confirmedAt: later, patch: { reps: 6 } });
    expect(isWorkoutAssistantReplyCurrent(next, next, revised)).toBe(false);
  });

  it('本机助手用当前第二组逐组核对，间隔满 14 天先复核，已删目标组不再给参考', () => {
    const active = initial();
    const prescription = { sets: 3, repMin: 8, repMax: 10 };
    const plan = makeAdjustmentPlan([{ id: 'bench', order: 0, exerciseId: '0025', prescription }]);
    const session = plan.sessions[0]!;
    const targetSnapshot = createWorkoutTargetSnapshot(plan, session)!;
    const exercise = { ...active.exercises[0]!, planExerciseId: 'bench', prescriptionTargets: { repMin: 8, repMax: 10 } };
    const draft: PlanWorkoutDraft = {
      ...active, source: 'plan', planId: plan.id, planSessionId: session.id, cycleNumber: 2, targetSnapshot, exercises: [exercise],
    };
    const old = createWorkoutExerciseSetState({ draftId: 'old', exerciseInstanceId: 'source' }, { sets: 3, repMin: 8, repMax: 10 });
    const completedAt = '2026-08-04T08:00:00Z';
    const log: PlanWorkoutLog = {
      ...makePartialWorkoutLog(), planId: plan.id, planSessionId: session.id, sourceDraftId: old.draftId, localDate: '2026-08-04',
      startedAt: '2026-08-04T07:00:00Z', completedAt, targetSnapshot,
      exercises: [{
        ...exercise, exerciseInstanceId: old.exerciseInstanceId, completed: true, setModel: 'confirmed',
        sets: old.sets.map((set) => ({ ...set, weightKg: 60, reps: 10, confirmedAt: completedAt })),
      }],
    };
    const rule = { enabled: true, repMin: 8, repMax: 10, incrementKg: 2.5 };
    const ask = (current: PlanWorkoutDraft, at: string) =>
      localWorkoutAssistant(current, current.exercises[0]!, profile, undefined, [log], rule, undefined, { now: at });
    expect(ask(draft, now)).toMatchObject({
      reference: { weightKg: 62.5 }, targetAssessment: { status: 'ready', evidence: { setId: old.sets[1]!.id, setNumber: 2 } },
    });
    expect(ask(draft, new Date(2026, 7, 18, 12).toISOString())).toMatchObject({ reference: null, targetAssessment: { status: 'review' } });
    expect(ask({ ...draft, exercises: [{ ...exercise, sets: exercise.sets.slice(0, 2) }] }, now).reference).toBeNull();
  });

  it('训练助手按开练条件和最新全局回避重算，外部场地不参与候选', () => {
    const draft: PlanWorkoutDraft = {
      ...initial(), source: 'plan', planId: 'p', planSessionId: 's', cycleNumber: 1,
      conditions: { location: 'gym', equipment: ['body weight', 'dumbbell'], facilities: { unavailable: ['bench'] } },
    };
    const current = { ...profile, location: 'outdoor' as const, availableEquipment: [] };
    const local = localWorkoutAssistant(draft, draft.exercises[0]!, current, undefined, [], undefined);
    expect(local.alternatives.length).toBeGreaterThan(0);
    expect(local.alternatives.some(({ exercise }) => exercise.id === '0289')).toBe(false);
    const avoided = localWorkoutAssistant(draft, draft.exercises[0]!, { ...current, avoidedPatterns: ['水平推'] }, undefined, [], undefined);
    expect(avoided.alternatives).toEqual([]);
  });

  it('离线可读教学、上次和合格替代；请求只附实际动作和已确认组', async () => {
    const draft = initial();
    const local = localWorkoutAssistant(draft, draft.exercises[0]!, profile,
      { logId: 'last', sets: [{ id: 'last-set', type: 'working', reps: 7, weightKg: 62.5 }] }, [], undefined);
    expect(local.technique?.text).toBeTruthy();
    expect(local.last).toBe('62.5 kg · 7 次');
    expect(local.alternatives.length).toBeGreaterThan(0);
    expect(local.alternatives.every(({ exercise }) => !getExerciseSourceConflict(exercise.id))).toBe(true);
    const { request, authority } = setup(draft);
    expect(request.history).toBeUndefined();
    const message = request.messages[1]!.content;
    expect(message).toContain(WORKOUT_ASSISTANT_DATA_MARKER);
    expect(JSON.parse(message.split('\n')[1]!)).toEqual({
      exercise: { id: '0025', name: '杠铃卧推' }, confirmedGroups: [{ type: 'working', reps: 8, weightKg: 60 }], omittedGroups: 0,
    });
    const sent = JSON.stringify(request.messages);
    for (const text of ['恶意动作名', 'private-draft', '私人', '89 岁', '2026-08-05']) expect(sent).not.toContain(text);
    const transport = vi.fn(async () => reply('只读建议。'));
    await expect(sendAIRequest(request, authority, { fetchImpl: transport })).resolves.toEqual({ scenario: 'chat', text: '只读建议。' });
    expect(transport).toHaveBeenCalledOnce();
  });

  it('训练助手取对应的正式组，热身和更晚的历史不能作为当前组成绩', () => {
    const draft = initial();
    const log = makePartialWorkoutLog();
    const recent = { logId: log.id, sets: [
      { id: 'warmup', type: 'warmup' as const, weightKg: 20, reps: 10 },
      { id: 'first', type: 'working' as const, weightKg: 62.5, reps: 8 },
      { id: 'second', type: 'working' as const, weightKg: 55, reps: 7 },
      { id: 'drop', type: 'drop' as const, weightKg: 45, reps: 6 },
    ] };
    const exercise = draft.exercises[0]!;
    const local = localWorkoutAssistant(draft, exercise, profile, recent, [{ ...log, completedAt: now }], undefined);
    expect(local.comparable).toMatchObject({ sourceIndex: 2, sourceSetId: 'second', values: { weightKg: 55, reps: 7 } });
    expect(local.last).toBe('55 kg · 7 次');
    const later = localWorkoutAssistant(draft, exercise, profile, recent, [log], undefined);
    expect(later.comparable).toBeNull();
    expect(later.last).toBeUndefined();
  });

  it('保留资料冲突原动作的实际组，标记资料待核对并省略教学', () => {
    const draft = initial();
    draft.exercises[0] = { ...draft.exercises[0]!, exerciseId: '0291' };
    const local = localWorkoutAssistant(draft, draft.exercises[0]!, profile, undefined, [], undefined);
    expect(local.technique).toBeUndefined();
    expect(local.notice).toContain('资料');
    const { request } = setup(draft);
    expect(JSON.parse(request.messages[1]!.content.split('\n')[1]!)).toMatchObject({
      exercise: { id: '0291', sourceConflict: true }, confirmedGroups: [{ type: 'working', reps: 8, weightKg: 60 }],
    });
    expect(request.messages[0]?.content).toContain('勿从动作名称推断教学细节');
  });

  it('慢请求不阻塞组确认或结束休息，超时只终止请求且不重发', async () => {
    vi.useFakeTimers();
    try {
      const draft = initial();
      const { request, authority, update, scope } = setup(draft);
      const transport = vi.fn(async () => new Promise<Response>(() => undefined));
      const running = sendAIRequest(request, authority, { fetchImpl: transport });
      const expectTimeout = expect(running).rejects.toThrow('超时');
      const second = change(draft, { ...ids, kind: 'confirm', setId: draft.exercises[0]!.sets[1]!.id, confirmedAt: later, patch: { reps: 9, weightKg: 60 } });
      const settled = settleWorkoutRest(second, later);
      update(settled);
      expect(settled.exercises[0]!.sets[1]!.confirmedAt).toBe(later);
      expect(settled.rest).toBeUndefined();
      expect(isWorkoutAssistantCurrent(scope, settled)).toBe(true);
      await vi.advanceTimersByTimeAsync(30_001);
      await expectTimeout;
      expect(transport).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it.each(['撤销组', '切动作', '结束训练', '撤回授权', '取消'] as const)('%s 后迟到内容不被使用', async (mode) => {
    const draft = initial();
    const { request, authority, update } = setup(draft);
    const cancellation = new AbortController();
    let finish!: (response: Response) => void;
    const transport = vi.fn(async (_url: unknown, _options?: RequestInit) => new Promise<Response>((resolve) => { finish = resolve; }));
    const running = sendAIRequest(request, authority, { fetchImpl: transport, signal: cancellation.signal });
    const rejected = expect(running).rejects.toMatchObject({ name: 'AbortError' });
    if (mode === '撤销组') update(change(draft, { ...ids, kind: 'undo', setId: draft.exercises[0]!.sets[0]!.id }));
    else if (mode === '切动作') update({ ...draft, exercises: [{ ...draft.exercises[0]!, exerciseInstanceId: 'another' }, ...draft.exercises] });
    else if (mode === '结束训练') update(null);
    else if (mode === '撤回授权') update(draft, { ...settings, sceneConsent: { chat: false } });
    else cancellation.abort();
    finish(reply('此回复已过时'));
    await rejected;
    expect(transport.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(transport).toHaveBeenCalledOnce();
  });
});
