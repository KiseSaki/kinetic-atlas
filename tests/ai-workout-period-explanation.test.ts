import { describe, expect, it, vi } from 'vitest';
import {
  aiRequestWorkoutError, prepareAIWorkoutPeriodRequest, sendAIRequest, type AIRequestAuthority,
} from '@/services/ai-service';
import { prepareWorkoutPeriodExplanation } from '@/services/ai-workout-period-explanation';
import { prepareWorkoutLogRevision, resolveWorkoutLogHistory, workoutLogEditableRows } from '@/services/workout-log-revision-service';
import { buildWorkoutPeriodReport, type WorkoutPeriod } from '@/services/workout-period-service';
import type { AISettings } from '@/types/ai';
import type { FreeWorkoutLog, WorkoutLogRevision } from '@/types/training';

const date = '2026-02-18';
const localDay = '2026-03-03';
const settings: AISettings = {
  enabled: true, apiKey: 'sk-fixture-private-184', selectedModelId: 'deepseek-fixture',
  consentAccepted: false, sceneConsent: { analysis: true },
};

function session(i: number, day = date): FreeWorkoutLog {
  const startedAt = `${day}T08:00:00.000Z`;
  return {
    source: 'free', id: `private-session-${i}`, sourceDraftId: `private-draft-${i}`, localDate: day,
    startedAt, completedAt: `${day}T09:00:00.000Z`, note: '私密训练备注',
    exercises: [{ exerciseId: '0025', exerciseInstanceId: 'private-instance', chineseNameSnapshot: '自建私密名称',
      englishNameSnapshot: 'private-name', completed: true, setModel: 'confirmed',
      sets: [{ id: 'private-set', type: 'working', weightKg: 47.5, reps: 8, confirmedAt: startedAt }] }],
  };
}

const logs = Array.from({ length: 24 }, (_, index) => session(index));

function report(period: WorkoutPeriod = 'last-month', today = localDay, revisions: WorkoutLogRevision[] = []) {
  return buildWorkoutPeriodReport(resolveWorkoutLogHistory(logs, revisions), period, today);
}

function selection(selectedIds: string[] = ['training']) {
  return { report: report(), selectedIds };
}

function mockResponse(explanations: unknown): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(explanations) }, finish_reason: 'stop' }] }));
}

const readFrequency = { evidence: 1, meaning: 'read-frequency' };

