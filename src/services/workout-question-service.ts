import { sameWorkoutEvidenceComposition } from '@/services/ai-workout-composition';
import { customExerciseNameKey, exerciseCatalog, type ExerciseCatalog } from '@/services/custom-exercise-service';
import { readWorkoutExerciseSession, workoutExerciseHistoryLogs } from '@/services/statistics-service';
import { isRecordedWorkoutExercise, newestWorkoutLogs, summarizeWorkoutLogWithVolumeCoverage, workoutExerciseModes } from '@/services/training-cycle-service';
import { projectWorkoutGoals, totalWorkoutGoals, workoutCycleCoverage } from '@/services/workout-goal-service';
import {
  workoutSessionLabel, workoutVolumeGaps, type WorkoutLogRevisionView, type WorkoutVolumeGap, type WorkoutVolumeGaps,
} from '@/services/workout-log-revision-service';
import { workoutReviewChoices } from '@/services/workout-review-service';
import { recordedWorkoutSetSides } from '@/services/workout-set-sides';
import type { PlanWorkoutLog, TrainingPlan, WorkoutExerciseResult, WorkoutLog, WorkoutSetSide, WorkoutSkip } from '@/types/training';

export type WorkoutQuestionKind = 'last' | 'missing' | 'exercise' | 'cycle';
type LastTarget = 'session' | 'original';
type LastStatus = 'complete' | 'partial' | 'skipped' | 'omitted' | 'unknown';

export interface WorkoutQuestionSelection {
  kind: WorkoutQuestionKind;
  planId?: string;
  sessionId?: string;
  exerciseId?: string;
  limit?: number;
  target?: LastTarget;
  cycleNumber?: number;
}

/** 日志和分支取自同一次生效历史投影。查询不读取草稿或写入用户状态。 */
export interface WorkoutQuestionData {
  logs: readonly WorkoutLog[];
  plans: readonly TrainingPlan[];
  skips?: readonly WorkoutSkip[];
  catalog?: ExerciseCatalog;
  byLog?: ReadonlyMap<string, WorkoutLogRevisionView>;
}

export type WorkoutQuestionMetrics =
  | { kind: 'last'; target: LastTarget; status: LastStatus; originalSets: number | null; targetSets: number | null;
      completedSets: number | null; replaced: boolean | null; addedCount: number }
  | { kind: 'missing'; field: 'weightKg' | 'reps' | null; setNumber: number | null; side?: WorkoutSetSide; reps?: number; weightKg?: number }
  | { kind: 'exercise'; source: WorkoutLog['source']; effectiveSets: number | null; groupCountsKnown: boolean;
      timedSeconds: number; volumeKg: number | null; volumeComplete: boolean; maxWeightKg: number | null; mode: string | null }
  | { kind: 'cycle'; originalSets: number | null; targetSets: number | null; completedSets: number | null;
      partialSideSets: number | null; extraSets: number | null };

export interface WorkoutQuestionEvidence {
  id: string;
  logId: string;
  localDate: string;
  sessionLabel: string;
  title: string;
  facts: string[];
  metrics: WorkoutQuestionMetrics;
  canExplain: boolean;
  canOpenLog?: false;
  gap?: WorkoutVolumeGap;
}

export interface WorkoutQuestionResult {
  selection: WorkoutQuestionSelection;
  title: string;
  range: string;
  facts: string[];
  evidence: WorkoutQuestionEvidence[];
  volumeGaps?: WorkoutVolumeGaps;
  currentCycle?: number;
  previousCycle?: number;
  needs?: 'plan' | 'session' | 'exercise';
  message?: string;
}

interface ParsedWorkoutQuestion {
  kind?: WorkoutQuestionKind;
  limit?: number;
  sessionQuery?: string;
  exerciseQuery?: string;
  target?: LastTarget;
  previousCycle?: boolean;
  message?: string;
}

const digits: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5 };
const validLimit = (limit: number) => Number.isInteger(limit) && limit >= 1 && limit <= 5;
const limitMessage = '请选择最近 1 至 5 次中的一个范围。';

