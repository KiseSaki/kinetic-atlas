import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exerciseById, getExerciseSourceConflict } from '@/data';
import {
  AI_PLAN_CHANGE_MARKER, AI_PLAN_CHANGE_PURPOSE_LIMIT, DEFAULT_AI_PLAN_CHANGE_PURPOSE,
  aiPlanChangeLockKey, aiPlanChangeRequestData, buildAIPlanChangeIntent, isAIPlanChangeCurrent, reviewAIPlanChanges, validateAIPlanChangeReply,
  formatAIPlanPrescription, type AIPlanChangeIntent,
} from '@/services/ai-plan-change-service';
import { buildAIContext, prepareAIRequest, sendAIRequest } from '@/services/ai-service';
import { exerciseCatalog } from '@/services/custom-exercise-service';
import { migratePersistedState, USER_STATE_VERSION } from '@/stores/user-persistence';
import { useUserStore } from '@/stores/user-store';
import type { AISettings } from '@/types/ai';
import { makePartialWorkoutLog } from './fixtures/correctness-baseline';
import { adjustmentProfile, makeAdjustmentPlan } from './fixtures/training-adjustment';

const disk = new Map<string, string>();
let rejectWrite = false;
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => disk.get(key) ?? null,
    setItem: async (key: string, raw: string) => {
      if (rejectWrite) { rejectWrite = false; throw new Error('模拟写盘失败'); }
      disk.set(key, raw);
    },
    removeItem: async (key: string) => { disk.delete(key); },
  },
}));

const key = 'kinetic-atlas-user-v1';
const settings: AISettings = { enabled: true, consentAccepted: false, apiKey: 'sk-test', selectedModelId: 'deepseek-fake', sceneConsent: { plan: true } };
const recommendation = { kind: 'prescription', session: 's1', row: 's1-r2', prescription: { sets: 3, repMin: 10, repMax: 12 }, reason: '调整后续训练量。' };
const history = makePartialWorkoutLog();
const get = useUserStore.getState;

function currentIntent(locked: readonly string[] = [aiPlanChangeLockKey('private-session-id', 'private-locked-row')]) {
  return buildAIPlanChangeIntent(get().plans[0]!, get().profile, get().activeWorkout, locked)!;
}

function payload(intent: AIPlanChangeIntent) {
  return JSON.parse(aiPlanChangeRequestData(intent)!.json) as {
    targetPlan: string; baseVersion: string;
    sessions: { rows: { locked: boolean; exercise?: { id: string; notice?: string }; replacements: { id: string }[] }[]; additions: { id: string }[] }[];
  };
}

function modelReply(intent: AIPlanChangeIntent, changes: unknown[] = [recommendation], overrides = {}) {
  const { targetPlan, baseVersion } = payload(intent);
  return JSON.stringify({ targetPlan, baseVersion, changes, ...overrides });
}

beforeEach(async () => {
  rejectWrite = false;
  const plan = makeAdjustmentPlan();
  disk.set(key, JSON.stringify({ version: USER_STATE_VERSION, state: {
    ...migratePersistedState({}), plans: [plan], profile: adjustmentProfile, workoutLogs: [history], activePlanId: plan.id,
  } }));
  await useUserStore.persist.rehydrate();
});

