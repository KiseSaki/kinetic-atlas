import { describe, expect, it } from 'vitest';
import { exerciseCatalog } from '@/services/custom-exercise-service';
import { createSkipRecord, workoutSetId } from '@/services/training-cycle-service';
import { prepareWorkoutLogRevision, resolveWorkoutLogHistory, resolveWorkoutVolumeTarget } from '@/services/workout-log-revision-service';
import {
  buildWorkoutQuestion, parseWorkoutQuestion, workoutQuestionChoices, type WorkoutQuestionData,
} from '@/services/workout-question-service';
import type { CustomExercise } from '@/types/exercise';
import type { ManualWorkoutLog, PlanWorkoutLog, TrainingPlan, WorkoutExerciseResult, WorkoutLog } from '@/types/training';

const planId = 'push-pull';
const sessionId = 'push';
const unitIds = [sessionId, 'pull', 'legs'];
const day = '2026-12-19';
const now = day + 'T09:35:00';
const last = { kind: 'last' as const, planId, sessionId };
const plan: TrainingPlan = {
  id: planId, name: '本机三分化', cycleNumber: 3, splitCount: 3, currentSessionIndex: 0, createdAt: now, updatedAt: now,
  sessions: unitIds.map((id, order) => ({ id, order, name: ['推力', '拉力', '腿部'][order]!, exercises: [] })),
};

function action(draftId: string, sets: number, done: number): WorkoutExerciseResult {
  const exerciseInstanceId = 'press';
  return {
    exerciseInstanceId, exerciseId: '0025', planExerciseId: 'slot',
    chineseNameSnapshot: '卧推', englishNameSnapshot: 'Bench Press', completed: done > 0, note: '私人备注',
    ...(done === 0 ? { skipped: true } : {
      plannedSetCount: sets, setModel: 'confirmed',
      sets: Array.from({ length: done }, (_, index) => ({
        id: workoutSetId({ draftId, exerciseInstanceId }, index), type: 'working' as const, reps: 8, weightKg: 60, confirmedAt: now,
      })),
    }),
  };
}

function entry(cycle: number, sets = 3, done = sets, unit = 0): PlanWorkoutLog {
  const id = 'l-' + cycle + '-' + unit;
  const sourceDraftId = 'd-' + id;
  const localDate = '2026-12-' + String(10 + cycle * 3 + unit);
  return {
    id, source: 'plan', sourceDraftId, planId, planSessionId: unitIds[unit]!, cycleNumber: cycle, completedCycle: unit === 2,
    sessionOrderSnapshot: unit, sessionNameSnapshot: plan.sessions[unit]!.name, planNameSnapshot: plan.name,
    localDate, startedAt: localDate + 'T08:30:00', completedAt: localDate + 'T09:20:00',
    targetSnapshot: { sessionIds: unitIds, isDeload: false, rows: [
      { planExerciseId: 'slot', originalExerciseId: '0025', exerciseId: '0025', originalSets: 3, targetSets: sets, type: 'working' },
    ] },
    exercises: [action(sourceDraftId, sets, done)],
  };
}

function data(logs: WorkoutLog[], plans: TrainingPlan[] = [plan]): WorkoutQuestionData {
  return { ...resolveWorkoutLogHistory(logs, []), plans };
}