describe('周月解释匿名发送', () => {
  it('默认空选无预览，选一条精确发送完整窗口的匿名汇总和可比较角度', async () => {
    expect(() => prepareAIWorkoutPeriodRequest(selection([]), settings)).toThrow('请选择');
    const input = selection();
    const amended = { ...input.report, facts: input.report.facts.map((fact) => ({
      ...fact, metrics: { ...fact.metrics, hidden: 998273 },
    })) };
    const preview = prepareAIWorkoutPeriodRequest({ ...input, report: amended }, settings);
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(mockResponse({ explanations: [{ evidence: 1, meaning: 'check-same-day' }] }));
    const response = await sendAIRequest(preview, {
      getSettings: () => settings, getWorkoutPeriod: () => ({ ...input, report: amended }),
    }, { fetchImpl: fetcher });
    const sent = JSON.parse(fetcher.mock.calls[0]![1]!.body as string);
    const facts = JSON.parse(sent.messages[1].content);
    expect(sent.response_format).toEqual({ type: 'json_object' });
    expect(sent.messages).toEqual(preview.messages);
    expect(preview.fields.map(({ detail }) => detail)).toEqual([sent.messages[1].content, sent.messages[0].content]);
    expect(facts).toEqual({ range: { period: 'last-month', days: 28, partial: false }, facts: [{
      evidence: 1, kind: 'training', metrics: { days: 1, sessions: 24, planSessions: 0, freeSessions: 24, manualSessions: 0 },
      meanings: ['read-frequency', 'check-session-mix', 'check-same-day'],
    }] });
    for (const forbidden of [date, localDay, 'private-', '自建私密名称', '私密训练备注', '0025', '998273', 'weightKg', 'volumeKg', settings.apiKey]) {
      expect(JSON.stringify(sent)).not.toContain(forbidden);
    }
    expect(response.interpretations).toEqual([{ evidence: 1, factId: 'training', meaning: 'check-same-day' }]);
    const source = input.report.facts.find(({ id }) => id === response.interpretations[0]!.factId);
    expect(source?.sources.map(({ logId }) => logId)).toHaveLength(24);
  });

  it('同一事实可以选择不同核对角度并保留模型的合法核对顺序', async () => {
    const input = selection(['effort', 'training']);
    const prepared = prepareWorkoutPeriodExplanation(input);
    expect(prepared.evidence.map(({ factId }) => factId)).toEqual(['training', 'effort']);
    expect(prepared.evidence[1]?.meanings).toEqual(['compare-same-basis', 'check-group-types']);
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(mockResponse({ explanations: [
      { evidence: 2, meaning: 'check-group-types' }, readFrequency,
    ] }));
    const response = await sendAIRequest(prepareAIWorkoutPeriodRequest(input, settings), {
      getSettings: () => settings, getWorkoutPeriod: () => input,
    }, { fetchImpl: fetcher });
    expect(response.interpretations.map(({ factId, meaning }) => [factId, meaning])).toEqual([
      ['effort', 'check-group-types'], ['training', 'read-frequency'],
    ]);
  });

  it('拒绝冲突事实、重复选择和无来源事实', () => {
    const input = selection();
    const base = input.report.facts.find(({ id }) => id === 'training')!;
    for (const fact of [{ ...base, modelEligible: false }, { ...base, sources: [] }, { ...base, kind: 'conflict' as const }]) {
      expect(() => prepareWorkoutPeriodExplanation({ ...input, report: { ...input.report, facts: [fact] } })).toThrow('已变化');
    }
    expect(() => prepareWorkoutPeriodExplanation({ ...input, selectedIds: ['training', 'training'] })).toThrow('请选择');
  });

  it.each([
    { explanations: [{ ...readFrequency, evidence: 2 }] },
    { explanations: [{ ...readFrequency, meaning: 'check-matched-sets' }] },
    { explanations: [{ ...readFrequency, statement: '增长 80 kg' }] },
    { explanations: [readFrequency], write: { workout: '追加训练组' } },
    { explanations: [readFrequency, readFrequency] },
    { explanations: [] },
    { explanations: [{ ...readFrequency, evidence: '1' }] },
  ])('错引、自由说明、写入指令或缺失都拒绝显示', async (reply) => {
    const input = selection();
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(mockResponse(reply));
    await expect(sendAIRequest(prepareAIWorkoutPeriodRequest(input, settings), {
      getSettings: () => settings, getWorkoutPeriod: () => input,
    }, { fetchImpl: fetcher })).rejects.toThrow('引用或格式无法核对');
  });
});