/** 只识别支持的问法。短句中的名称仅供缩小候选，不能直接作为日志身份。 */
export function parseWorkoutQuestion(text: string): ParsedWorkoutQuestion {
  const query = text.normalize('NFKC').replace(/[\s，,。！？!?]/gu, '')
    .replace(/^(?:请)?(?:帮我|我想)?(?:看看|查一下|查查|问一下)?/u, '').replace(/上一?次/gu, '最近1次');
  const counts = [...query.matchAll(/([+-]?\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百]+)(?:次|场)/gu)];
  const count = counts[0]?.[1];
  const limit = count === undefined ? undefined : digits[count] ?? Number(count);
  if (counts.length > 1 || limit !== undefined && !validLimit(limit)
    || /[0-9一二两三四五六七八九十](?:或是?|到|至|还是|[-~、])[0-9一二两三四五六七八九十]+[场次]/u.test(query)) return { message: limitMessage };
  const range = limit === undefined ? {} : { limit };
  const stripped = query.replace(counts[0]?.[0] ?? '', '').replace(/最近|近来|这几|过去|近/gu, '');
  const unclear = { message: '请一次只查一个问题，或选择下面的常用问法。' };
  if (/还是|或者|以及|和|、|或/u.test(stripped)) return unclear;
  if (/^(?:本轮|这(?:一)?轮|当前轮|上(?:一)?轮)(?:训练)?(?:练到哪儿?了?|进度(?:如何|怎样|怎么样)?|情况|怎么样|怎样|练了多少)$/u.test(query)) {
    return { kind: 'cycle', ...(query.startsWith('上') ? { previousCycle: true } : {}) };
  }
  if (/^(?:哪(?:一|些)?组|哪些训练)?(?:少记|漏记?|没记|未记|没有记|没填|缺少?|未填)(?:了)?(?:重量|重)(?:的组)?$/u.test(stripped)
    || /^(?:哪(?:一|些)?组)?重量(?:未记|漏记|没记|没填|缺失)$/u.test(stripped)) return { kind: 'missing', ...range };
  if (/哪(?:一|些)?组|缺少?重|少记|漏记?重/u.test(stripped)) return unclear;
  const last = /^(.*?)(?:的)?(原定|原计划|本次目标|本次)?(?:的)?(?:最后一项|最后一个动作|末项)(?:做完了?吗?|完成了?吗?|做完没有?|有没有做完|完成情况)?$/u.exec(stripped);
  if (last) {
    const sessionQuery = last[1]!.replace(/^(?:我的|的)/u, '').replace(/的$/u, '');
    return { kind: 'last', ...range, target: last[2]?.startsWith('原') ? 'original' : 'session', ...(sessionQuery ? { sessionQuery } : {}) };
  }
  const action = /^(.*?)(?:的)?(?:表现)?(?:怎样|怎么样|如何|表现|情况|训练记录)$/u.exec(stripped);
  if (action || count !== undefined) {
    const exerciseQuery = (action?.[1] ?? stripped).replace(/^(?:我的|的)/u, '').replace(/的$/u, '');
    if (/本周|本月|本轮|上轮|末项|最后一项/u.test(exerciseQuery)) return unclear;
    return { kind: 'exercise', ...range, ...(exerciseQuery ? { exerciseQuery } : {}) };
  }
  return unclear;
}

function exerciseName(exercise: WorkoutExerciseResult) {
  return exercise.chineseNameSnapshot?.trim() || exercise.englishNameSnapshot?.trim() || exercise.exerciseId;
}

function questionExercises(logs: readonly WorkoutLog[], catalog: ExerciseCatalog, query: string) {
  const actions = new Map<string, { id: string; name: string; custom: boolean; archived: boolean; count: number; latest: string; matches: boolean }>();
  const needle = customExerciseNameKey(query);
  for (const log of logs) {
    const seen = new Set<string>();
    for (const row of log.exercises) {
      if (!isRecordedWorkoutExercise(row)) continue;
      const id = row.exerciseId;
      const item = catalog.byId.get(id);
      const name = exerciseName(row);
      const action = actions.get(id) ?? {
        id, name, custom: catalog.customById.has(id), archived: !!catalog.customById.get(id)?.archivedAt,
        count: 0, latest: log.localDate, matches: !needle,
      };
      if (!seen.has(id)) action.count++;
      seen.add(id);
      action.matches ||= [name, row.englishNameSnapshot, item?.chineseName, item?.name, id]
        .some((value) => value && customExerciseNameKey(value).includes(needle));
      actions.set(id, action);
    }
  }
  const names = new Map<string, number>();
  const numbered = new Map<string, number>();
  for (const { name } of actions.values()) names.set(name, (names.get(name) ?? 0) + 1);
  return [...actions.values()].flatMap(({ matches, latest, ...item }) => {
    const { name, custom, archived } = item;
    const ordinal = (numbered.get(name) ?? 0) + 1;
    numbered.set(name, ordinal);
    if (!matches) return [];
    const label = [name, custom ? '自建' : '', archived ? '已归档' : '',
      names.get(name)! > 1 ? '同名 ' + ordinal + ' · 最近 ' + latest : ''].filter(Boolean).join(' · ');
    return [{ ...item, label }];
  });
}

