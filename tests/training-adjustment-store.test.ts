import { beforeEach, describe, expect, it, vi } from 'vitest';
import { aiRequestIntentError, buildAIContext, prepareAIRequest, sendAIRequest } from '@/services/ai-service';
import { parseBackup } from '@/services/backup-service';
import { workoutSetId } from '@/services/training-cycle-service';
import {
  buildOriginalTrainingAdjustment, buildTrainingAdjustment, chooseTrainingAdjustmentExercise, selectTrainingAdjustmentSuggestions,
  trainingAdjustmentModelInput, trainingAdjustmentSuggestions,
} from '@/services/training-adjustment-service';
import { mergeTrainingAdjustmentIntent, parseTrainingAdjustmentIntent } from '@/services/training-adjustment-intent';
import { localWorkoutAssistant } from '@/services/workout-assistant-service';
import { createWorkoutTargetSnapshot } from '@/services/workout-goal-service';
import { assessWorkoutTarget, draftWorkoutTargetBasis } from '@/services/workout-target-service';
import type { PlanTemplate } from '@/services/template-service';
import { useTrainingVenueStore, type TrainingVenue } from '@/stores/training-venue-store';
import { migratePersistedState, USER_STATE_VERSION } from '@/stores/user-persistence';
import { isTrainingAdjustmentCurrent, useUserStore } from '@/stores/user-store';
import { selectWorkoutTargetRule, useWorkoutTargetRules } from '@/stores/workout-target-rules';
import type { PlanWorkoutLog, TrainingPlan } from '@/types/training';
import { makePartialWorkoutLog } from './fixtures/correctness-baseline';
import { makeAdjustmentPlan } from './fixtures/training-adjustment';

const storage = new Map<string, string>();
let rejectNextWrite = false;
let nextWrite: (() => Promise<void>) | undefined;
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, raw: string) => {
      if (rejectNextWrite) {
        rejectNextWrite = false;
        throw new Error('模拟写入失败');
      }
      const pause = nextWrite;
      nextWrite = undefined;
      if (pause) await pause();
      storage.set(key, raw);
    },
    removeItem: async (key: string) => { storage.delete(key); },
  },
}));

const storeKey = 'kinetic-atlas-user-v1';
const now = '2026-03-01T10:00:00.000Z';
const plan: TrainingPlan = {
  id: 'original-plan', name: '合成训练', splitCount: 3, currentSessionIndex: 2, cycleNumber: 3, createdAt: now, updatedAt: now,
  sessions: Array.from({ length: 3 }, (_, index) => ({
    id: `unit-${index}`, name: `第 ${index + 1} 练`, order: index,
    supersets: [{ exerciseIds: [`main-${index}`, `replace-${index}`], restSeconds: 45 }],
    exercises: [
      { id: `main-${index}`, exerciseId: '0289', order: 0, prescription: { sets: 2, repMin: 8, repMax: 10, restSeconds: 60 } },
      { id: `replace-${index}`, exerciseId: '0025', order: 1, prescription: { sets: 2, repMin: 8, repMax: 10, restSeconds: 60 } },
      { id: `omit-${index}`, exerciseId: '0032', order: 2, prescription: { sets: 12, repMin: 12, repMax: 15, restSeconds: 120 } },
    ],
  })),
};
const template: PlanTemplate = {
  id: 'fixture-template', name: '合成模板', description: '用于测试的完整模板', kind: 'full-body', splitCount: 3, goals: ['hypertrophy'],
  sessions: Array.from({ length: 3 }, (_, index) => ({ name: `第 ${index + 1} 练`, slots: [{
    label: '合成主项', prescription: { sets: 2, repMin: 8, repMax: 10 },
    requirements: [{ target: 'pectorals', exerciseTypes: ['compound'], movementPatterns: ['水平推'] }],
  }] })),
};

function current() { return useUserStore.getState(); }

const venues = useTrainingVenueStore.getState;
const company = {
  name: '测试专用场地青柠十七楼', location: 'gym', equipment: ['body weight', 'dumbbell'], facilities: { available: ['bench'] }, minutes: 45,
} as const;

async function saveCompany() {
  await venues().load();
  const saved = await venues().save(company);
  if (saved.status !== 'saved') throw new Error(saved.message);
  return saved.venue;
}

function previewAt(venue: TrainingVenue) {
  return buildTrainingAdjustment({
    scope: 'session', plan: current().plans[0]!, profile: current().profile, venue,
    location: venue.location, equipment: venue.equipment, minutes: 15, facilities: { unavailable: ['bench'] },
  });
}

async function usePushPlan() {
  const active = makeAdjustmentPlan([{
    id: 'push', order: 0, exerciseId: '0662', prescription: { sets: 2, repMin: 8, repMax: 10 },
  }]);
  await useUserStore.setState({ plans: [active], activePlanId: active.id });
}

function previewSession() {
  return buildTrainingAdjustment({
    scope: 'session', plan: current().plans[0]!, profile: current().profile,
    minutes: 30, equipment: ['dumbbell'], lockedRowIds: ['main-2'],
  });
}

function previewTemplate() {
  return buildTrainingAdjustment({ scope: 'template', template, profile: current().profile, minutes: 30, equipment: ['dumbbell'] });
}

