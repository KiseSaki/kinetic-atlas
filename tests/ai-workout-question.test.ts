import { describe, expect, it, vi } from 'vitest';
import { aiRequestWorkoutError, discardAIRequest, prepareAIRequest, sendAIRequest, type AIFetchLike } from '@/services/ai-service';
import { workoutSetId } from '@/services/training-cycle-service';
import { resolveWorkoutLogHistory } from '@/services/workout-log-revision-service';
import { buildWorkoutQuestion, type WorkoutQuestionData, type WorkoutQuestionSelection } from '@/services/workout-question-service';
import type { AISettings } from '@/types/ai';
import type { PlanWorkoutLog } from '@/types/training';
import { makePartialWorkoutLog } from './fixtures/correctness-baseline';

const settings: AISettings = {
  enabled: true, consentAccepted: false, selectedModelId: 'deepseek-fixture', apiKey: 'sk-mock-only-workout', sceneConsent: { analysis: true },
};
const exerciseId = 'private-custom-0340';
const selected = 'private-chosen';
const other = 'private-unselected';
const question: WorkoutQuestionSelection = { kind: 'exercise', exerciseId, limit: 3 };

function sample(id = selected, weightKg = 12.5): PlanWorkoutLog {
  const log = makePartialWorkoutLog();
  const confirmedAt = log.completedAt;
  const scope = { draftId: 'private-draft-' + id, exerciseInstanceId: 'private-instance' };
  return {
    ...log, id, sourceDraftId: scope.draftId, planNameSnapshot: '私人计划', sessionNameSnapshot: '私人场地',
    targetSnapshot: {
      sessionIds: [log.planSessionId, 'private-unit-2', 'private-unit-3'], isDeload: false,
      rows: [{ planExerciseId: 'private-row', originalExerciseId: exerciseId, exerciseId, originalSets: 3, targetSets: 2, type: 'working' }],
    },
    exercises: [{
      exerciseInstanceId: scope.exerciseInstanceId, planExerciseId: 'private-row', exerciseId, chineseNameSnapshot: '自建私有动作',
      englishNameSnapshot: 'private-name', completed: true, setModel: 'confirmed', plannedSetCount: 2, note: '私人备注',
      sets: [
        { id: workoutSetId(scope, 0), type: 'working', weightKg, reps: 9, confirmedAt },
        { id: workoutSetId(scope, 1), type: 'working', confirmedAt,
          split: { left: { weightKg: 0, reps: 7, confirmed: true }, right: { reps: 8, confirmed: true } } },
      ],
    }, {
      exerciseInstanceId: 'private-second', exerciseId: 'private-other', chineseNameSnapshot: '同场其他动作',
      englishNameSnapshot: 'private-other-name', source: { kind: 'temporary' }, completed: true, setModel: 'confirmed',
      sets: [{ id: 'private-extra', type: 'working', weightKg: 983, reps: 11, confirmedAt }],
    }],
  };
}

function source(logs = [sample(), sample(other, 551)]): WorkoutQuestionData {
  const { logs: effective, byLog } = resolveWorkoutLogHistory(logs, []);
  return { logs: effective, byLog, plans: [] };
}

function input(context: WorkoutQuestionData, selection = question, evidenceIds = [selected]) {
  return { scenario: 'analysis' as const, context, workoutQuestion: { selection, evidenceIds } };
}

function reply(content: string) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
}