interface WorkoutQuestionFilter { kind?: WorkoutQuestionKind; planId?: string; sessionQuery?: string; exerciseQuery?: string }

function planScope(data: WorkoutQuestionData, planId?: string) {
  const plan = data.plans.find((item) => item.id === planId);
  const logs = newestWorkoutLogs(data.logs).filter((log): log is PlanWorkoutLog => log.source === 'plan' && log.planId === planId);
  const skips = data.skips?.filter((skip) => skip.planId === planId) ?? [];
  const sessions = new Map(plan?.sessions.map((session) => [session.id, session.name.trim() || '第 ' + (session.order + 1) + ' 练']));
  for (const entry of [...logs, ...skips]) if (!sessions.has(entry.planSessionId)) {
    sessions.set(entry.planSessionId, entry.sessionNameSnapshot.trim() || '第 ' + (entry.sessionOrderSnapshot + 1) + ' 练');
  }
  const cycles = [...new Set([...logs, ...skips].map(({ cycleNumber }) => cycleNumber))];
  if (plan && !cycles.includes(plan.cycleNumber)) cycles.push(plan.cycleNumber);
  cycles.sort((left, right) => right - left);
  const currentCycle = plan?.cycleNumber ?? cycles[0];
  const previous = (cycle: number | undefined) => cycles.find((number) => cycle !== undefined && number < cycle
    && logs.some((log) => log.cycleNumber === number && log.completedCycle));
  return { plan, logs, skips, sessions, cycles, currentCycle, previous };
}

export function workoutQuestionChoices(data: WorkoutQuestionData, filter: WorkoutQuestionFilter = {}) {
  const plans = workoutReviewChoices(data.logs, data.plans);
  for (const skip of data.skips ?? []) if (!plans.some(({ id }) => id === skip.planId)) {
    plans.push({ id: skip.planId, name: skip.planNameSnapshot || '历史计划', deleted: true });
  }
  const scope = planScope(data, filter.planId);
  const choices = [...scope.sessions].map(([id, name]) => ({ id, name }));
  const query = customExerciseNameKey(filter.sessionQuery ?? '');
  const matching = (term: string) => choices.filter(({ name }) => customExerciseNameKey(name).includes(term));
  const exact = matching(query);
  const sessions = exact.length || !query ? exact : matching(query.replace(/(?:训练)?日$/u, '') || query);
  const exercises = !filter.kind || filter.kind === 'exercise'
    ? questionExercises(newestWorkoutLogs(data.logs), data.catalog ?? exerciseCatalog(), filter.exerciseQuery ?? '') : [];
  return { plans, sessions, exercises, cycles: scope.cycles, currentCycle: scope.currentCycle, previousCycle: scope.previous(scope.currentCycle) };
}

const questions: Record<WorkoutQuestionKind, string> = {
  last: '最后一项做完了吗', missing: '哪组少记了重量', exercise: '最近几次练得怎样', cycle: '这一轮练到哪了',
};
const statuses: Record<LastStatus | 'replaced', string> = {
  complete: '做完', partial: '部分完成', skipped: '明确跳过', replaced: '已替换', omitted: '未安排', unknown: '资料不足',
};

// 原动作没被安排时，区分整个位置被裁掉与改由其他动作完成。
function lastDisplayStatus(metrics: Extract<WorkoutQuestionMetrics, { kind: 'last' }>) {
  return metrics.target === 'original' && metrics.status === 'omitted' && metrics.replaced && (metrics.targetSets ?? 0) > 0
    ? 'replaced' : metrics.status;
}