describe('本机记录问句', () => {
  it('四条常用问句仅提取范围和候选词，拒绝歧义及次数越界', () => {
    expect(parseWorkoutQuestion('最近三次的最后一项做完了吗？')).toEqual({ kind: 'last', limit: 3, target: 'session' });
    expect(parseWorkoutQuestion('最近三次推日，最后一项做完了吗')).toMatchObject({ kind: 'last', limit: 3, sessionQuery: '推日' });
    expect(parseWorkoutQuestion('最近1次推日的原定末项做完了吗')).toMatchObject({ kind: 'last', limit: 1, target: 'original', sessionQuery: '推日' });
    expect(parseWorkoutQuestion('最近三次推日，原定末项做完没')).toEqual({ kind: 'last', limit: 3, target: 'original', sessionQuery: '推日' });
    for (const once of ['上次', '上一次']) {
      expect(parseWorkoutQuestion(once + '最后一项做完了吗')).toEqual({ kind: 'last', limit: 1, target: 'session' });
      expect(parseWorkoutQuestion(once + '哪组缺重量')).toEqual({ kind: 'missing', limit: 1 });
    }
    expect(parseWorkoutQuestion('哪组少记了重量？')).toEqual({ kind: 'missing' });
    expect(parseWorkoutQuestion('哪一组少记重量')).toEqual({ kind: 'missing' });
    expect(parseWorkoutQuestion('卧推最近五次怎样？')).toEqual({ kind: 'exercise', exerciseQuery: '卧推', limit: 5 });
    expect(parseWorkoutQuestion('最近 ２ 次卧推怎么样')).toMatchObject({ kind: 'exercise', exerciseQuery: '卧推', limit: 2 });
    expect(parseWorkoutQuestion('这一轮练到哪了')).toEqual({ kind: 'cycle' });
    expect(parseWorkoutQuestion('本轮练到哪了？')).toEqual({ kind: 'cycle' });
    expect(parseWorkoutQuestion('上一轮进度如何')).toEqual({ kind: 'cycle', previousCycle: true });
    expect(parseWorkoutQuestion('上一轮练到哪儿了')).toEqual({ kind: 'cycle', previousCycle: true });
    for (const query of ['最近0次卧推怎样', '卧推最近六次怎样', '最近三或五次推日的末项', '卧推最近三次或五次',
      '卧推和推举最近两次', '帮我制定下周计划', '哪组漏重，卧推最近三次怎样？']) {
      const parsed = parseWorkoutQuestion(query);
      expect(parsed.kind).toBeUndefined();
      expect(parsed.message).toBeTruthy();
    }
    const source = data([entry(1)]);
    expect(workoutQuestionChoices(source, { kind: 'last', planId, sessionQuery: '推日' })).toMatchObject({
      sessions: [{ id: sessionId, name: '推力' }], exercises: [],
    });
    expect(buildWorkoutQuestion(source, { kind: 'last' }).needs).toBe('plan');
    expect(buildWorkoutQuestion(source, { ...last, sessionId: 'deleted' }).needs).toBe('session');
    expect(buildWorkoutQuestion(source, { ...last, limit: 7 }).evidence).toEqual([]);
  });

  it('末项按开练快照对照 3、2、2 组，历史与当前计划互不覆盖，真实场数少于请求值照实列出', () => {
    const source = data([entry(2, 2, 1), entry(1, 3, 3), entry(3, 2, 0)]);
    const original = JSON.stringify(source);
    const result = buildWorkoutQuestion(source, last);
    expect(result.evidence.map(({ metrics }) => metrics)).toMatchObject([
      { status: 'skipped', originalSets: 3, targetSets: 2, completedSets: 0 },
      { status: 'partial', originalSets: 3, targetSets: 2, completedSets: 1 },
      { status: 'complete', originalSets: 3, targetSets: 3, completedSets: 3 },
    ]);
    expect(result.facts).toEqual(['做完 1 次', '部分完成 1 次', '明确跳过 1 次']);
    expect(buildWorkoutQuestion(source, { ...last, limit: 1 }).evidence.map(({ logId }) => logId)).toEqual(['l-3-0']);
    expect(buildWorkoutQuestion(source, { ...last, limit: 5 }).range).toContain('实有 3 场');
    expect(JSON.stringify(source)).toBe(original);
    expect(JSON.stringify(result)).not.toContain('私人备注');
  });

  it('原定末项被裁时不把它算成明确跳过，替换和临时追加不能冒充原动作完成', () => {
    const clipped = entry(1);
    clipped.targetSnapshot!.rows.push({ planExerciseId: 'end', exerciseId: '0289', originalExerciseId: '0289', originalSets: 2, targetSets: 0, type: 'working' });
    clipped.exercises.push({ ...action(clipped.sourceDraftId!, 2, 0), exerciseId: '0289', planExerciseId: 'end', exerciseInstanceId: 'end' });
    const changed = entry(2, 2);
    changed.targetSnapshot!.rows[0]!.exerciseId = '0289';
    Object.assign(changed.exercises[0]!, { exerciseId: '0289', chineseNameSnapshot: '替换的卧推', source: { kind: 'replacement', originalExerciseId: '0025' } });
    const extra: WorkoutExerciseResult = { ...action(changed.sourceDraftId!, 3, 3), source: { kind: 'temporary' },
      exerciseInstanceId: 'added', chineseNameSnapshot: '追加卧推' };
    delete extra.planExerciseId;
    changed.exercises.push(extra);
    const source = data([clipped, changed]);
    expect(buildWorkoutQuestion(source, last).evidence.map((item) => item.metrics)).toMatchObject([
      { status: 'complete', targetSets: 2, completedSets: 2, addedCount: 1, replaced: true },
      { status: 'complete', targetSets: 3, completedSets: 3 },
    ]);
    const original = buildWorkoutQuestion(source, { ...last, target: 'original' });
    expect(original.evidence.map((item) => item.metrics)).toMatchObject([
      { status: 'omitted', originalSets: 3, targetSets: 2, completedSets: 0, replaced: true },
      { status: 'omitted', originalSets: 2, targetSets: 0, completedSets: 0 },
    ]);
    expect(original.evidence[0]!.facts.join(' ')).toContain('替换的卧推');
    expect(original.evidence[0]!.facts.join(' ')).toContain('临时追加 · 追加卧推');
    expect(original.evidence[0]!.title).toContain('已替换');
    expect(original.evidence[0]!.facts).toContain('该位置目标 2 组，替换动作完成 2 组。');
    expect(original.evidence[1]!.title).toContain('未安排');
    const old = entry(4);
    delete old.targetSnapshot;
    const four = buildWorkoutQuestion(data([clipped, changed, entry(3), old]), { ...last, target: 'original', limit: 4 });
    expect(four.facts).toEqual(['做完 1 次', '已替换 1 次', '未安排 1 次', '资料不足 1 次']);
  });

  it('中途替换按原始目标位置分段核对，单侧和额外组不补位，旧日志与冲突保持未知', () => {
    const mixed = entry(1, 3, 1);
    mixed.exercises[0]!.plannedSetCount = 1;
    const exerciseInstanceId = 'part2';
    const scope = { draftId: mixed.sourceDraftId!, exerciseInstanceId };
    mixed.exercises.push({
      ...action(scope.draftId, 2, 1), exerciseId: '0289', exerciseInstanceId, chineseNameSnapshot: '新卧推',
      source: { kind: 'replacement', originalExerciseId: '0025' },
      sets: [
        { id: workoutSetId(scope, 0), type: 'working', confirmedAt: now, reps: 8, weightKg: 20 },
        { id: workoutSetId(scope, 1), type: 'working', confirmedAt: now, split: { left: { confirmed: true, reps: 5 }, right: {}, endedWith: 'left' } },
        { id: workoutSetId(scope, 2), type: 'working', confirmedAt: now, reps: 9, weightKg: 10 },
      ],
    });
    const unknown = entry(2);
    delete unknown.targetSnapshot;
    const split = data([mixed, unknown], []);
    expect(workoutQuestionChoices(split, { planId }).plans).toMatchObject([{ id: planId, deleted: true }]);
    expect(buildWorkoutQuestion(split, last).evidence).toMatchObject([
      { canExplain: false, metrics: { status: 'unknown', completedSets: null } },
      { metrics: { status: 'partial', completedSets: 2, replaced: true } },
    ]);
    const original = buildWorkoutQuestion(split, { ...last, target: 'original' });
    expect(original.evidence[1]?.metrics).toMatchObject({ completedSets: 1 });
    expect(original.facts).toEqual(['部分完成 1 次', '资料不足 1 次']);
    const changes = [1, 2].map((n) => ({
      id: 'edit-' + n, parentId: null, logId: mixed.id, createdAt: now,
      changes: { sets: [{ exerciseKey: 'instance:press', setId: mixed.exercises[0]!.sets![0]!.id, weightKg: 60 + n }] },
    }));
    const history = resolveWorkoutLogHistory([mixed], changes);
    expect(buildWorkoutQuestion({ ...history, plans: [] }, last).evidence[0]).toMatchObject({
      canExplain: false, metrics: { status: 'unknown' },
    });
  });

  it('只核对已做侧缺重，零、缺次数、热身、计时、单侧未做和未确认行不列为缺重，修订后重查清空', () => {
    const log = entry(1);
    log.exercises[0]!.sets = [
      { id: 'warm', confirmedAt: now, type: 'warmup', reps: 10 },
      { id: 'time', confirmedAt: now, type: 'timed', durationSeconds: 35 },
      { id: 'missing-reps', type: 'working', confirmedAt: now, confirmedFromLegacy: true, weightKg: 0 },
      { id: 'draft', type: 'working', reps: 8 },
      { id: 'sides', type: 'drop', confirmedAt: now, split: { left: { reps: 5, confirmed: true, weightKg: 0 }, right: { reps: 6, confirmed: true } } },
      { id: 'single', type: 'working', confirmedAt: now, split: { left: { reps: 5, confirmed: true, weightKg: 0 }, right: {}, endedWith: 'left' } },
    ];
    const source = data([log]);
    const answer = buildWorkoutQuestion(source, { kind: 'missing' });
    expect(answer.volumeGaps).toMatchObject({ groupCount: 1, fieldCount: 1 });
    expect(answer.evidence).toMatchObject([{ metrics: { kind: 'missing', side: 'right', field: 'weightKg', setNumber: 5, reps: 6 } }]);
    const gap = answer.evidence[0]!.gap!;
    const view = source.byLog!.get(log.id);
    const located = resolveWorkoutVolumeTarget(view, gap.target!);
    if (located.status !== 'ready') throw new Error('应能定位右侧');
    const patch = prepareWorkoutLogRevision(view, { kind: 'edit', logId: log.id, expectedHeadId: located.expectedHeadId,
      changes: { sets: [{ exerciseKey: located.target.exerciseKey, setId: located.target.setId, side: 'right', weightKg: 0 }] } }, 'fill', now);
    if (patch.status !== 'ready') throw new Error('应能补记右侧');
    const updated = { ...resolveWorkoutLogHistory([log], [patch.revision]), plans: [] };
    expect(buildWorkoutQuestion(updated, { kind: 'missing' })).toMatchObject({ evidence: [], volumeGaps: { items: [], fieldCount: 0 } });
    expect(buildWorkoutQuestion(source, { kind: 'missing' }).evidence[0]!.id).toBe(gap.key);
    const legacy = entry(2);
    delete legacy.exercises[0]!.sets;
    delete legacy.exercises[0]!.setModel;
    const history = data([log, legacy]);
    expect(buildWorkoutQuestion(history, { kind: 'missing', limit: 1 })).toMatchObject({
      evidence: [{ canExplain: false, gap: { kind: 'legacy' } }], volumeGaps: { legacyCount: 1, fieldCount: 0 },
    });
  });

  it('同名自建按 ID 选取，支持已归档、同日多场、实做来源与所查动作单独缺项', () => {
    const custom: CustomExercise = {
      id: 'custom-1', chineseName: '卧推', equipment: 'barbell', exerciseType: 'compound',
      muscleId: 'pectoralis-major', laterality: 'bilateral', createdAt: now, updatedAt: now,
    };
    const catalog = exerciseCatalog([custom, { ...custom, id: 'custom-2', archivedAt: now }]);
    const other = action('other', 1, 1);
    delete other.sets![0]!.weightKg;
    const row = { ...action('row', 1, 1), exerciseId: custom.id, exerciseInstanceId: 'local' };
    const sameName = { ...row, exerciseId: 'custom-2', exerciseInstanceId: 'another' };
    const a = { ...entry(1), localDate: day, completedAt: now, exercises: [other, row, sameName] };
    const b = { id: 'free', source: 'free' as const, localDate: day, sourceDraftId: 'free', startedAt: now, completedAt: day + 'T08:50:00', exercises: [row] };
    const manual: ManualWorkoutLog = { id: 'manual', source: 'manual', entryId: 'manual', localDate: day, recordedAt: now,
      exercises: [{ ...row, setModel: 'manual', sets: [{ id: 'm', type: 'working', reps: 8 }] }] };
    const source = { ...data([manual, b, a]), catalog };
    const choices = workoutQuestionChoices(source, { exerciseQuery: '卧推' }).exercises;
    expect(choices).toHaveLength(3);
    expect(new Set(choices.map(({ label }) => label)).size).toBe(3);
    expect(choices.find(({ id }) => id === 'custom-2')).toMatchObject({ archived: true, custom: true, count: 1 });
    expect(buildWorkoutQuestion(source, { kind: 'exercise' }).needs).toBe('exercise');
    const answer = buildWorkoutQuestion(source, { kind: 'exercise', exerciseId: custom.id, limit: 5 });
    expect(answer.evidence.map(({ logId }) => logId)).toEqual([a.id, b.id, manual.id]);
    expect(answer.evidence.map(({ metrics }) => metrics)).toMatchObject([
      { source: 'plan', effectiveSets: 1, volumeKg: 480 }, { source: 'free', volumeKg: 480 }, { source: 'manual', volumeComplete: false },
    ]);
    expect(answer.evidence[0]?.sessionLabel).toContain('当日第 2 场');
    expect(answer.evidence[2]?.sessionLabel).not.toContain('完成');
    expect(answer.volumeGaps?.items).toMatchObject([{ logId: manual.id }]);
    expect(buildWorkoutQuestion(source, { kind: 'exercise', exerciseId: custom.id, limit: 1 }).volumeGaps?.items).toEqual([]);
    expect(JSON.stringify(answer)).not.toContain('custom-2');
  });

  it('同一轮跨周核对单元与实际目标，跳过不推进，补录和自由训练不计计划进度，已删计划不显示下一练', () => {
    const logs = [entry(2, 3, 2), entry(2, 2, 1, 1), entry(2, 3, 3, 2)];
    logs[0]!.localDate = '2026-11-29';
    const skip = createSkipRecord({ ...plan, cycleNumber: 2 }, plan.sessions[1]!, '私人跳过原因', now, day);
    const source = { ...data([...logs, { source: 'manual', id: 'manual', entryId: 'manual', localDate: day, recordedAt: now, exercises: logs[0]!.exercises },
      { id: 'free', sourceDraftId: 'free', source: 'free', localDate: day, startedAt: now, completedAt: now, exercises: logs[0]!.exercises }]), skips: [skip] };
    const current = buildWorkoutQuestion(source, { kind: 'cycle', planId });
    expect(current).toMatchObject({ currentCycle: 3, previousCycle: 2, evidence: [] });
    expect(current.message).toContain('还没有打卡');
    const previous = buildWorkoutQuestion(source, { kind: 'cycle', planId, cycleNumber: 2 });
    expect(previous.evidence).toHaveLength(3);
    const facts = previous.facts.join(' ');
    expect(facts).toContain('3/3 个单元');
    expect(facts).toContain('原定 9 组，本次目标共 8 组，实际完成 6 组');
    expect(facts).toContain('1 次跳过');
    expect(JSON.stringify(previous)).not.toContain(skip.reason);
    const deleted = buildWorkoutQuestion({ ...source, plans: [] }, { kind: 'cycle', planId });
    expect(deleted.facts.join(' ')).not.toContain('下一练');
    expect(buildWorkoutQuestion(data([logs[0]!, logs[2]!]), { kind: 'cycle', planId, cycleNumber: 2 }).facts.join(' ')).toContain('2/3 个单元');
    expect(buildWorkoutQuestion(source, { kind: 'cycle', planId, cycleNumber: 4 }).evidence).toEqual([]);
  });

  it('同动作四组变一组保留实际容量，组数和组型不一致时不合成容量比较', () => {
    const earlier = entry(1, 4);
    const latest = entry(2, 1);
    const selection = { kind: 'exercise' as const, exerciseId: '0025', limit: 2 };
    const result = buildWorkoutQuestion(data([earlier, latest]), selection);
    expect(result.evidence.map(({ metrics }) => metrics)).toMatchObject([{ volumeKg: 480 }, { volumeKg: 1920 }]);
    expect(result.evidence[0]?.facts).toContain('最高有记录负重的一组 · 60 kg × 8 次');
    expect(result.facts.join(' ')).toContain('4 组到 1 组');
    expect(result.facts.join(' ')).toContain('单组成绩可打开原记录核对');
    expect(result.facts.join(' ')).not.toContain('容量从');

    const previousOne = entry(1, 1);
    const compare = () => buildWorkoutQuestion(data([previousOne, latest]), selection).facts.join(' ');
    expect(compare()).toContain('容量从 480 kg 到 480 kg');
    previousOne.exercises[0]!.sets![0]!.type = 'drop';
    expect(compare()).not.toContain('容量从');
  });
});
