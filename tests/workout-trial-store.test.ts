import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAIContext, prepareAIRequest } from '@/services/ai-service';
import { aiCredential } from '@/services/ai-credential';
import { exportBackup, parseBackup } from '@/services/backup-service';
import { exerciseCatalog } from '@/services/custom-exercise-service';
import type { FetchLike } from '@/services/sync-service';
import { previewWorkoutBatchEntry } from '@/services/workout-batch-entry-service';
import { assessWorkoutTrial, workoutTrialSources } from '@/services/workout-trial-service';
import { migratePersistedState, USER_STATE_STORAGE_KEY, USER_STATE_VERSION } from '@/stores/user-persistence';
import { selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import { makeAdjustmentPlan } from './fixtures/training-adjustment';

const storage = new Map<string, string>();
const writes: string[] = [];
let nextWrite: (() => Promise<void>) | undefined;
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getAllKeys: async () => [...storage.keys()],
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      const before = nextWrite;
      nextWrite = undefined;
      writes.push(value);
      if (before) await before();
      storage.set(key, value);
    },
    removeItem: async (key: string) => { storage.delete(key); },
  },
}));

const current = useUserStore.getState;
const rehydrate = () => useUserStore.persist.rehydrate();
const key = USER_STATE_STORAGE_KEY;
const stored = () => JSON.parse(storage.get(key)!);
const now = '2026-08-03T10:00:00.000Z';
const target = { weightKg: 62.5, reps: 8 };
const fail = async () => { throw new Error('模拟本机写盘失败'); };

function holdNextWrite() {
  let markStarted!: () => void;
  let finish!: (failed?: boolean) => void;
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  const result = new Promise<boolean>((resolve) => { finish = (failed = false) => resolve(failed); });
  nextWrite = async () => {
    markStarted();
    if (await result) await fail();
  };
  return { started, finish };
}

function context() {
  const state = current();
  return {
    history: selectWorkoutLogHistory(state), plans: state.plans, activeWorkout: state.activeWorkout,
    activePlanId: state.activePlanId, catalog: exerciseCatalog(state.customExercises), now,
  };
}

function scope() {
  const draft = current().activeWorkout!;
  const item = draft.exercises[0]!;
  return { draftId: draft.id, exerciseInstanceId: item.exerciseInstanceId, setId: item.sets[0]!.id };
}

function confirm(weightKg: number, reps: number) {
  const result = current().applyWorkoutSetCommand({
    ...scope(), kind: 'confirm', confirmedAt: new Date().toISOString(), patch: { weightKg, reps },
  });
  expect(result.status).toBe('changed');
}

const check = () => assessWorkoutTrial(context(), current().workoutTrial!);
const apply = () => current().applyWorkoutTrial(current().workoutTrial!, current().activeWorkout!);

async function sourceRecord() {
  const plan = makeAdjustmentPlan([{ id: 'press', order: 0, exerciseId: '0025', prescription: { sets: 1, repMin: 8, repMax: 10 } }]);
  await useUserStore.setState({ plans: [plan], activePlanId: plan.id });
  expect(current().startWorkout(plan.id).status).toBe('started');
  confirm(60, 8);
  const result = await current().completeWorkout();
  if (result.status !== 'completed') throw new Error('应有一场已打卡训练。');
  vi.setSystemTime(now);
  current().setNextSession(plan.id, 0);
  const source = workoutTrialSources(context(), result.logId).choices[0]?.source;
  if (!source) throw new Error('应能识别原始正式组。');
  return source;
}

async function openTrial(goal = target) {
  const source = await sourceRecord();
  expect(await current().saveWorkoutTrial(null, source, goal)).toEqual({ status: 'saved' });
  expect(current().startWorkout(source.planId).status).toBe('started');
  await rehydrate();
  expect(check().status).toBe('ready');
  writes.length = 0;
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-01T10:00:00Z') });
  nextWrite = undefined;
  storage.clear();
  storage.set(key, JSON.stringify({ version: USER_STATE_VERSION, state: migratePersistedState({}) }));
  await rehydrate();
  writes.length = 0;
});
afterEach(() => { vi.useRealTimers(); });