function evidenceContext(data: WorkoutQuestionData) {
  const ordered = newestWorkoutLogs(data.logs);
  const days = new Map<string, WorkoutLog[]>();
  const duplicates = new Set<string>();
  const byId = new Map<string, WorkoutLog>();
  for (const log of ordered) {
    if (byId.has(log.id)) duplicates.add(log.id);
    byId.set(log.id, log);
    const day = days.get(log.localDate) ?? [];
    day.push(log);
    days.set(log.localDate, day);
  }
  function issue(id: string) {
    const view = data.byLog?.get(id);
    if (!id || duplicates.has(id) || view?.duplicateLogId) return '记录标识重复或缺失，无法唯一定位。';
    if (view && view.branches.length > 1) return '本场更正有冲突，请先打开记录核对分支。';
    return undefined;
  }
  function evidence(log: WorkoutLog, title: string, facts: string[], metrics: WorkoutQuestionMetrics, available: boolean, gap?: WorkoutVolumeGap): WorkoutQuestionEvidence {
    const problem = issue(log.id);
    const blocked = !log.id || duplicates.has(log.id) || data.byLog?.get(log.id)?.duplicateLogId === true;
    return {
      id: gap?.key ?? (blocked ? JSON.stringify([log.id, ordered.indexOf(log)]) : log.id),
      logId: log.id, localDate: log.localDate, sessionLabel: gap?.sessionLabel ?? workoutSessionLabel(log, days.get(log.localDate)!),
      title, facts: problem ? [problem, ...facts] : facts, metrics, canExplain: available && !problem,
      ...(blocked ? { canOpenLog: false } : {}), ...(gap ? { gap } : {}),
    };
  }
  return { ordered, byId, evidence, issue };
}

type EvidenceContext = ReturnType<typeof evidenceContext>;

/** 末项取开练快照，追加动作和后来调过的显示顺序都不改变目标。 */
function lastExercise(log: PlanWorkoutLog, target: LastTarget, catalog: ExerciseCatalog, context: EvidenceContext) {
  const additions = log.exercises.filter((row) => row.source?.kind === 'temporary');
  const added = additions.length ? ['临时追加 · ' + additions.map(exerciseName).join('、')] : [];
  const goals = projectWorkoutGoals(log);
  const original = target === 'original';
  const goal = original ? goals?.rows.at(-1) : goals?.rows.filter((item) => item.targetSets > 0).at(-1);
  const base = { kind: 'last' as const, target, addedCount: additions.length };
  if (!goal || context.issue(log.id)) return context.evidence(log, '资料不足',
    [...(!goal ? ['缺少开练时的目标明细，无法确定末项。'] : []), ...added],
    { ...base, status: 'unknown', originalSets: null, targetSets: null, completedSets: null, replaced: null }, false);
  const { originalExerciseId, exerciseId, planExerciseId, targetSets, originalSets } = goal;
  const rows = log.exercises.filter((row) => row.source?.kind !== 'temporary' && row.planExerciseId === planExerciseId);
  const name = (id: string) => {
    const row = rows.find((item) => item.exerciseId === id);
    return row ? exerciseName(row) : catalog.byId.get(id)?.chineseName || '历史动作';
  };
  const alternatives = [...new Set([exerciseId, ...rows.map((row) => row.exerciseId)])].filter((id) => id !== originalExerciseId);
  const replaced = alternatives.length > 0;
  const relevant = original ? rows.filter((item) => item.exerciseId === originalExerciseId) : rows;
  const performed = relevant.filter(isRecordedWorkoutExercise);
  // 同一计划行可以中途换动作。原定口径只累计原动作的目标组，不拿替代动作补位。
  const credit = original && replaced
    ? projectWorkoutGoals({ ...log, exercises: relevant })?.rows.find((row) => row.planExerciseId === planExerciseId)
    : goal;
  let status: LastStatus;
  if (targetSets === 0 || original && replaced && !relevant.length) status = 'omitted';
  else if (relevant.length && relevant.every((item) => item.skipped)) status = 'skipped';
  else if (!performed.length || !credit || !log.sourceDraftId || performed.some((item) => !item.exerciseInstanceId
    || item.setModel !== 'confirmed' || item.plannedSetCount === undefined)) status = 'unknown';
  else status = credit.completedSets >= (original ? originalSets : targetSets) ? 'complete' : 'partial';
  const completedSets = status === 'unknown' ? null : credit?.completedSets ?? 0;
  const metrics = { ...base, status, originalSets, targetSets, completedSets, replaced };
  const display = lastDisplayStatus(metrics);
  const title = name(original ? originalExerciseId : exerciseId) + ' · ' + statuses[display];
  const facts = display === 'replaced' ? [
    `原定 ${originalSets} 组，本次改练${alternatives.map(name).join('、')}。`,
    `该位置目标 ${targetSets} 组，替换动作完成 ${goal.completedSets} 组。`,
    ...added,
  ] : [
    `原定 ${originalSets} 组 · 本次目标 ${targetSets} 组`,
    ...(replaced ? [`原定 ${name(originalExerciseId)}，替换为 ${alternatives.map(name).join('、')}`] : []),
    ...(targetSets === 0 ? ['本次开练时未安排这一项。'] : []),
    ...(completedSets === null ? ['无法核实对应组的完成情况。']
      : [`${original ? '原动作' : '本次目标'}完成 ${completedSets} 组`]),
    ...(original && replaced ? [`含替换动作在内，本次目标完成 ${goal.completedSets}/${targetSets} 组。`] : []),
    ...(credit?.partialSideSets ? [`另有 ${credit.partialSideSets} 组只做一侧。`] : []),
    ...added,
  ];
  return context.evidence(log, title, facts, metrics, status !== 'unknown');
}