async function sendManualChoice(scope: 'session' | 'template', venue?: TrainingVenue) {
  const active = makeAdjustmentPlan([{
    id: 'press', order: 0, exerciseId: '0025', prescription: { sets: 2, repMin: 8, repMax: 10, restSeconds: 60 },
  }]);
  await useUserStore.setState({
    plans: [active], activePlanId: active.id,
    aiSettings: { ...current().aiSettings, enabled: true, sceneConsent: { plan: true }, apiKey: 'sk-test', selectedModelId: 'deepseek-fixture' },
  });
  const origin = buildTrainingAdjustment({
    scope, profile: current().profile, location: 'gym', equipment: ['body weight', 'barbell', 'dumbbell'], minutes: 30,
    ...(venue ? { venue } : {}), ...(scope === 'session' ? { plan: active } : { template }),
  });
  const first = origin.sessions[0]!.rows[0]!;
  const manualId = scope === 'session' ? '0289' : first.alternatives.find(({ id }) => id !== first.exerciseId)!.id;
  const base = chooseTrainingAdjustmentExercise(origin, first.slotId, manualId);
  expect(base.sessions[0]!.rows[0]!.exerciseId).toBe(manualId);
  const sent = prepareAIRequest({ scenario: 'plan', context: buildAIContext(current().profile, null, [], []), adjustment: base }, current().aiSettings);
  const candidates = trainingAdjustmentModelInput(base)!.sessions;
  expect(candidates[0]![0]!.selectedId).toBe(manualId);
  const slots = candidates.slice(0, 2).map(([item]) => {
    const candidate = item!.candidates.find(({ id }) => id !== item!.selectedId && id !== first.exerciseId)!;
    return { slotId: item!.slotId, exerciseIds: [candidate.id] };
  });
  const reply = () => new Response(JSON.stringify({ choices: [{ message: {
    content: JSON.stringify({ slots, explanation: '模拟建议理由不落盘' }),
  } }] }));
  const authority = {
    getSettings: () => current().aiSettings, isTrainingAdjustmentCurrent,
    subscribe(listener: () => void) {
      const stopUser = useUserStore.subscribe(listener);
      const stopVenue = useTrainingVenueStore.subscribe(listener);
      return () => { stopUser(); stopVenue(); };
    },
  };
  return { active, base, sent, manualId, slots, authority, reply };
}

function stored() { return JSON.parse(storage.get(storeKey)!).state; }

function holdNextWrite() {
  let report: () => void = () => undefined;
  let release: () => void = () => undefined;
  const entered = new Promise<void>((resolve) => { report = resolve; });
  const paused = new Promise<void>((resolve) => { release = resolve; });
  nextWrite = () => { report(); return paused; };
  return { entered, release };
}

beforeEach(async () => {
  storage.clear();
  useTrainingVenueStore.setState(useTrainingVenueStore.getInitialState(), true);
  rejectNextWrite = false;
  nextWrite = undefined;
  const defaults = migratePersistedState({});
  storage.set(storeKey, JSON.stringify({ version: USER_STATE_VERSION, state: {
    ...defaults, plans: [plan], activePlanId: plan.id, profile: { ...defaults.profile, availableEquipment: ['dumbbell'] },
  } }));
  await useUserStore.persist.rehydrate();
});