describe('备份落盘期间的本机输入', () => {
  it('远端提交后暂存整份计划和草稿，失败复原后可重试，成功才允许向远端稿批量填组', async () => {
    const plan = { ...makeAdjustmentPlan(), id: 'remote-plan' };
    await useUserStore.setState({ plans: [plan], activePlanId: plan.id });
    expect(current().startWorkout(plan.id).status).toBe('started');
    const remote = current().activeWorkout!;
    let file = current().createBackup();
    await useUserStore.setState({ activeWorkout: null, plans: [], activePlanId: null });
    await openTrial();
    const local = current().activeWorkout!;
    if (local.source !== 'plan') throw new Error('样例应有计划草稿。');
    const combination = {
      id: 'combo', name: '训练组合', updatedAt: now,
      exercises: [{ exerciseId: '0025', exerciseName: '卧推', sets: [{ type: 'working' as const, reps: 8 }] }],
    };
    await useUserStore.setState({ workoutCombinations: [combination] });
    const server: FetchLike = async (_url, request) => {
      if (request.method === 'PUT') file = request.body!;
      return { status: 200, headers: { get: () => '"v1"' }, text: async () => file };
    };
    const merge = () => current().mergeRemoteBackup(
      { baseUrl: 'https://dav.example.test/', username: 'fixture', password: 'fixture' }, server, async () => 'remote',
    );
    const preview = () => {
      const result = previewWorkoutBatchEntry(current().activeWorkout!, scope().exerciseInstanceId, [target]);
      if (result.status !== 'ready') throw new Error(result.message);
      return result.preview;
    };
    const first = holdNextWrite();
    const failed = merge();
    await Promise.race([first.started, failed]);
    try {
      expect(parseBackup(file).data.activeWorkout?.id).toBe(remote.id);
      expect(current().activeWorkout).toBe(local);
      expect(current().plans.map(({ id }) => id)).toEqual([local.planId]);
      expect((await apply()).status).toBe('blocked');
      expect((await current().applyWorkoutBatchEntry(preview())).status).toBe('blocked');
      expect(() => current().deletePlan(local.planId, local.id)).toThrow(/应用备份/);
      expect(await current().deleteWorkoutCombination(combination)).toMatchObject({ status: 'blocked', message: expect.stringContaining('应用备份') });
      expect(await current().discardWorkout(local.id)).toBe(false);
      current().toggleFavorite('0032');
    } finally {
      first.finish(true);
    }
    await expect(failed).rejects.toThrow(/远端已更新.*未能保存/);
    await rehydrate();
    expect(current().activeWorkout).toEqual(local);
    expect(current().plans.map(({ id }) => id)).toEqual([local.planId]);
    expect(current().favorites).toEqual(['0032']);
    expect((await apply()).status).toBe('saved');
    const adopted = current().workoutTrial;
    const retry = holdNextWrite();
    const saved = merge();
    await Promise.race([retry.started, saved]);
    current().updateAISettings({ enabled: false, selectedModelId: 'local-choice' });
    current().addBodyWeight(72.8);
    retry.finish();
    expect(await saved).toEqual({ hasNewLocalChanges: true });
    expect(current().activeWorkout?.id).toBe(remote.id);
    expect((await current().applyWorkoutBatchEntry(preview())).status).toBe('saved');
    await rehydrate();
    expect(current().workoutTrial).toEqual(adopted);
    expect(current().activeWorkout).toMatchObject({ id: remote.id, planId: plan.id });
    expect(current().plans.some(({ id }) => id === plan.id)).toBe(true);
    expect(current().activeWorkout?.exercises[0]?.sets[0]).toMatchObject(target);
    expect(current().activeWorkout?.exercises[0]?.sets[0]?.confirmedAt).toBeUndefined();
    expect(current().aiSettings).toMatchObject({ enabled: false, selectedModelId: 'local-choice', apiKey: '' });
    expect(current().bodyWeightRecords.map(({ weightKg }) => weightKg)).toEqual([72.8]);
  });

  it('导入首写失败时排队的收藏与体重只基于本机已确认稿，重启不依赖补偿写入', async () => {
    await openTrial();
    confirm(50, 9);
    const original = current().activeWorkout;
    current().addBodyWeight(74.6);
    await useUserStore.setState({ favorites: ['0025'] });
    const file = exportBackup({
      ...current(), activeWorkout: null, favorites: ['0289'], bodyWeightRecords: [],
      profile: { ...current().profile, goal: 'strength' },
      aiSettings: { ...current().aiSettings, selectedModelId: 'imported-choice' },
    }, now);
    writes.length = 0;
    const gate = holdNextWrite();
    const importing = current().importBackup(file, original);
    await gate.started;
    current().toggleFavorite('0032');
    current().addBodyWeight(72.8);
    gate.finish(true);
    await expect(importing).rejects.toThrow(/未保存/);
    await rehydrate();
    expect(writes).toHaveLength(3);
    expect(current().activeWorkout).toEqual(original);
    expect(current().favorites).toEqual(['0032', '0025']);
    expect(current().bodyWeightRecords.map(({ weightKg }) => weightKg)).toEqual([74.6, 72.8]);
    expect(current().profile).toMatchObject({ goal: 'hypertrophy', location: 'home' });
    const retry = holdNextWrite();
    const saved = current().importBackup(file, current().activeWorkout);
    await retry.started;
    current().toggleFavorite('0287');
    current().addBodyWeight(69.2);
    current().updateProfile({ location: 'outdoor' });
    current().updateAISettings({ enabled: false });
    retry.finish();
    await saved;
    await rehydrate();
    expect(current().activeWorkout).toBeNull();
    expect(current().favorites).toEqual(['0287', '0289']);
    expect(current().bodyWeightRecords.map(({ weightKg }) => weightKg)).toEqual([69.2]);
    expect(current().profile).toMatchObject({ goal: 'strength', location: 'outdoor' });
    expect(current().aiSettings).toMatchObject({ enabled: false, selectedModelId: 'imported-choice' });
  });

  it.each([false, true])('同一会话在上传和落盘期间追加，本机首写失败：%s', async (writeFails) => {
    const id = current().createChatSession();
    current().addChatMessage(id, 'user', '共同消息');
    current().addChatMessage(id, 'assistant', '较旧版本独有的消息');
    await useUserStore.setState({});
    const session = current().chatSessions[0]!;
    const base = session.messages[0]!;
    const message = { ...base, id: 'remote-message', timestamp: now, content: '远端追加' };
    let file = exportBackup({
      ...current(), chatSessions: [{ ...session, updatedAt: now, messages: [base, message] }],
      recentViewed: ['0032'], recentSearches: ['深蹲'], compareIds: ['0032'],
    }, now);
    const uploads: string[][] = [];
    const server: FetchLike = async (_url, request) => {
      if (request.method === 'PUT') {
        file = request.body!;
        uploads.push(parseBackup(file).data.chatSessions[0]!.messages.map(({ content }) => content));
        if (uploads.length === 1) {
          vi.setSystemTime('2026-08-04T10:00:00.000Z');
          current().addChatMessage(id, 'user', '上传期间追加');
          await useUserStore.setState({});
          nextWrite = async () => {
            vi.setSystemTime('2026-08-05T10:00:00.000Z');
            current().addChatMessage(id, 'assistant', '落盘期间追加');
            current().addRecentViewed('0025');
            current().addRecentSearch('卧推');
            current().toggleCompare('0025');
            if (writeFails) await fail();
          };
        }
      }
      return { status: 200, headers: { get: () => '"v1"' }, text: async () => file };
    };
    const merge = () => current().mergeRemoteBackup({ baseUrl: 'https://dav.example.test/', username: 'fixture', password: 'fixture' }, server);
    const localMessages = () => current().chatSessions[0]!.messages.map(({ content }) => content);
    const pending = ['上传期间追加', '落盘期间追加'];
    if (writeFails) {
      await expect(merge()).rejects.toThrow(/远端已更新.*未能保存/);
      await rehydrate();
      expect(localMessages()).toEqual(['共同消息', '较旧版本独有的消息', ...pending]);
      expect(uploads).toEqual([['共同消息', '远端追加']]);
      return;
    }
    expect(await merge()).toEqual({ hasNewLocalChanges: true });
    await rehydrate();
    const messages = ['共同消息', '远端追加', ...pending];
    expect(localMessages()).toEqual(messages);
    expect(current()).toMatchObject({ recentViewed: ['0025', '0032'], recentSearches: ['卧推', '深蹲'], compareIds: ['0025', '0032'] });
    expect(await merge()).toEqual({ hasNewLocalChanges: false });
    expect(uploads).toEqual([messages.slice(0, 2), messages]);
    await rehydrate();
    expect(localMessages()).toEqual(messages);
  });

  it('同 ID 导入失败只留本机原文与新增，成功不把文件中不存在的旧消息带回', async () => {
    const id = current().createChatSession();
    current().addChatMessage(id, 'user', '本机原文');
    await useUserStore.setState({});
    const local = current().chatSessions[0]!;
    const incoming = { ...local, messages: [{ ...local.messages[0]!, id: 'remote-message', content: '文件原文' }] };
    const file = exportBackup({ ...current(), chatSessions: [incoming] }, now);
    nextWrite = async () => { current().addChatMessage(id, 'assistant', '失败时新增'); await fail(); };
    await expect(current().importBackup(file)).rejects.toThrow(/未保存/);
    await rehydrate();
    expect(current().chatSessions[0]!.messages.map(({ content }) => content)).toEqual(['本机原文', '失败时新增']);
    nextWrite = async () => { current().addChatMessage(id, 'assistant', '重试时新增'); };
    await current().importBackup(file);
    await rehydrate();
    expect(current().chatSessions[0]!.messages.map(({ content }) => content)).toEqual(['文件原文', '重试时新增']);
  });

  it('整份导入移除文件未收录的旧会话，并保留等待期间明确创建的新会话', async () => {
    const removed = current().createChatSession();
    current().addChatMessage(removed, 'user', '旧会话标题');
    await useUserStore.setState({});
    const file = exportBackup({ ...current(), chatSessions: [] }, now);
    const gate = holdNextWrite();
    const importing = current().importBackup(file);
    await gate.started;
    current().addChatMessage(removed, 'assistant', '旧请求的迟到回复');
    const fresh = current().createChatSession();
    current().addChatMessage(fresh, 'user', '新建后的消息');
    gate.finish();
    await importing;
    const expected = [{ id: fresh, title: '新建后的消息', messages: [{ content: '新建后的消息' }] }];
    expect(current().chatSessions).toMatchObject(expected);
    await rehydrate();
    expect(current().chatSessions).toMatchObject(expected);
    expect(current().chatSessionDeletions).toEqual([]);
  });

  it('导入时到达的旧消息不能复活已删除会话，新凭据也要从尚未发布的内容中清除', async () => {
    const id = current().createChatSession();
    await useUserStore.setState({});
    const secret = 'fixture-new-credential';
    const incoming = { ...current().chatSessions[0]!, id: 'incoming', title: secret };
    const file = exportBackup({ ...current(), chatSessions: [incoming], chatSessionDeletions: [id] }, now);
    const gate = holdNextWrite();
    const importing = current().importBackup(file);
    await gate.started;
    current().addChatMessage(id, 'assistant', '迟到的消息');
    await aiCredential.save(secret);
    gate.finish();
    await importing;
    expect(current().chatSessions.map((session) => session.id)).toEqual(['incoming']);
    expect(JSON.stringify(current().chatSessions)).not.toContain(secret);
    expect(aiCredential.readKey()).toBe(secret);
    await rehydrate();
    expect(storage.get(key)).not.toContain(secret);
    expect(current().chatSessionDeletions).toContain(id);
    expect(current().chatSessions.map((session) => session.id)).toEqual(['incoming']);
    await aiCredential.clear();
  });
});