function lastQuestion(
  result: WorkoutQuestionResult, scope: ReturnType<typeof planScope>, context: EvidenceContext, catalog: ExerciseCatalog,
) {
  const { sessionId, target = 'session', limit = 3 } = result.selection;
  if (!sessionId || !scope.sessions.has(sessionId)) return {
    ...result, needs: 'session' as const, message: '请选择要核对的训练单元。',
  };
  const logs = scope.logs.filter((log) => log.planSessionId === sessionId).slice(0, limit);
  result.title = target === 'original' ? '原定最后一项做完了吗' : '本次目标最后一项做完了吗';
  result.range = `${scope.sessions.get(sessionId)} · 最近 ${limit} 次 · 实有 ${logs.length} 场`;
  result.evidence = logs.map((log) => lastExercise(log, target, catalog, context));
  if (!logs.length) result.message = '该单元还没有打卡记录。';
  else result.facts = Object.entries(statuses).flatMap(([status, label]) => {
    const count = result.evidence.filter(({ metrics }) => metrics.kind === 'last' && lastDisplayStatus(metrics) === status).length;
    return count ? [`${label} ${count} 次`] : [];
  });
  return result;
}

function missingQuestion(result: WorkoutQuestionResult, context: EvidenceContext) {
  const { limit } = result.selection;
  const logs = limit === undefined ? context.ordered : context.ordered.slice(0, limit);
  const gaps = workoutVolumeGaps(logs, context.ordered, { field: 'weightKg' });
  result.volumeGaps = gaps;
  result.range = limit ? `最近 ${limit} 次 · 实有 ${logs.length} 场` : `全部 ${logs.length} 场训练`;
  result.evidence = gaps.items.map((gap) => {
    const { field, reps, weightKg, setNumber, side } = gap;
    const label = field === 'reps' ? '未记次数' : field === 'weightKg' ? '未记重量' : '旧记录没有逐组数据';
    const title = ['第 ' + gap.exerciseNumber + ' 项', gap.exerciseName, setNumber ? '第 ' + setNumber + ' 组' : '', side === 'left' ? '左侧' : side ? '右侧' : '', label]
      .filter(Boolean).join(' · ');
    const facts = [reps !== undefined ? reps + ' 次' : '', weightKg !== undefined ? weightKg + ' kg' : '', gap.reason ?? ''].filter(Boolean);
    return context.evidence(context.byId.get(gap.logId)!, title, facts, {
      kind: 'missing', field: field ?? null, setNumber: setNumber ?? null, ...(side ? { side } : {}),
      ...(reps === undefined ? {} : { reps }), ...(weightKg === undefined ? {} : { weightKg }),
    }, !!gap.target, gap);
  });
  if (!gaps.items.length) result.message = logs.length ? '这个范围内没有发现缺少重量的实做组。' : '还没有打卡记录。';
  return result;
}