describe('受约束的计划变更建议', () => {
  it('计划变化与发送范围一致区分默认、零休息和计时，不展示缺失次数', () => {
    expect(formatAIPlanPrescription({ sets: 2, repMin: 8, repMax: 12 })).toBe('2 组 × 8–12 次，默认休息 90 秒');
    expect(formatAIPlanPrescription({ sets: 2, durationSeconds: 24, restSeconds: 0 })).toBe('2 组 × 24 秒，无组间休息');
    expect(formatAIPlanPrescription({ sets: 1, repMin: 9, restSeconds: 20 })).toBe('1 组 × 9 次，休息 20 秒');
  });

  it('变更目的留空时明确使用默认值，过长则拒绝整次预览', () => {
    const plan = get().plans[0]!;
    const build = (purpose: string, sessionIds = [plan.sessions[2]!.id]) =>
      buildAIPlanChangeIntent(plan, get().profile, null, [], undefined, { purpose, sessionIds });
    expect(aiPlanChangeRequestData(build('  ')!)?.purpose).toBe(DEFAULT_AI_PLAN_CHANGE_PURPOSE);
    const atLimit = '💪'.repeat(AI_PLAN_CHANGE_PURPOSE_LIMIT);
    expect(aiPlanChangeRequestData(build(atLimit)!)?.purpose).toBe(atLimit);
    expect(build(atLimit + '一')).toBeNull();
    expect(build('有效目的', [])).toBeNull();
    expect(build('有效目的', [plan.sessions[2]!.id, '过期练次'])).toBeNull();
  });

  it('只发送第三练的原编号、目的、锁定和候选，确认选中变更只写第三练', async () => {
    const source = get().plans[0]!;
    const third = { ...source.sessions[2]!, name: '本机第三练私有名称', exercises: source.sessions[0]!.exercises };
    const plan = { ...source, sessions: [...source.sessions.slice(0, 2), third] };
    await useUserStore.setState({ plans: [plan] });
    const purpose = '只缩短第三练，保留原动作。';
    const intent = buildAIPlanChangeIntent(plan, get().profile, null, [aiPlanChangeLockKey(third.id, third.exercises[0]!.id)], undefined, {
      purpose, sessionIds: [third.id],
    })!;
    const scope = aiPlanChangeRequestData(intent)!;
    expect(scope).toMatchObject({ purpose, sessions: 1, lockedRows: 1, units: [{ key: 's3', number: 3,
      rows: [{ key: 's3-r1', locked: true, replacements: [] }, { key: 's3-r2', locked: false }, { key: 's3-r3', locked: false }],
    }] });
    expect(JSON.parse(scope.json)).toMatchObject({ purpose, sessions: scope.units });
    for (const text of ['本机第三练私有名称', '私人处方备注', 'private-']) expect(scope.json).not.toContain(text);
    for (const [session, row] of [['s1', 's1-r2'], ['s2', 's2-r1'], ['s3', 's3-r1']]) {
      expect(validateAIPlanChangeReply(intent, modelReply(intent, [{ ...recommendation, session, row }]))).toBeNull();
    }

    expect(() => Object.assign(scope.units[0]!.rows[0]!, { locked: false })).toThrow(TypeError);
    expect(() => Object.assign(scope.units[0]!, { additions: [{ id: '0651' }] })).toThrow(TypeError);
    expect(validateAIPlanChangeReply(intent, modelReply(intent, [{ ...recommendation, session: 's3', row: 's3-r1' }]))).toBeNull();
    expect(validateAIPlanChangeReply(intent, modelReply(intent, [{ kind: 'add', session: 's3', exerciseId: '0651', reason: '未提供的动作。' }]))).toBeNull();

    const request = prepareAIRequest({ scenario: 'plan', context: buildAIContext(get().profile, null, [], []), planChange: intent }, settings);
    const fetchImpl = vi.fn(async (..._args: Parameters<typeof fetch>) => new Response(JSON.stringify({ choices: [{ message: {
      content: modelReply(intent, [{ ...recommendation, session: 's3', row: 's3-r2' }]),
    } }] })));
    const response = await sendAIRequest(request, {
      getSettings: () => settings,
      isPlanChangeCurrent: (candidate) => isAIPlanChangeCurrent(candidate, get().plans, get().profile, get().activeWorkout),
    }, { fetchImpl });
    const sent = JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body)) as { messages: { role: string; content: string }[] };
    expect(sent.messages.find(({ role }) => role === 'user')?.content).toBe(`${AI_PLAN_CHANGE_MARKER}\n${scope.json}`);
    if (response.scenario !== 'plan' || response.mode !== 'change') throw new Error('预期计划变更。');
    expect(response.proposal.changes[0]).toMatchObject({ sessionNumber: 3, sessionName: third.name });
    expect(get().plans[0]).toBe(plan);
    expect(reviewAIPlanChanges(response.proposal, ['c1'])).toMatchObject({ status: 'ready', preview: { changes: { changedSessions: [third.id] } } });
    expect(get().plans[0]).toBe(plan);
    await expect(get().saveAIPlanChanges(response.proposal, [], false)).resolves.toMatchObject({ status: 'blocked' });
    expect(get().plans[0]).toBe(plan);
    await expect(get().saveAIPlanChanges(response.proposal, ['c1'], false)).resolves.toMatchObject({ status: 'saved' });
    expect(get().plans[0]?.sessions.slice(0, 2)).toEqual(source.sessions.slice(0, 2));
    expect(get().plans[0]?.sessions[2]?.exercises[1]?.prescription).toMatchObject(recommendation.prescription);
  });

  it('只从当前版本和精确候选构建逐项差异，复制、历史和备注不发送给模型', () => {
    const intent = currentIntent();
    const allowed = payload(intent);
    expect(allowed.sessions[0]?.rows[0]?.locked).toBe(true);
    const alternative = allowed.sessions[0]?.rows[1]?.replacements[0]?.id;
    const addition = allowed.sessions[1]?.additions[0]?.id;
    expect(alternative && addition).toBeTruthy();
    const response = modelReply(intent, [
      { kind: 'replace', session: 's1', row: 's1-r2', exerciseId: alternative, reason: '同目标和模式。' },
      { kind: 'move', session: 's1', row: 's1-r3', toIndex: 1, reason: '调整动作顺序。' },
      { kind: 'add', session: 's2', exerciseId: addition, reason: '增加可用动作。' },
      { kind: 'remove', session: 's1', row: 's1-r3', reason: '缩短训练。' },
    ]);
    expect(validateAIPlanChangeReply(intent, response)).toBeNull();
    const accepted = validateAIPlanChangeReply(intent, modelReply(intent, [
      recommendation,
      { kind: 'move', session: 's1', row: 's1-r3', toIndex: 1, reason: '调整动作顺序。' },
      { kind: 'add', session: 's2', exerciseId: addition, reason: '增加可用动作。' },
    ]))!;
    expect(accepted.changes.map(({ title }) => title)).toEqual(['调整组次', '调整顺序', '添加动作']);
    const reviewed = reviewAIPlanChanges(accepted, ['c1', 'c3']);
    expect(reviewed).toMatchObject({ status: 'ready', preview: { plan: {
      currentSessionIndex: 0, cycleNumber: 2, sessions: [
        { exercises: [{ exerciseId: '0289' }, { prescription: { sets: 3, repMin: 10, repMax: 12 } }, { exerciseId: '0287' }] },
        { exercises: [{ exerciseId: '0289' }, { exerciseId: addition }] },
        expect.anything(),
      ],
    } } });
    const raw = aiPlanChangeRequestData(intent)!.json;
    for (const text of ['私人', 'private-', history.id]) expect(raw).not.toContain(text);
    const removeProposal = validateAIPlanChangeReply(intent, modelReply(intent, [
      { kind: 'remove', session: 's1', row: 's1-r3', reason: '动作顺序保留。' },
    ]));
    expect(removeProposal?.changes[0]).toMatchObject({ title: '移除动作' });
  });

  it('按每练可核对的原动作部位筛增项，排除资料冲突和跨练使用', () => {
    const plan = makeAdjustmentPlan();
    const squat = { ...plan.sessions[0]!.exercises[0]!, exerciseId: '1760' };
    const press = { ...plan.sessions[0]!.exercises[1]!, exerciseId: '0289' };
    plan.sessions[0]!.exercises = [squat];
    plan.sessions[1]!.exercises = [squat, press];
    const privateArm = {
      id: 'custom-private-arm', chineseName: '私人上臂动作', exerciseType: 'isolation', muscleId: 'triceps',
      equipment: 'dumbbell', laterality: 'bilateral', createdAt: plan.createdAt, updatedAt: plan.updatedAt,
    } as const;
    plan.sessions[2]!.exercises = [{ ...squat, exerciseId: '0291' }, { ...press, exerciseId: privateArm.id }];
    const intent = buildAIPlanChangeIntent(plan, adjustmentProfile, null, [], exerciseCatalog([privateArm]))!;
    const [legs, mixed, uncertain] = payload(intent).sessions;
    const parts = (entries: { id: string }[]) => new Set(entries.map(({ id }) => exerciseById.get(id)?.bodyPart));
    expect(parts(legs!.additions)).toEqual(new Set(['upper legs']));
    expect(parts(mixed!.additions)).toEqual(new Set(['upper legs', 'chest']));
    expect(uncertain?.additions).toEqual([]);
    expect(uncertain?.rows[0]?.exercise).toMatchObject({ id: '0291', notice: expect.stringContaining('资料') });
    expect(uncertain?.rows[1]).toMatchObject({ locked: true, replacements: [] });
    expect(aiPlanChangeRequestData(intent)!.json).not.toContain(privateArm.chineseName);
    expect(aiPlanChangeRequestData(intent)!.json).not.toContain(privateArm.id);
    const offered = [legs!, mixed!, uncertain!].flatMap(({ additions, rows }) => [...additions, ...rows.flatMap(({ replacements }) => replacements)]);
    expect(offered.every(({ id }) => !getExerciseSourceConflict(id))).toBe(true);
    for (const [session, exerciseId] of [['s1', '0291'], ['s3', legs!.additions[0]!.id]]) {
      expect(validateAIPlanChangeReply(intent, modelReply(intent, [{ kind: 'add', session, exerciseId, reason: '尝试越过本练候选。' }]))).toBeNull();
    }
  });

  it('推拉腿按主练目标和动作模式筛选，推练不混屈肘，拉练不混伸肘，深蹲不混转体', () => {
    const plan = makeAdjustmentPlan();
    const sample = plan.sessions[0]!.exercises[0]!;
    for (const [index, ids] of [['0340', '0404', '0351'], ['0651', '1328', '0294'], ['0413']].entries()) {
      plan.sessions[index]!.exercises = ids.map((exerciseId, order) => ({ ...sample, id: `row-${order + 1}`, exerciseId, order }));
    }
    const profile = { ...adjustmentProfile, availableEquipment: [...adjustmentProfile.availableEquipment, 'body weight'] };
    const intent = buildAIPlanChangeIntent(plan, profile, null, [])!;
    const [push, pull, legs] = payload(intent).sessions.map(({ additions }) => additions.map(({ id }) => exerciseById.get(id)!));
    expect(new Set(push?.map(({ target }) => target))).toEqual(new Set(['pectorals', 'triceps']));
    expect(new Set(pull?.map(({ target }) => target))).toEqual(new Set(['lats', 'biceps']));
    expect(new Set(legs?.map(({ target }) => target))).toEqual(new Set(['glutes']));
    expect(legs?.every(({ movementPatterns }) => movementPatterns.includes('蹲'))).toBe(true);
    for (const [session, exerciseId] of [['s1', '0294'], ['s2', '0351'], ['s3', '3639']]) {
      expect(validateAIPlanChangeReply(intent, modelReply(intent, [{ kind: 'add', session, exerciseId, reason: '尝试混入本练。' }]))).toBeNull();
    }
  });

  it('拒绝旧版本、跨计划、锁定行、非法数值、未知动作和清空单元', () => {
    const intent = currentIntent();
    for (const reply of [
      modelReply(intent, [], { baseVersion: '旧版本' }), modelReply(intent, [], { targetPlan: '另一个计划' }),
      modelReply(intent, [{ ...recommendation, row: 's1-r1' }]),
      modelReply(intent, [{ ...recommendation, prescription: { sets: 0 } }]),
      modelReply(intent, [{ ...recommendation, prescription: { repMin: 100, repMax: 10 } }]),
      modelReply(intent, [{ kind: 'replace', session: 's1', row: 's1-r2', exerciseId: '脚本提示', reason: '未知来源' }]),
      modelReply(intent, [{ kind: 'remove', session: 's2', row: 's2-r1', reason: '清空不允许' }]),
      modelReply(intent, [{ kind: 'archive', session: 's1', reason: '越权' }]),
    ]) expect(validateAIPlanChangeReply(intent, reply)).toBeNull();
  });

  it('模拟响应不写入，用户编辑后旧建议被拒；重复明确应用只写一次，保留历史与指针', async () => {
    const initial = get().plans[0]!;
    const intent = currentIntent();
    const preview = prepareAIRequest({ scenario: 'plan', context: buildAIContext(get().profile, null, [], []), planChange: intent }, settings);
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: modelReply(intent) } }] })));
    const response = await sendAIRequest(preview, {
      getSettings: () => settings,
      isPlanChangeCurrent: (candidate) => isAIPlanChangeCurrent(candidate, get().plans, get().profile, get().activeWorkout),
    }, { fetchImpl });
    expect(get().plans[0]).toBe(initial);
    expect(fetchImpl).toHaveBeenCalledOnce();
    if (response.scenario !== 'plan' || response.mode !== 'change') throw new Error('预期计划变更。');
    await useUserStore.setState({ plans: [{ ...initial, name: '用户重新编辑', currentSessionIndex: 1 }] });
    await expect(get().saveAIPlanChanges(response.proposal, ['c1'], false)).resolves.toMatchObject({ status: 'blocked' });
    const latest = currentIntent();
    const proposal = validateAIPlanChangeReply(latest, modelReply(latest))!;
    const saved = get().saveAIPlanChanges(proposal, ['c1'], false);
    expect(get().saveAIPlanChanges(proposal, ['c1'], false)).toBe(saved);
    await expect(saved).resolves.toMatchObject({ status: 'saved', plan: { name: '用户重新编辑', currentSessionIndex: 1, cycleNumber: 2 } });
    expect(get().plans).toHaveLength(1);
    expect(get().workoutLogs).toEqual([history]);
  });

  it('已开练单元锁定，另存副本保持草稿与原计划，失败可重试并且只创建一份', async () => {
    const original = get().plans[0]!;
    expect(get().startWorkout(original.id)).toMatchObject({ status: 'started' });
    const live = get().activeWorkout;
    const intent = currentIntent([]);
    expect(payload(intent).sessions[0]?.rows.every(({ locked }) => locked)).toBe(true);
    const change = { ...recommendation, session: 's2', row: 's2-r1' };
    const proposal = validateAIPlanChangeReply(intent, modelReply(intent, [change]))!;
    await expect(get().saveAIPlanChanges(proposal, [], true)).resolves.toMatchObject({ status: 'blocked' });
    rejectWrite = true;
    await expect(get().saveAIPlanChanges(proposal, ['c1'], true)).resolves.toMatchObject({ status: 'blocked' });
    expect(get().plans).toEqual([original]);
    const saved = await get().saveAIPlanChanges(proposal, ['c1'], true);
    expect(saved).toMatchObject({ status: 'saved', plan: { cycleNumber: 1, currentSessionIndex: 0 } });
    expect(get().activeWorkout).toBe(live);
    expect(get().activePlanId).toBe(original.id);
    expect(get().plans[0]).toBe(original);
    expect(get().plans[1]?.sessions[0]?.exercises[0]?.id).not.toBe(original.sessions[0]?.exercises[0]?.id);
    expect(get().workoutLogs).toEqual([history]);
  });
});