describe('本机单次约定', () => {
  it('同值带入约定也使旧批量预览失效，手动填组及撤销只改输入并保留采用身份', async () => {
    await openTrial({ weightKg: 60, reps: 8 });
    const preview = () => {
      const result = previewWorkoutBatchEntry(current().activeWorkout!, scope().exerciseInstanceId, [target]);
      if (result.status !== 'ready') throw new Error(result.message);
      return result.preview;
    };
    const stale = preview();
    const adoption = apply();
    expect((await current().applyWorkoutBatchEntry(stale)).status).toBe('blocked');
    expect((await adoption).status).toBe('saved');
    expect((await current().applyWorkoutBatchEntry(stale)).status).toBe('blocked');
    const original = current().workoutTrial!;
    const change = current().applyWorkoutBatchEntry(preview());
    expect((await current().clearWorkoutTrial(original)).status).toBe('blocked');
    const applied = await change;
    if (applied.status !== 'saved') throw new Error(applied.message);
    expect(current().workoutTrial).toBe(original);
    expect(stored().workoutTrial.value).toEqual(original);
    expect(check()).toMatchObject({ status: 'adopted', canUndo: false });
    expect((await current().undoWorkoutBatchEntry(applied.undo)).status).toBe('saved');
    await rehydrate();
    expect(current().workoutTrial).toEqual(original);
    expect(check()).toMatchObject({ status: 'adopted', canUndo: true });
  });

  it('主动带入与草稿仅写一次，同值预填不等于采用，可恢复原值，重启和略过都不生成成绩', async () => {
    await openTrial({ weightKg: 60, reps: 8 });
    const draft = current().activeWorkout!;
    const original = current().workoutTrial!;
    expect(draft.exercises[0]!.sets[0]).toMatchObject(original.target);
    expect(original.adoption).toBeUndefined();
    const first = apply();
    expect(apply()).toBe(first);
    expect(await first).toEqual({ status: 'saved' });
    expect(writes).toHaveLength(1);
    expect(stored().workoutTrial).toMatchObject({ version: 1, value: { adoption: { ...scope(), previous: original.target } } });
    expect(stored().state).not.toHaveProperty('workoutTrial');
    expect(stored().state.activeWorkout.exercises[0].sets[0].confirmedAt).toBeUndefined();
    await rehydrate();
    expect(check()).toMatchObject({ status: 'adopted', canUndo: true });
    expect(check().result).toBeUndefined();
    expect((await current().applyWorkoutTrial(original, draft)).status).toBe('blocked');
    expect((await current().undoWorkoutTrial(current().workoutTrial!, current().activeWorkout!)).status).toBe('saved');
    expect((await current().skipWorkoutTrial(current().workoutTrial!, current().activeWorkout!)).status).toBe('saved');
    await rehydrate();
    expect(check().status).toBe('skipped');
    expect((await apply()).status).toBe('blocked');
    expect(await current().discardWorkout()).toBe(true);
    expect(check().result).toBeUndefined();
  });

  it('采用失败不发布暂存稿，排队的收藏仍写盘，重试使用新输入且撤回不改后续手填值', async () => {
    await openTrial();
    const draft = current().activeWorkout!;
    const trial = current().workoutTrial!;
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    nextWrite = async () => { await held; await fail(); };
    const result = apply();
    expect(current().pendingWorkoutTrial).toBe(true);
    expect(current().activeWorkout).toBe(draft);
    expect(current().workoutTrial).toBe(trial);
    expect((await current().setWorkoutPaused(draft, true)).status).toBe('blocked');
    expect(await current().discardWorkout()).toBe(false);
    expect((await current().completeWorkout()).status).toBe('blocked');
    const edit = (weightKg: number) => current().applyWorkoutSetCommand({ ...scope(), kind: 'edit', patch: { weightKg } });
    expect(edit(41).status).toBe('blocked');
    expect(current().applyWorkoutSetCommand({ ...scope(), kind: 'confirm', confirmedAt: now }).status).toBe('blocked');
    const other = useUserStore.setState({ favorites: ['0025'] });
    release();
    expect((await result).status).toBe('blocked');
    await other;
    expect(current().pendingWorkoutTrial).toBe(false);
    expect(current().activeWorkout).toBe(draft);
    expect(current().workoutTrial).toBe(trial);
    expect(stored().state.favorites).toEqual(['0025']);
    expect(stored().state.activeWorkout).toEqual(draft);
    expect(stored().workoutTrial.value).toEqual(trial);
    expect(edit(54).status).toBe('changed');
    expect((await current().applyWorkoutTrial(trial, draft)).status).toBe('blocked');
    expect((await apply()).status).toBe('saved');
    expect(stored().workoutTrial.value.adoption.previous.weightKg).toBe(54);
    expect(stored().state.activeWorkout.exercises[0].sets[0]).toMatchObject(target);
    await rehydrate();
    const undo = () => current().undoWorkoutTrial(current().workoutTrial!, current().activeWorkout!);
    nextWrite = fail;
    expect((await undo()).status).toBe('blocked');
    expect(check().status).toBe('adopted');
    expect((await undo()).status).toBe('saved');
    expect(current().activeWorkout!.exercises[0]!.sets[0]?.weightKg).toBe(54);
    expect((await apply()).status).toBe('saved');
    expect(edit(52).status).toBe('changed');
    expect((await undo()).status).toBe('blocked');
    await rehydrate();
    expect(current().activeWorkout!.exercises[0]!.sets[0]?.weightKg).toBe(52);
  });

  it('结算成功才显示实做，更正和撤销按 7、8、7 次更新且不改约定', async () => {
    await openTrial();
    expect((await apply()).status).toBe('saved');
    confirm(62.5, 7);
    expect(current().applyWorkoutSetCommand({ ...scope(), kind: 'undo' }).status).toBe('changed');
    expect(check().result).toBeUndefined();
    confirm(62.5, 7);
    await useUserStore.setState({});
    nextWrite = fail;
    expect((await current().completeWorkout()).status).toBe('pending-save');
    expect(check().result).toBeUndefined();
    const saved = await current().completeWorkout();
    if (saved.status !== 'completed') throw new Error('重试应仅保存本次打卡。');
    await rehydrate();
    expect(check().result).toMatchObject({ logId: saved.logId, weightKg: 62.5, reps: 7 });
    const adoption = current().workoutTrial!.adoption!;
    expect(current().workoutLogs.filter(({ sourceDraftId }) => sourceDraftId === adoption.draftId)).toHaveLength(1);
    const revision = await current().saveWorkoutLogRevision({
      kind: 'edit', logId: saved.logId, expectedHeadId: null,
      changes: { sets: [{ exerciseKey: 'instance:' + adoption.exerciseInstanceId, setId: adoption.setId, reps: 8 }] },
    });
    if (revision.status !== 'saved') throw new Error('应允许更正本次实做。');
    expect(check().result).toMatchObject({ reps: 8, headId: revision.revisionId });
    await current().saveWorkoutLogRevision({ kind: 'undo', logId: saved.logId, expectedHeadId: revision.revisionId });
    await rehydrate();
    expect(check().result?.reps).toBe(7);
    expect(current().workoutTrial?.target).toEqual(target);
    expect(current().plans[0]!.sessions[0]!.exercises[0]!.prescription).toEqual({ sets: 1, repMin: 8, repMax: 10 });
  });

  it('放弃已带入的草稿后，同计划重开不能接管那一次采用', async () => {
    await openTrial();
    expect((await apply()).status).toBe('saved');
    const adopted = current().workoutTrial!.adoption!;
    expect(await current().discardWorkout(adopted.draftId)).toBe(true);
    expect(current().startWorkout(current().activePlanId!).status).toBe('started');
    confirm(62.5, 8);
    expect((await current().completeWorkout()).status).toBe('completed');
    await rehydrate();
    expect(check().status).toBe('unused');
    expect(check().result).toBeUndefined();
  });

  it('确认替换前旧约定不可变，清除失败后重试，旧回调不能删除新约定', async () => {
    const source = await sourceRecord();
    await useUserStore.setState({});
    nextWrite = fail;
    expect((await current().saveWorkoutTrial(null, source, target)).status).toBe('blocked');
    expect(current().workoutTrial).toBeNull();
    expect(stored()).not.toHaveProperty('workoutTrial');
    expect((await current().saveWorkoutTrial(null, source, target)).status).toBe('saved');
    const old = current().workoutTrial!;
    const replace = () => current().saveWorkoutTrial(old, source, { weightKg: 67.5, reps: 9 });
    nextWrite = fail;
    expect((await replace()).status).toBe('blocked');
    expect(current().workoutTrial).toBe(old);
    expect((await replace()).status).toBe('saved');
    expect((await current().clearWorkoutTrial(old)).status).toBe('blocked');
    const latest = current().workoutTrial!;
    nextWrite = fail;
    expect((await current().clearWorkoutTrial(latest)).status).toBe('blocked');
    expect(stored().workoutTrial.value).toEqual(latest);
    expect((await current().clearWorkoutTrial(latest)).status).toBe('saved');
    await rehydrate();
    expect(current().workoutTrial).toBeNull();
    expect(stored()).not.toHaveProperty('workoutTrial');
    expect(current().workoutLogs).toHaveLength(1);
  });

  it.each([
    { version: 2, value: { unknown: '较新约定' } }, { version: 1, value: { source: null, target } },
  ])('无法识别的本机段在凭据清理、迁移和普通写入后保留且不能被新约定覆盖 · $version', async (workoutTrial) => {
    const source = await sourceRecord();
    await useUserStore.setState({});
    const envelope = stored();
    envelope.state.aiSettings.apiKey = 'fake-local-credential';
    storage.set(key, JSON.stringify({ ...envelope, workoutTrial }));
    await rehydrate();
    expect(current().workoutTrialReadError).toBeTruthy();
    expect(current().workoutTrial).toBeNull();
    expect(current().persistenceError).toBeNull();
    expect(stored().state.aiSettings.apiKey).toBe('');
    expect(stored().workoutTrial).toEqual(workoutTrial);
    storage.set(key, JSON.stringify({ ...stored(), version: 28 }));
    await rehydrate();
    expect(stored().version).toBe(USER_STATE_VERSION);
    expect(stored().workoutTrial).toEqual(workoutTrial);
    expect((await current().saveWorkoutTrial(null, source, target)).status).toBe('blocked');
    await useUserStore.setState({ favorites: ['0025'] });
    expect(stored().workoutTrial).toEqual(workoutTrial);
    expect(stored().state.workoutLogs).toHaveLength(1);
  });

  it('直接导出、模拟 WebDAV 与授权分析不携带本机约定，外部文件不能注入，来源丢失时保留待复核', async () => {
    const source = await sourceRecord();
    const goal = { weightKg: 63.742, reps: 9 };
    await current().saveWorkoutTrial(null, source, goal);
    const trial = current().workoutTrial!;
    const external = JSON.parse(exportBackup(current(), now));
    const injected = { version: 1, value: { ...trial, target: { weightKg: 11, reps: 3 } } };
    external.workoutTrial = injected;
    external.data.workoutTrial = injected.value;
    const raw = JSON.stringify(external);
    expect(parseBackup(raw).data).not.toHaveProperty('workoutTrial');
    let uploaded = '';
    const mock: FetchLike = async (_url, init) => {
      if (init.method === 'PUT') uploaded = init.body!;
      return { status: init.method === 'PUT' ? 201 : 200, headers: { get: (name) => name === 'ETag' ? '"fixture-v1"' : null }, text: async () => raw };
    };
    await current().mergeRemoteBackup({ baseUrl: 'https://dav.example.test/', username: 'fixture', password: 'fixture' }, mock);
    expect(uploaded).toContain('kinetic-atlas');
    const ai = prepareAIRequest({
      scenario: 'analysis', selectedLogIds: [source.logId],
      context: buildAIContext(current().profile, null, current().workoutLogs, []),
      workoutHistory: selectWorkoutLogHistory(current()),
    }, { enabled: true, consentAccepted: true, apiKey: 'fake-key', selectedModelId: 'deepseek-fixture', sceneConsent: { analysis: true } });
    for (const payload of [current().createBackup(), exportBackup(current(), now), uploaded, JSON.stringify(ai.messages)]) {
      expect(payload).not.toMatch(/workoutTrial|WorkoutTrial|63\.742/);
    }
    expect(current().workoutTrial).toBe(trial);
    await current().importBackup(JSON.stringify({ ...external, data: { ...external.data, workoutLogs: [] } }));
    await rehydrate();
    expect(current().workoutTrial).toEqual(trial);
    expect(check().status).toBe('review');
    storage.set(key, JSON.stringify({ version: USER_STATE_VERSION, state: migratePersistedState({}) }));
    await rehydrate();
    await current().importBackup(raw);
    await rehydrate();
    expect(current().workoutTrial).toBeNull();
    expect(stored()).not.toHaveProperty('workoutTrial');
  });
});