function exerciseQuestion(result: WorkoutQuestionResult, context: EvidenceContext) {
  const { exerciseId, limit = 5 } = result.selection;
  const logs = exerciseId ? workoutExerciseHistoryLogs(context.ordered, exerciseId).slice(0, limit) : [];
  if (!exerciseId || !logs.length) return {
    ...result, needs: 'exercise' as const, message: exerciseId ? '找不到该动作的实做记录，请重新选择。' : '请选择具体动作，同名动作分开查询。',
  };
  result.range = `最近 ${limit} 次 · 实有 ${logs.length} 场`;
  result.volumeGaps = workoutVolumeGaps(logs, context.ordered, { exerciseId });
  const sessions = logs.map((log) => readWorkoutExerciseSession(log, exerciseId)!);
  result.evidence = logs.map((log, index) => {
    const session = sessions[index]!;
    const { rows, totalSets, timedSeconds, totalVolumeKg, volumeComplete, groupCountsKnown } = session;
    const mode = workoutExerciseModes(rows);
    const groups = rows.flatMap(({ sets }) => sets.flatMap((set) => {
      if (set.type === 'timed' || set.type === 'warmup') return [];
      return (set.split ? recordedWorkoutSetSides(set) : [{ side: undefined, weightKg: set.weightKg, reps: set.reps }])
        .flatMap(({ side, weightKg, reps }) => weightKg !== undefined && Number.isFinite(weightKg) && weightKg >= 0 ? [{ side, weightKg, reps }] : []);
    }));
    const heaviest = groups.reduce<(typeof groups)[number] | undefined>((best, group) =>
      !best || group.weightKg > best.weightKg ? group : best, undefined);
    const side = heaviest?.side === 'left' ? ' · 左侧' : heaviest?.side === 'right' ? ' · 右侧' : '';
    const title = (log.source === 'plan' ? '计划训练' : log.source === 'free' ? '自由训练' : '补录训练') + ' · ' + rows[0]!.name;
    const facts = [
      totalSets === null ? '有效组数未记录' : `${groupCountsKnown ? '' : '已知 '}${totalSets} 个有效组`,
      ...(timedSeconds ? [`计时 ${timedSeconds} 秒`] : []),
      ...(heaviest ? [`最高有记录负重的一组 · ${heaviest.weightKg} kg${heaviest.reps === undefined ? ' · 次数未记' : ` × ${heaviest.reps} 次`}${side}`] : []),
      ...(totalVolumeKg === null ? [] : [`${volumeComplete ? '' : '已知'}容量 ${totalVolumeKg} kg`]),
      ...(!volumeComplete ? ['容量记录不全。'] : []),
    ];
    return context.evidence(log, title, facts, {
      kind: 'exercise', source: log.source, effectiveSets: totalSets, groupCountsKnown, timedSeconds,
      volumeKg: totalVolumeKg, volumeComplete, maxWeightKg: heaviest?.weightKg ?? null, mode,
    }, mode !== null);
  });
  const [latest, previous] = result.evidence;
  if (latest && previous && latest.metrics.kind === 'exercise' && previous.metrics.kind === 'exercise') {
    const a = latest.metrics;
    const b = previous.metrics;
    if (a.groupCountsKnown && b.groupCountsKnown && a.effectiveSets !== null && b.effectiveSets !== null && a.effectiveSets !== b.effectiveSets) {
      result.facts.push(`最近两场有效组从 ${b.effectiveSets} 组到 ${a.effectiveSets} 组。`);
    }
    if (!latest.canExplain || !previous.canExplain || a.mode !== b.mode) result.facts.push('最近两场的实做模式不同或证据不足，分别查看成绩。');
    else if (!sameWorkoutEvidenceComposition(sessions[0]!.rows, sessions[1]!.rows)) {
      result.facts.push('最近两场的实做组构成不同。容量和计时分别查看，单组成绩可打开原记录核对。');
    } else {
      if (a.timedSeconds && b.timedSeconds) result.facts.push(`最近两场计时从 ${b.timedSeconds} 秒到 ${a.timedSeconds} 秒。`);
      if (a.volumeComplete && b.volumeComplete && a.volumeKg !== null && b.volumeKg !== null) {
        result.facts.push(`最近两场容量从 ${b.volumeKg} kg 到 ${a.volumeKg} kg。`);
      }
    }
    if (!a.volumeComplete || !b.volumeComplete) result.facts.push('最近两场有容量缺项，暂不比较容量。');
  }
  return result;
}