describe('训练调整的写入边界', () => {
  it('原计划只在核对并确认后建稿，缺器械和超时均不偷偷替换或减组，写失败仍可重试', async () => {
    const basePlan = current().plans[0]!;
    const original = basePlan.sessions[basePlan.currentSessionIndex]!;
    const conditions = { location: 'gym', equipment: ['dumbbell', 'barbell', 'body weight'], facilities: { available: ['bench', 'rack'] } } as const;
    const input = { ...conditions, plan: basePlan, profile: current().profile };
    const before = storage.get(storeKey);
    const missing = buildOriginalTrainingAdjustment({ ...input, equipment: ['dumbbell'] });
    expect(missing.canApply).toBe(false);
    expect(missing.sessions[0]?.omittedRows.some(({ originalExerciseId }) => originalExerciseId === '0025')).toBe(true);
    const limited = buildOriginalTrainingAdjustment({ ...input, availableMinutes: 1 });
    expect(limited.canApply).toBe(false);
    await expect(current().startAdjustedWorkout(limited)).resolves.toMatchObject({ status: 'blocked' });
    const preview = buildOriginalTrainingAdjustment(input);
    expect(preview.canApply).toBe(true);
    expect(preview.sessions[0]?.rows.map(({ sourceRowId, exerciseId, prescription }) => ({ sourceRowId, exerciseId, prescription })))
      .toEqual(original.exercises.map(({ id, exerciseId, prescription }) => ({ sourceRowId: id, exerciseId, prescription })));
    expect(current().activeWorkout).toBeNull();
    expect(storage.get(storeKey)).toBe(before);
    rejectNextWrite = true;
    await expect(current().startAdjustedWorkout(preview)).resolves.toMatchObject({ status: 'blocked' });
    expect(storage.get(storeKey)).toBe(before);
    expect(current().activeWorkout).toBeNull();
    await expect(current().startAdjustedWorkout(preview)).resolves.toMatchObject({ status: 'started' });
    expect(current().activeWorkout).toMatchObject({ source: 'plan', planSessionId: original.id, conditions, supersets: original.supersets });
    expect(current().plans[0]).toBe(basePlan);
  });

  it('带入前核对原计划、轮次和来源写入状态，失败不改输入，成功只改当前组', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) });
    const rule = { enabled: true, incrementKg: 2.5, repMin: 8, repMax: 10 };
    const row = { id: 'press', order: 0, exerciseId: '0025', prescription: { sets: 4, repMin: 8, repMax: 10 } };
    const active = makeAdjustmentPlan([row]);
    const session = active.sessions[0]!;
    const old = { draftId: 'prior', exerciseInstanceId: 'prior-press' };
    const completedAt = '2026-02-27T10:30:00Z';
    const previous: PlanWorkoutLog = {
      ...makePartialWorkoutLog(), sourceDraftId: old.draftId, localDate: '2026-02-27', startedAt: '2026-02-27T10:00:00Z', completedAt,
      planId: active.id, planSessionId: session.id, sessionOrderSnapshot: session.order, targetSnapshot: createWorkoutTargetSnapshot(active, session)!,
      exercises: [{
        planExerciseId: row.id, exerciseId: row.exerciseId, exerciseInstanceId: old.exerciseInstanceId,
        chineseNameSnapshot: '杠铃卧推', englishNameSnapshot: 'Press', plannedSetCount: 4, completed: true, setModel: 'confirmed',
        sets: Array.from({ length: 4 }, (_, index) => ({
          id: workoutSetId(old, index), type: 'working', reps: 10, weightKg: 60, confirmedAt: completedAt,
        })),
      }],
    };
    try {
      await useUserStore.setState({ plans: [active], activePlanId: active.id, workoutLogs: [previous] });
      expect(current().startWorkout(active.id).status).toBe('started');
      const draft = current().activeWorkout!;
      const item = draft.exercises[0]!;
      const scope = { draftId: draft.id, exerciseInstanceId: item.exerciseInstanceId, setId: item.sets[0]!.id };
      const basis = draftWorkoutTargetBasis(draft, item, scope.setId)!;
      expect(useWorkoutTargetRules.getState().setRule(basis, rule).status).toBe('saved');
      const result = assessWorkoutTarget(current().workoutLogs, basis, selectWorkoutTargetRule(useWorkoutTargetRules.getState(), basis), { now });
      expect(result.status).toBe('ready');
      const apply = () => current().applyWorkoutTargetReference(scope, result.reference!);
      const edited = { ...row, prescription: { ...row.prescription, repMax: 12 } };
      for (const changed of [{ ...active, cycleNumber: active.cycleNumber + 1 }, { ...active, currentSessionIndex: 1 },
        { ...active, archivedAt: now }, makeAdjustmentPlan([edited]), makeAdjustmentPlan([{ ...row, id: 'recreated' }])]) {
        await useUserStore.setState({ plans: [changed] });
        expect(apply().status).toBe('blocked');
      }
      await useUserStore.setState({ plans: [active], pendingWorkoutLogRevisionId: 'in-progress' });
      expect(apply().status).toBe('blocked');
      await useUserStore.setState({ pendingWorkoutLogRevisionId: null, workoutLogs: [previous, { ...previous }] });
      expect(apply().status).toBe('blocked');
      expect(current().activeWorkout).toBe(draft);
      await useUserStore.setState({ workoutLogs: [previous] });
      expect(apply().status).toBe('changed');
      const after = current().activeWorkout!.exercises[0]!;
      expect(after.sets[0]).toMatchObject({ weightKg: 62.5, reps: 8 });
      expect(after.sets[0]?.confirmedAt).toBeUndefined();
      expect(after.sets.slice(1)).toEqual(item.sets.slice(1));
      expect(current().plans[0]).toBe(active);
      expect(current().workoutLogs[0]).toBe(previous);
    } finally {
      useWorkoutTargetRules.setState({ rules: {} });
      vi.useRealTimers();
    }
  });

  it.each(['session', 'template'] as const)('仅最终确认才写入，失败重试与重复点击保留同一组选项 · %s', async (scope) => {
    const { active, base, sent, manualId, slots, authority, reply } = await sendManualChoice(scope);
    const before = storage.get(storeKey);
    const result = await sendAIRequest(sent, authority, { fetchImpl: async () => reply() });
    if (result.scenario !== 'plan' || result.mode !== 'adjustment') throw new Error('没有收到候选建议');
    expect(result.base).toBe(base);
    expect(result.base.sessions[0]!.rows[0]!.exerciseId).toBe(manualId);
    const suggestions = trainingAdjustmentSuggestions(base, result.preview)!;
    expect(suggestions).toHaveLength(slots.length);
    expect(suggestions[0]).toMatchObject({ before: { exerciseId: manualId }, after: { exerciseId: slots[0]!.exerciseIds[0] } });
    // 模型原回包只有比较权限，必须在同一份手选结果上明确勾选。
    const direct = scope === 'session' ? current().startAdjustedWorkout(result.preview)
      : current().saveAdjustedPlan(result.preview, '未经确认的回包');
    expect(await direct).toMatchObject({ status: 'blocked' });
    const chosen = selectTrainingAdjustmentSuggestions(base, result.preview, [suggestions[0]!.slotId]);
    const reset = selectTrainingAdjustmentSuggestions(base, result.preview, []);
    if (chosen.status !== 'ready' || reset.status !== 'ready') throw new Error('无法选择或撤销建议');
    expect(reset.preview).toBe(base);
    const final = chosen.preview;
    const chosenId = slots[0]!.exerciseIds[0]!;
    expect(final.sessions[0]!.rows[0]).toMatchObject({ exerciseId: chosenId, prescription: base.sessions[0]!.rows[0]!.prescription });
    expect(final.sessions.slice(1)).toEqual(base.sessions.slice(1));
    expect(storage.get(storeKey)).toBe(before);
    expect(current().activeWorkout).toBeNull();
    expect(current().plans).toEqual([active]);
    const confirm = () => scope === 'session' ? current().startAdjustedWorkout(final) : current().saveAdjustedPlan(final, '确认另存');
    rejectNextWrite = true;
    expect(await confirm()).toMatchObject({ status: 'blocked', message: expect.stringContaining('尚未保存') });
    expect(stored()).toMatchObject({ activeWorkout: null, plans: [active] });
    const retry = confirm();
    expect(confirm()).toBe(retry);
    const saved = await retry;
    expect(saved.status).toBe(scope === 'session' ? 'started' : 'saved');
    await useUserStore.persist.rehydrate();
    expect(current().plans[0]).toEqual(active);
    expect(storage.get(storeKey)).not.toMatch(/模拟建议理由不落盘|slotId|alternatives|selectedId/);
    if (scope === 'session') {
      expect(current().plans).toHaveLength(1);
      expect(current().activeWorkout).toMatchObject({
        exercises: [{ exerciseId: chosenId, source: { kind: 'replacement', originalExerciseId: '0025' } }],
        targetSnapshot: { rows: [{ originalExerciseId: '0025', exerciseId: chosenId, targetSets: 2 }] },
      });
    } else {
      expect(current().activeWorkout).toBeNull();
      expect(current().plans).toHaveLength(2);
      expect(current().plans[1]!.sessions.map((unit) => unit.exercises[0]!.exerciseId))
        .toEqual([chosenId, ...base.sessions.slice(1).map((unit) => unit.rows[0]!.exerciseId)]);
    }
  });

  it.each(['场地', '资格', '原计划', '授权'])('等待期间变更%s时即使传输忽略取消也不能采用迟到建议', async (field) => {
    const venue = await saveCompany();
    const { active, base, manualId, sent, authority, reply } = await sendManualChoice('session', venue);
    const pending = prepareAIRequest({ scenario: 'plan', context: buildAIContext(current().profile, null, [], []), adjustment: base }, current().aiSettings);
    expect(aiRequestIntentError(pending, current().aiSettings, isTrainingAdjustmentCurrent)).toBeNull();
    let finish!: (response: Response) => void;
    const fetchImpl = vi.fn(async (_url: unknown, _init?: RequestInit) => new Promise<Response>((resolve) => { finish = resolve; }));
    const rejected = expect(sendAIRequest(sent, authority, { fetchImpl })).rejects.toMatchObject({ name: 'AbortError' });
    if (field === '场地') await venues().remove(venue);
    else if (field === '资格') current().updateProfile({ excludedEquipment: ['dumbbell'] });
    else if (field === '原计划') await useUserStore.setState({ plans: [{ ...active, currentSessionIndex: 1 }] });
    else current().setAIScenarioConsent('plan', false);
    expect(aiRequestIntentError(pending, current().aiSettings, isTrainingAdjustmentCurrent)).not.toBeNull();
    expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    finish(reply());
    await rejected;
    expect(base.sessions[0]!.rows[0]!.exerciseId).toBe(manualId);
    expect(current().activeWorkout).toBeNull();
    expect(stored().plans).toHaveLength(1);
  });

  it('短句与手选条件预览等价，取消不写入，明确开练后只有草稿恢复当日条件', async () => {
    const active = makeAdjustmentPlan(['0289', '0294', '0660'].map((exerciseId, order) => ({
      id: 'row-' + order, exerciseId, order, prescription: { sets: order ? 3 : 4, repMin: 8, repMax: 12, restSeconds: 90 },
    })));
    await useUserStore.setState({ plans: [active], activePlanId: active.id });
    const venue = await saveCompany();
    const profile = current().profile;
    const session = active.sessions[0]!;
    const before = storage.get(storeKey);
    const phrase = '只有十五分钟，三项都留，今天没凳子';
    const next = mergeTrainingAdjustmentIntent({
      minutesText: '45', strategy: 'priority', conditions: venue, lockedRowIds: [],
    }, parseTrainingAdjustmentIntent(phrase, session.exercises.length).intent, session);
    const input = { scope: 'session' as const, profile, plan: active, venue };
    const automatic = buildTrainingAdjustment({ ...input, ...next.conditions, minutes: Number(next.minutesText),
      strategy: next.strategy, lockedRowIds: next.lockedRowIds });
    const manual = buildTrainingAdjustment({ ...input, location: venue.location, equipment: venue.equipment,
      facilities: { available: [], unavailable: ['bench'] }, minutes: 15, strategy: 'coverage' });
    expect(automatic.sessions).toEqual(manual.sessions);
    expect(automatic.sessions[0]?.estimatedSeconds).toBe(828);
    expect(current().activeWorkout).toBeNull();
    expect(storage.get(storeKey)).toBe(before);
    expect(await current().startAdjustedWorkout(automatic)).toMatchObject({ status: 'started' });
    await useUserStore.persist.rehydrate();
    expect(current().activeWorkout?.conditions).toEqual(next.conditions);
    expect(current().activeWorkout?.exercises.map(({ sets }) => sets.length)).toEqual([2, 2, 2]);
    expect(current().plans).toEqual([active]);
    expect(current().profile).toEqual(profile);
    expect(current().workoutLogs).toEqual([]);
    expect(venues().venues[0]).toMatchObject(company);
    for (const privateValue of [phrase, venue.id, venue.name]) expect(storage.get(storeKey)).not.toContain(privateValue);
  });

  it('临时无凳条件随草稿恢复。备份、模拟 WebDAV 与模型输入不含本机场地名或 ID，打卡不留条件', async () => {
    await usePushPlan();
    const venue = await saveCompany();
    const profile = current().profile;
    const preview = previewAt(venue);
    const model = trainingAdjustmentModelInput(preview);
    expect(model).not.toBeNull();
    expect(isTrainingAdjustmentCurrent(preview)).toBe(true);
    expect(await current().startAdjustedWorkout(preview)).toMatchObject({ status: 'started' });
    const draft = current().activeWorkout!;
    const expected = { location: 'gym', equipment: ['body weight', 'dumbbell'], facilities: { unavailable: ['bench'] } };
    expect(draft.conditions).toEqual(expected);
    expect(current().profile).toEqual(profile);
    expect(venues().venues[0]).toMatchObject(company);
    const json = current().createBackup();
    expect(parseBackup(json).data.activeWorkout?.conditions).toEqual(expected);
    await current().importBackup(json, draft);
    const uploaded: string[] = [];
    await current().mergeRemoteBackup({ baseUrl: 'https://fixture.invalid/dav', username: 'fixture', password: 'fixture' },
      async (_url, request) => {
        const headers = { get: (name: string) => name === 'ETag' ? '"one"' : null };
        if (request.method === 'GET') return { status: 200, headers, text: async () => json };
        if (request.method !== 'PUT' || !request.body) throw new Error('意外的模拟同步请求');
        uploaded.push(request.body);
        return { status: 204, headers, text: async () => '' };
      });
    expect(parseBackup(uploaded[0]!).data.activeWorkout?.conditions).toEqual(expected);
    for (const text of [json, uploaded[0]!, storage.get(storeKey)!, JSON.stringify(preview), JSON.stringify(model)]) {
      expect(text).not.toContain(venue.name);
      expect(text).not.toContain(venue.id);
    }
    expect(venues().venues[0]).toBe(venue);
    expect(await venues().save({ ...company, equipment: ['barbell'] }, venue)).toMatchObject({ status: 'saved' });
    await useUserStore.persist.rehydrate();
    const restored = current().activeWorkout!;
    expect(restored.conditions).toEqual(expected);
    const row = restored.exercises[0]!;
    const assistant = localWorkoutAssistant(restored, row, current().profile, undefined, [], undefined);
    expect(assistant.alternatives.some(({ exercise }) => exercise.id === '0289')).toBe(false);
    expect(current().replaceWorkoutExercise({ draftId: restored.id, exercise: row, exerciseId: '0289', manual: true }))
      .toMatchObject({ status: 'blocked', message: expect.stringContaining('训练凳') });
    const add = (id: string) => current().addWorkoutExercise(restored.id, restored.nextExerciseSequence ?? 0, id);
    expect(add('0289')).toMatchObject({ status: 'blocked', message: expect.stringContaining('训练凳') });
    current().updateProfile({ excludedEquipment: ['dumbbell'], avoidedPatterns: ['水平推'] });
    expect(add('0294')).toMatchObject({ status: 'blocked', message: expect.stringContaining('排除') });
    expect(add('0662')).toMatchObject({ status: 'blocked', message: expect.stringContaining('回避') });
    current().updateProfile({ excludedEquipment: [], avoidedPatterns: [] });
    expect(add('0662').status).toBe('changed');
    current().updateWorkoutExercise(row.planExerciseId, { completed: true });
    expect(await current().completeWorkout({ draftId: restored.id })).toMatchObject({ status: 'completed' });
    expect(current().workoutLogs[0]).not.toHaveProperty('conditions');
    expect(current().profile).toEqual(profile);
    expect(current().plans[0]!.sessions[0]!.exercises[0]!.exerciseId).toBe('0662');
    expect(current().startWorkout(current().plans[0]!.id).status).toBe('started');
    expect(current().activeWorkout).not.toHaveProperty('conditions');
  });

  it('省略行若需要本次明确没有的训练凳，恢复和直接确认都不能重新加入该动作', async () => {
    const active = makeAdjustmentPlan([
      { id: 'push', order: 0, exerciseId: '0662', prescription: { sets: 1, repMin: 8, repMax: 10 } },
      { id: 'bench', order: 1, exerciseId: '0289', prescription: { sets: 5, repMin: 8, repMax: 10 } },
    ]);
    await useUserStore.setState({ plans: [active], activePlanId: active.id });
    const preview = buildTrainingAdjustment({
      scope: 'session', plan: active, profile: current().profile, location: 'gym', minutes: 5, lockedRowIds: ['push'],
      equipment: ['body weight', 'dumbbell'], facilities: { unavailable: ['bench'] },
    });
    expect(await current().startAdjustedWorkout(preview)).toMatchObject({ status: 'started' });
    const draft = current().activeWorkout!;
    const omitted = draft.exercises[1]!;
    expect(omitted.finish).toBe('skipped');
    const scope = { draftId: draft.id, exerciseInstanceId: omitted.exerciseInstanceId };
    const blocked = { status: 'blocked', message: expect.stringContaining('训练凳') };
    expect(current().applyWorkoutSetCommand({ ...scope, kind: 'reopen' })).toMatchObject(blocked);
    expect(current().updateWorkoutExercise(omitted.planExerciseId, { completed: true }, scope)).toMatchObject(blocked);
    expect(current().activeWorkout).toBe(draft);
  });

  it('所选场地修改或删除后拒绝旧预览，保存等待期间被修改也不会发布草稿', async () => {
    await usePushPlan();
    const venue = await saveCompany();
    const preview = previewAt(venue);
    const held = holdNextWrite();
    const starting = current().startAdjustedWorkout(preview);
    await held.entered;
    const edited = await venues().save({ ...company, minutes: 30 }, venue);
    held.release();
    if (edited.status !== 'saved') throw new Error(edited.message);
    expect(await starting).toMatchObject({ status: 'blocked', message: expect.stringContaining('场地') });
    expect(stored().activeWorkout).toBeNull();
    expect(isTrainingAdjustmentCurrent(preview)).toBe(false);
    expect(await current().startAdjustedWorkout(preview)).toMatchObject({ status: 'blocked' });
    const next = previewAt(edited.venue);
    const templatePreview = buildTrainingAdjustment({
      scope: 'template', template, profile: current().profile, minutes: 30, equipment: ['dumbbell'], venue: edited.venue,
    });
    expect(isTrainingAdjustmentCurrent(next)).toBe(true);
    expect(isTrainingAdjustmentCurrent(templatePreview)).toBe(true);
    await venues().remove(edited.venue);
    expect(await current().startAdjustedWorkout(next)).toMatchObject({ status: 'blocked', message: expect.stringContaining('场地') });
    expect(await current().saveAdjustedPlan(templatePreview, '不能保存过期场地')).toMatchObject({ status: 'blocked' });
    expect(current().plans).toHaveLength(1);
    expect(current().activeWorkout).toBeNull();
  });

  it('超级组减为一轮后只生成本次组次，省略的整组在恢复时仍按原轮序', async () => {
    const unit = plan.sessions[2]!;
    const exercises = unit.exercises.map((row, index) => index === 2
      ? { ...row, exerciseId: '0287', prescription: { sets: 1, repMin: 8, repMax: 8 } } : row);
    const active = { ...plan, sessions: [...plan.sessions.slice(0, 2), { ...unit, exercises }] };
    await useUserStore.setState({ plans: [active] });
    // 第二个原动作仅限健身房，测试恢复轮序时要满足它的场地要求。
    const input = { scope: 'session' as const, plan: active, profile: current().profile, location: 'gym' as const, minutes: 6, equipment: ['dumbbell', 'barbell'] };
    const reduced = buildTrainingAdjustment({ ...input, strategy: 'balanced' });
    expect(reduced.sessions[0]).toMatchObject({ estimatedSeconds: 320, rows: [{ prescription: { sets: 1 } }, { prescription: { sets: 1 } }] });
    expect(await current().startAdjustedWorkout(reduced)).toMatchObject({ status: 'started' });
    const short = current().activeWorkout!;
    expect(short).toMatchObject({ targetSnapshot: { rows: [
      { planExerciseId: 'main-2', originalSets: 2, targetSets: 1 },
      { planExerciseId: 'replace-2', originalSets: 2, targetSets: 1 },
      { planExerciseId: 'omit-2', originalSets: 1, targetSets: 0 },
    ] } });
    expect(short.exercises.slice(0, 2)).toMatchObject([
      { plannedSetCount: 1, nextSetSequence: 1, sets: [{ supersetRound: 0 }] },
      { plannedSetCount: 1, nextSetSequence: 1, sets: [{ supersetRound: 0 }] },
    ]);
    expect(await current().discardWorkout(short.id)).toBe(true);
    const omitted = buildTrainingAdjustment({ ...input, lockedRowIds: ['omit-2'] });
    expect(omitted.sessions[0]?.rows.map(({ sourceRowId }) => sourceRowId)).toEqual(['omit-2']);
    expect(await current().startAdjustedWorkout(omitted)).toMatchObject({ status: 'started' });
    await useUserStore.persist.rehydrate();
    const restored = current().activeWorkout!;
    expect(restored).toMatchObject({ supersets: unit.supersets });
    for (const item of restored.exercises.slice(0, 2)) {
      expect(item).toMatchObject({ finish: 'skipped', sets: [{ supersetRound: 0 }, { supersetRound: 1 }] });
      expect(current().applyWorkoutSetCommand({ draftId: restored.id, exerciseInstanceId: item.exerciseInstanceId, kind: 'reopen' }).status).toBe('changed');
    }
    expect(current().activeWorkout).toMatchObject({ targetSnapshot: { rows: [
      { originalSets: 2, targetSets: 0 }, { originalSets: 2, targetSets: 0 }, { originalSets: 1, targetSets: 1 },
    ] } });
    expect(current().plans[0]).toEqual(active);
  });

  it('自建动作能随超级组开练重启，随后归档时整组不拆且过期预览不能写入', async () => {
    const added = await current().createCustomExercise({
      chineseName: '我的推举', exerciseType: 'compound', muscleId: 'pectoralis-major', equipment: 'dumbbell', laterality: 'bilateral',
    });
    if (added.status !== 'saved') throw new Error('自建动作创建失败');
    const unit = plan.sessions[2]!;
    const exercises = unit.exercises.map((row, index) => index === 1 ? { ...row, exerciseId: added.exercise.id } : row);
    const active = { ...plan, sessions: [...plan.sessions.slice(0, 2), { ...unit, exercises }] };
    await useUserStore.setState({ plans: [active] });
    const build = () => buildTrainingAdjustment({ scope: 'session', plan: current().plans[0]!, profile: current().profile, minutes: 30,
      equipment: ['dumbbell'], lockedRowIds: ['main-2'], customExercises: current().customExercises });
    expect(await current().startAdjustedWorkout(build())).toMatchObject({ status: 'started' });
    await useUserStore.persist.rehydrate();
    const restored = current().activeWorkout!;
    expect(restored.exercises[1]).toMatchObject({
      exerciseId: added.exercise.id, chineseNameSnapshot: '我的推举', sets: [{ supersetRound: 0 }, { supersetRound: 1 }],
    });
    expect(await current().discardWorkout(restored.id)).toBe(true);
    const preview = build();
    expect(await current().archiveCustomExercise(current().customExercises[0]!)).toMatchObject({ status: 'saved' });
    expect(await current().startAdjustedWorkout(preview)).toMatchObject({ status: 'blocked' });
    const stale = build();
    expect(stale.canApply).toBe(false);
    expect(stale.sessions[0]?.omittedRows.slice(0, 2).map(({ sourceRowId }) => sourceRowId)).toEqual(['main-2', 'replace-2']);
    expect(current().activeWorkout).toBeNull();
  });

  it('调整后的替换排除同日补录，重复确认共用一个结果，重启后仍按计划正常完成且一次回绕', async ({ onTestFinished }) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2028, 1, 29, 10) });
    onTestFinished(() => { vi.useRealTimers(); });
    const preview = previewSession();
    expect(preview.canApply).toBe(true);
    const replacement = preview.sessions[0]!.rows.find(({ sourceRowId }) => sourceRowId === 'replace-2')!;
    expect(replacement.exerciseId).not.toBe('0025');
    expect(preview.sessions[0]!.omittedRows).toContainEqual(expect.objectContaining({ sourceRowId: 'omit-2' }));

    const history = makePartialWorkoutLog();
    await useUserStore.setState({ workoutLogs: [{ ...history, exercises: [{
      ...history.exercises[0]!, exerciseId: replacement.exerciseId, completed: true, setModel: 'confirmed', plannedSetCount: 1,
      sets: [{ id: 'recorded', type: 'working', reps: 9, weightKg: 16, confirmedAt: history.completedAt }],
    }] }, {
      id: 'manual-today', source: 'manual', entryId: 'today', localDate: '2028-02-29', recordedAt: new Date().toISOString(),
      exercises: [{
        exerciseId: replacement.exerciseId, exerciseInstanceId: 'manual-row', chineseNameSnapshot: '推举', englishNameSnapshot: 'Press',
        source: { kind: 'temporary' }, completed: true, setModel: 'manual', sets: [{ id: 'same-day', type: 'working', reps: 10, weightKg: 45 }],
      }],
    }] });
    const held = holdNextWrite();
    const first = current().startAdjustedWorkout(preview);
    const repeated = current().startAdjustedWorkout(preview);
    expect(repeated).toBe(first);
    await held.entered;
    expect(current().activeWorkout).toBeNull();
    expect(current().startFreeWorkout()).toMatchObject({ status: 'blocked' });
    held.release();
    const started = await first;
    if (started.status === 'blocked') throw new Error(started.message);

    await useUserStore.persist.rehydrate();
    const draft = current().activeWorkout!;
    expect(current().plans).toEqual([plan]);
    expect(current().activePlanId).toBe(plan.id);
    expect(draft).toMatchObject({ id: started.draftId, source: 'plan', planId: plan.id, planSessionId: 'unit-2', cycleNumber: 3,
      supersets: plan.sessions[2]!.supersets, planSnapshot: { planName: plan.name, sessionName: '第 3 练', sessionOrder: 2 },
      targetSnapshot: { sessionIds: ['unit-0', 'unit-1', 'unit-2'], isDeload: false, rows: [
        { planExerciseId: 'main-2', originalSets: 2, targetSets: 2 },
        { planExerciseId: 'replace-2', originalExerciseId: '0025', exerciseId: replacement.exerciseId, originalSets: 2, targetSets: 2 },
        { planExerciseId: 'omit-2', originalExerciseId: '0032', exerciseId: '0032', originalSets: 12, targetSets: 0 },
      ] },
    });
    expect(draft.exercises.find(({ planExerciseId }) => planExerciseId === 'replace-2')).toMatchObject({
      exerciseId: replacement.exerciseId, source: { kind: 'replacement', originalExerciseId: '0025' },
      sets: [{ supersetRound: 0, weightKg: 16, reps: 9 }, { supersetRound: 1, weightKg: 16, reps: 9 }],
    });
    expect(draft.exercises.find(({ planExerciseId }) => planExerciseId === 'omit-2')).toMatchObject({ finish: 'skipped' });
    expect(await current().startAdjustedWorkout(preview)).toEqual({ status: 'continued', draftId: draft.id });

    for (const exercise of draft.exercises.filter(({ finish }) => finish !== 'skipped')) {
      for (const set of exercise.sets) {
        expect(current().applyWorkoutSetCommand({ kind: 'confirm', draftId: draft.id, exerciseInstanceId: exercise.exerciseInstanceId,
          setId: set.id, confirmedAt: now,
        }).status).toBe('changed');
      }
    }
    expect(await current().completeWorkout({ draftId: draft.id })).toMatchObject({ status: 'completed' });
    expect(await current().completeWorkout({ draftId: draft.id })).toMatchObject({ status: 'already-completed' });
    expect(await current().startAdjustedWorkout(preview)).toMatchObject({ status: 'blocked' });
    expect(current().plans[0]).toMatchObject({ currentSessionIndex: 0, cycleNumber: 4, sessions: plan.sessions });
    await useUserStore.persist.rehydrate();
    if (draft.source !== 'plan') throw new Error('调整开练应保留计划来源');
    expect(current().workoutLogs.filter(({ sourceDraftId }) => sourceDraftId === draft.id)).toMatchObject([
      { targetSnapshot: draft.targetSnapshot },
    ]);
  });

  it('活动草稿与陈旧预览都不可覆盖，写盘期间改偏好也会撤回暂存', async () => {
    const activePreview = previewSession();
    expect(current().startFreeWorkout()).toMatchObject({ status: 'started' });
    const existing = current().activeWorkout!;
    expect(await current().startAdjustedWorkout(activePreview)).toMatchObject({ status: 'blocked', message: expect.stringContaining('草稿') });
    expect(current().activeWorkout).toBe(existing);
    expect(await current().discardWorkout(existing.id)).toBe(true);
    current().updateProfile({ experience: 'advanced' });
    expect(await current().startAdjustedWorkout(activePreview)).toMatchObject({ status: 'blocked', message: expect.stringContaining('重新预览') });

    const held = holdNextWrite();
    const pending = current().startAdjustedWorkout(previewSession());
    await held.entered;
    current().updateProfile({ experience: 'intermediate' });
    held.release();
    expect(await pending).toMatchObject({ status: 'blocked', message: expect.stringContaining('资料已变化') });
    expect(stored()).toMatchObject({ plans: [plan], activeWorkout: null, profile: { experience: 'intermediate' } });
  });

  it('应用写入失败保留原计划和轮次，同一预览可重试', async () => {
    const preview = previewSession();
    rejectNextWrite = true;
    expect(await current().startAdjustedWorkout(preview)).toMatchObject({ status: 'blocked', message: expect.stringContaining('尚未保存') });
    expect(stored()).toMatchObject({ activeWorkout: null, activePlanId: plan.id, plans: [plan] });
    expect(await current().startAdjustedWorkout(preview)).toMatchObject({ status: 'started' });
  });

  it('另存期间排除本次器械，撤销暂存的模板并保留最新偏好', async () => {
    const held = holdNextWrite();
    const pending = current().saveAdjustedPlan(previewTemplate(), '手选模板');
    await held.entered;
    current().updateProfile({ excludedEquipment: ['dumbbell'] });
    held.release();
    expect(await pending).toMatchObject({ status: 'blocked', message: expect.stringContaining('重新预览') });
    expect(stored()).toMatchObject({ plans: [plan], activePlanId: plan.id, profile: { excludedEquipment: ['dumbbell'] } });
  });

  it('另存只接受完整预览，失败可重试并保留活动计划和现有草稿', async () => {
    expect(await current().saveAdjustedPlan(previewSession(), '不能只存一练')).toMatchObject({ status: 'blocked' });
    expect(current().startFreeWorkout()).toMatchObject({ status: 'started' });
    const draft = current().activeWorkout;
    const preview = previewTemplate();
    expect(await current().saveAdjustedPlan(preview, '   ')).toMatchObject({ status: 'blocked' });
    rejectNextWrite = true;
    expect(await current().saveAdjustedPlan(preview, '合成另存')).toMatchObject({ status: 'blocked', message: expect.stringContaining('尚未保存') });
    expect(stored()).toMatchObject({ plans: [plan], activePlanId: plan.id, activeWorkout: draft });

    const saved = current().saveAdjustedPlan(preview, '合成另存');
    expect(current().saveAdjustedPlan(preview, '合成另存')).toBe(saved);
    const result = await saved;
    if (result.status !== 'saved') throw new Error('合成计划未保存');
    await useUserStore.persist.rehydrate();
    expect(current()).toMatchObject({ plans: [plan, result.plan], activePlanId: plan.id, activeWorkout: draft });
    expect(result.plan).toMatchObject({ name: '合成另存', splitCount: 3, cycleNumber: 1, currentSessionIndex: 0 });
    expect(result.plan.id).not.toBe(plan.id);
  });
});