describe('问我的记录 · 仅解释勾选的匿名事实', () => {
  it('空选、重复、伪造、过期范围及旧汇总均不能进入授权，旧授权前预览也不能直接发送', async () => {
    const data = source();
    const unauthorized = { ...settings, sceneConsent: {} };
    for (const ids of [[], [selected, selected], [selected, '外部样本']]) {
      expect(() => prepareAIRequest(input(data, question, ids), unauthorized)).toThrow();
    }
    const last = buildWorkoutQuestion(data, { ...question, limit: 1 }).evidence[0]!.id;
    expect(() => prepareAIRequest(input(data, { ...question, limit: 1 }, [last === other ? selected : other]), unauthorized)).toThrow();
    const old = sample();
    delete old.targetSnapshot;
    expect(() => prepareAIRequest(input(source([old]), { kind: 'cycle', planId: old.planId, cycleNumber: 1 }), settings)).toThrow();
    const fetchImpl = vi.fn(async () => reply('不应发送'));
    const preview = prepareAIRequest(input(data), unauthorized);
    await expect(sendAIRequest(preview, { getSettings: () => settings, getWorkoutQuestionData: () => data }, { fetchImpl })).rejects.toThrow('授权');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('同日两场只发指定动作该次数字，缺项仅对应已做侧。夸大回复不改变本机事实', async () => {
    const data = source();
    const before = buildWorkoutQuestion(data, question);
    const bodies: string[] = [];
    const fetchImpl: AIFetchLike = async (_url, init) => {
      bodies.push(String(init?.body));
      return reply('你的卧推已经突破世界纪录。');
    };
    const missing = { kind: 'missing' as const };
    const gap = buildWorkoutQuestion(data, missing).evidence.find(({ logId }) => logId === selected)!;
    for (const candidate of [input(data), input(data, missing, [gap.id])]) {
      const preview = prepareAIRequest(candidate, settings);
      expect(preview.questionEvidenceCount).toBe(1);
      expect(preview.history).toBeUndefined();
      expect(preview.fields).toHaveLength(2);
      const response = await sendAIRequest(preview, { getSettings: () => settings, getWorkoutQuestionData: () => data }, { fetchImpl });
      expect(response).toMatchObject({ scenario: 'analysis', text: '你的卧推已经突破世界纪录。' });
    }
    for (const body of bodies) {
      expect(body).not.toMatch(/private|fixture-plan|私人|自建|同场其他动作|2026-|983|551|sk-mock-only|workoutLogs|profile|catalog/);
      expect(JSON.parse(body)).toMatchObject({ thinking: { type: 'enabled' }, reasoning_effort: 'high' });
      expect(JSON.parse(body).messages).toHaveLength(2);
    }
    expect(JSON.parse(JSON.parse(bodies[0]!).messages[1].content)).toEqual({
      kind: 'exercise', evidence: ['2 个有效组 · 已知容量 112.5 kg · 本场最高重量 12.5 kg'],
    });
    expect(JSON.parse(JSON.parse(bodies[1]!).messages[1].content)).toEqual({
      kind: 'missing', evidence: ['第 2 组 · 右侧 · 8 次 · 重量未记'],
    });
    expect(buildWorkoutQuestion(data, question)).toEqual(before);
  });

  it('末项和轮次只发所选记录的完成情况，不发临时追加动作、轮内其他场次和场地', () => {
    const data = source();
    const log = sample();
    for (const selection of [
      { kind: 'last', planId: log.planId, sessionId: log.planSessionId },
      { kind: 'cycle', planId: log.planId, cycleNumber: 1 },
    ] as const) {
      const preview = prepareAIRequest(input(data, selection), settings);
      const payload = JSON.parse(preview.messages[1]!.content);
      expect(payload.kind).toBe(selection.kind);
      expect(payload.evidence).toEqual([expect.stringContaining('本次目标 2 组 · 实做 2 组')]);
      expect(JSON.stringify(preview)).not.toMatch(/private|fixture-|私人|同场其他动作|551|983/);
      discardAIRequest(preview);
    }
  });

  it.each([
    ['替换', '原定末项 · 已替换 · 原定 3 组 · 替换后目标 2 组 · 原动作实做 0 组'],
    ['裁掉', '原定末项 · 未安排 · 原定 3 组 · 本次目标 0 组 · 实做 0 组'],
  ])('原定末项被%s时仅说明该口径的目标和实做，不夹带其他动作成绩', (change, expected) => {
    const log = sample();
    const row = log.targetSnapshot!.rows[0]!;
    if (change === '替换') row.originalExerciseId = 'private-original';
    else {
      row.targetSets = 0;
      log.exercises = log.exercises.slice(1);
    }
    const query = { kind: 'last', target: 'original', planId: log.planId, sessionId: log.planSessionId } as const;
    const preview = prepareAIRequest(input(source([log]), query), settings);
    expect(JSON.parse(preview.messages[1]!.content)).toEqual({ kind: 'last', evidence: [expected] });
    expect(preview.fields[1]?.detail).toBe(expected);
    discardAIRequest(preview);
  });

  it('首次授权前重查版本。无关场次变更有效，选中更正、缺少实时核对能力、取消与重复提交全拦截', async () => {
    const data = source();
    const preview = prepareAIRequest(input(data), settings);
    const fetchImpl = vi.fn(async () => reply('不应发送'));
    expect(aiRequestWorkoutError(preview)).toBeTruthy();
    expect(aiRequestWorkoutError(preview, undefined, () => source([sample(), sample(other, 90)]))).toBeNull();
    const byLog = new Map(data.byLog);
    byLog.set(selected, { ...byLog.get(selected)!, headId: '新的修订' });
    expect(aiRequestWorkoutError(preview, undefined, () => ({ ...data, byLog }))).toBeTruthy();
    const authority = { getSettings: () => settings, getWorkoutQuestionData: () => source([sample(selected, 0)]) };
    await expect(sendAIRequest(preview, authority, { fetchImpl })).rejects.toThrow('变化');
    await expect(sendAIRequest(preview, authority, { fetchImpl })).rejects.toThrow('使用');
    const cancelled = prepareAIRequest(input(data), settings);
    discardAIRequest(cancelled);
    await expect(sendAIRequest(cancelled, authority, { fetchImpl })).rejects.toThrow('取消');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each(['更正', '撤回', '切换凭据', '离开', '返回时变化'])('%s后忽略不响应取消的传输', async (action) => {
    let data = source();
    let current = { ...settings, credentialRevision: 1 };
    const preview = prepareAIRequest(input(data), current);
    let notify!: () => void;
    let finish!: (response: Response) => void;
    const stop = vi.fn();
    const controller = new AbortController();
    const sending = sendAIRequest(preview, {
      getSettings: () => current, getWorkoutQuestionData: () => data, subscribe: (listener) => { notify = listener; return stop; },
    }, { signal: controller.signal, fetchImpl: () => new Promise<Response>((resolve) => { finish = resolve; }) });
    if (action === '撤回') current = { ...current, sceneConsent: { analysis: false } };
    else if (action === '切换凭据') current = { ...current, credentialRevision: 2 };
    else if (action === '离开') controller.abort();
    else data = source([sample(selected, 85)]);
    if (action !== '返回时变化') notify();
    finish(reply('迟到的回复'));
    await expect(sending).rejects.toMatchObject({ name: 'AbortError' });
    expect(stop).toHaveBeenCalledOnce();
  });
});