function cycleQuestion(result: WorkoutQuestionResult, scope: ReturnType<typeof planScope>, context: EvidenceContext) {
  const { currentCycle, plan } = scope;
  const cycle = result.selection.cycleNumber ?? currentCycle;
  if (!cycle || !scope.cycles.includes(cycle)) return { ...result, message: '找不到该轮记录，请选择现有轮次。' };
  const previous = scope.previous(cycle);
  if (previous !== undefined) result.previousCycle = previous;
  if (currentCycle !== undefined) result.currentCycle = currentCycle;
  const entries = scope.logs.filter((log) => log.cycleNumber === cycle);
  const skips = scope.skips.filter((skip) => skip.cycleNumber === cycle);
  const coverage = workoutCycleCoverage(entries);
  const conflicted = entries.some((log) => context.issue(log.id));
  const goals = entries.map((log) => !context.issue(log.id) ? projectWorkoutGoals(log) : undefined);
  const total = totalWorkoutGoals(goals);
  result.range = `第 ${cycle} 轮 · ${entries.length} 场计划训练`;
  if (!entries.length) result.message = '本轮还没有打卡记录。';
  else if (conflicted) result.facts.push('本轮存在重复记录或更正冲突，需先核对后再统计完成度。');
  else {
    const denominator = coverage.total === null ? '' : '/' + coverage.total;
    result.facts.push(`已经练过 ${coverage.covered}${denominator} 个单元。`);
    if (coverage.status === 'changed') result.facts.push('本轮单元安排变动，无法核实完整覆盖。');
    if (coverage.status === 'duplicate') result.facts.push('有单元重复打卡，逐场显示实际记录。');
    if (coverage.wrapped) result.facts.push('本轮末练已打卡，已进入下一轮。');
    result.facts.push(total
      ? `已打卡场次原定 ${total.originalSets} 组，本次目标共 ${total.targetSets} 组，实际完成 ${total.completedSets} 组。`
      : '有场次缺少开练目标，无法核对本轮完整组数。');
  }
  if (skips.length) result.facts.push(`另有 ${skips.length} 次跳过记录，跳过不会推进轮次。`,
    ...skips.map((skip) => `${skip.localDate} · 跳过 ${skip.sessionNameSnapshot}`));
  if (plan && !plan.archivedAt && plan.cycleNumber === cycle) {
    const next = plan.sessions[plan.currentSessionIndex];
    if (next) result.facts.push('当前计划下一练 · ' + next.name);
  }
  result.evidence = entries.map((log, index) => {
    const goal = goals[index];
    const actual = summarizeWorkoutLogWithVolumeCoverage(log);
    const facts = goal ? [
      `原定 ${goal.originalSets} 组 · 本次目标 ${goal.targetSets} 组 · 完成 ${goal.completedSets} 组`,
      ...(goal.partialSideSets ? [`另有 ${goal.partialSideSets} 组只做一侧。`] : []),
      ...(goal.extraSets ? [`另有 ${goal.extraSets} 个额外组。`] : []),
    ] : [context.issue(log.id) ? '目标组数待核对。' : '开练目标未知。'];
    if (actual.groupCountsKnown) facts.push(`实做 ${actual.totalSets} 个有效组`);
    if (actual.timedSeconds) facts.push(`计时 ${actual.timedSeconds} 秒`);
    return context.evidence(log, '第 ' + (log.sessionOrderSnapshot + 1) + ' 练', facts, {
      kind: 'cycle', originalSets: goal?.originalSets ?? null, targetSets: goal?.targetSets ?? null, completedSets: goal?.completedSets ?? null,
      partialSideSets: goal?.partialSideSets ?? null, extraSets: goal?.extraSets ?? null,
    }, !!goal);
  });
  return result;
}

/** 只按已选身份查询。不默认改查另一个计划、同名单元或同名动作。 */
export function buildWorkoutQuestion(data: WorkoutQuestionData, selection: WorkoutQuestionSelection): WorkoutQuestionResult {
  const result: WorkoutQuestionResult = {
    selection: { ...selection }, title: questions[selection.kind], range: '', facts: [], evidence: [],
  };
  if (selection.limit !== undefined && !validLimit(selection.limit)) return { ...result, message: limitMessage };
  const context = evidenceContext(data);
  if (selection.kind === 'missing') return missingQuestion(result, context);
  if (selection.kind === 'exercise') return exerciseQuestion(result, context);
  const { planId } = selection;
  const scope = planScope(data, planId);
  if (!planId || !scope.plan && !scope.logs.length && !scope.skips.length
    || data.plans.filter((plan) => plan.id === planId).length > 1) {
    return { ...result, needs: 'plan', message: '请选择要核对的计划。' };
  }
  return selection.kind === 'last'
    ? lastQuestion(result, scope, context, data.catalog ?? exerciseCatalog())
    : cycleQuestion(result, scope, context);
}