describe('周月解释实时授权和变化', () => {
  it('分析未授权不联网，凭据换回之后旧预览仍失效', async () => {
    const input = selection();
    const fetcher = vi.fn<typeof fetch>();
    const unauthorized = { ...settings, sceneConsent: { chat: true, analysis: false } };
    await expect(sendAIRequest(prepareAIWorkoutPeriodRequest(input, unauthorized), {
      getSettings: () => unauthorized, getWorkoutPeriod: () => input,
    }, { fetchImpl: fetcher })).rejects.toThrow('先在本机授权');
    await expect(sendAIRequest(prepareAIWorkoutPeriodRequest(input, { ...settings, credentialRevision: 1 }), {
      getSettings: () => ({ ...settings, credentialRevision: 3 }), getWorkoutPeriod: () => input,
    }, { fetchImpl: fetcher })).rejects.toThrow('授权或模型设置已变化');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('未发送前校验改选、切窗、跨本地日及不改变汇总数字的更正和撤回', async () => {
    const input = selection();
    const original = logs[0]!;
    const originalView = resolveWorkoutLogHistory(logs, []).byLog.get(original.id)!;
    const edit = prepareWorkoutLogRevision(originalView, {
      kind: 'edit', logId: original.id, expectedHeadId: null, changes: { sets: [
        { exerciseKey: workoutLogEditableRows(original)[0]!.exerciseKey, setId: 'private-set', effort: { unit: 'rir', value: 2 } },
      ] },
    }, 'private-revision-01', '2026-03-03T10:00:00.000Z');
    if (edit.status !== 'ready') throw new Error(edit.message);
    const changed = [edit.revision];
    const editedView = resolveWorkoutLogHistory(logs, changed).byLog.get(original.id)!;
    const undo = prepareWorkoutLogRevision(editedView, {
      kind: 'undo', logId: original.id, expectedHeadId: edit.revision.id,
    }, 'private-undo-01', '2026-03-03T10:01:00.000Z');
    if (undo.status !== 'ready') throw new Error(undo.message);
    const fetcher = vi.fn<typeof fetch>();
    for (const current of [
      { ...input, selectedIds: ['effort'] },
      { ...input, report: report('this-month') },
      { ...input, report: report('last-month', '2026-03-04') },
      { ...input, report: report('last-month', localDay, changed) },
      { ...input, report: report('last-month', localDay, [...changed, undo.revision]) },
    ]) {
      const preview = prepareAIWorkoutPeriodRequest(input, settings);
      expect(aiRequestWorkoutError(preview, undefined, undefined, () => current)).toContain('已变化');
      await expect(sendAIRequest(preview, {
        getSettings: () => settings, getWorkoutPeriod: () => current,
      }, { fetchImpl: fetcher })).rejects.toThrow('已变化');
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each(['revoke', 'credential', 'changed-selection', 'new-window'] as const)('等待时失效 %s，中止且不使用晚回包', async (change) => {
    const input = selection();
    let current = input;
    let live = { ...settings, credentialRevision: 1 };
    let notify!: () => void;
    let finish!: (value: Response) => void;
    const fetcher = vi.fn<typeof fetch>(() => new Promise((resolve) => { finish = resolve; }));
    const stop = vi.fn();
    const authority: AIRequestAuthority = {
      getSettings: () => live, getWorkoutPeriod: () => current, subscribe: (listener) => { notify = listener; return stop; },
    };
    const sending = sendAIRequest(prepareAIWorkoutPeriodRequest(input, live), authority, { fetchImpl: fetcher });
    if (change === 'revoke') live = { ...live, sceneConsent: { analysis: false } };
    if (change === 'credential') live = { ...live, credentialRevision: 2 };
    if (change === 'changed-selection') current = { ...input, selectedIds: ['effort'] };
    if (change === 'new-window') current = { ...input, report: report('this-month') };
    notify();
    expect(fetcher.mock.calls[0]![1]!.signal?.aborted).toBe(true);
    await expect(sending).rejects.toMatchObject({ name: 'AbortError' });
    finish(mockResponse({ explanations: [readFrequency] }));
    expect(stop).toHaveBeenCalledOnce();
  });

  it('回包时仍复验本地日期，防止没有订阅事件的过期解释', async () => {
    const input = selection();
    let current = input;
    const fetcher = vi.fn<typeof fetch>(async () => {
      current = { ...input, report: report('last-month', '2026-03-04') };
      return mockResponse({ explanations: [readFrequency] });
    });
    await expect(sendAIRequest(prepareAIWorkoutPeriodRequest(input, settings), {
      getSettings: () => settings, getWorkoutPeriod: () => current,
    }, { fetchImpl: fetcher })).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('离线后需重新预览，超时会中止且错误不删除本机报告', async () => {
    const input = selection();
    const authority = { getSettings: () => settings, getWorkoutPeriod: () => input };
    const fetcher = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(mockResponse({ explanations: [readFrequency] }));
    const preview = prepareAIWorkoutPeriodRequest(input, settings);
    await expect(sendAIRequest(preview, authority, { fetchImpl: fetcher })).rejects.toThrow('检查网络后重试');
    await expect(sendAIRequest(preview, authority, { fetchImpl: fetcher })).rejects.toThrow('已取消或使用');
    await expect(sendAIRequest(prepareAIWorkoutPeriodRequest(input, settings), authority, { fetchImpl: fetcher }))
      .resolves.toMatchObject({ interpretations: [{ factId: 'training' }] });
    expect(fetcher).toHaveBeenCalledTimes(2);
    vi.useFakeTimers();
    try {
      const stalled = vi.fn<typeof fetch>(() => new Promise(() => {}));
      const task = sendAIRequest(prepareAIWorkoutPeriodRequest(input, settings), authority, { fetchImpl: stalled });
      const expired = expect(task).rejects.toThrow('超时');
      await vi.advanceTimersByTimeAsync(60_000);
      await expired;
      expect(stalled.mock.calls[0]![1]!.signal?.aborted).toBe(true);
      expect(input.report.current.logCount).toBe(24);
    } finally {
      vi.useRealTimers();
    }
  });
});
