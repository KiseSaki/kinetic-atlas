import { exerciseById } from '@/data';
import { sameWorkoutEvidenceComposition } from '@/services/ai-workout-composition';
import { calendarOpeningDate } from '@/services/calendar-service';
import { exerciseCatalog } from '@/services/custom-exercise-service';
import { workoutPersonalRecords } from '@/services/personal-record-service';
import {
  compareWorkoutLogs, isRecordedWorkoutExercise, readRecordedExercise, roundTrainingVolumeKg, WORKOUT_SET_TYPE_LABELS,
  workoutExerciseModes,
} from '@/services/training-cycle-service';
import { selectedWorkoutCycleComparison } from '@/services/workout-review-service';
import { formatWorkoutSetSides, recordedWorkoutSetSides } from '@/services/workout-set-sides';
import { workoutSummary } from '@/services/workout-summary-service';
import type {
  AIWorkoutChoice, AIWorkoutContext, AIWorkoutEvidence, AIWorkoutExercise, AIWorkoutGroup, AIWorkoutPreviewRange,
  AIWorkoutReviewCycles, AIWorkoutScenario, AIWorkoutSnapshot, AIWorkoutTotals,
} from '@/types/ai';
import type { WorkoutLog, WorkoutSet } from '@/types/training';

export const AI_WORKOUT_WINDOW = { chat: 8, analysis: 20 } as const;
export const AI_WORKOUT_BUDGET_BYTES = { chat: 8_000, analysis: 16_000 } as const;
export const AI_WORKOUT_DATA_MARKER = '本机训练数据（JSON）';
const DETAIL_SESSION_LIMIT = { chat: 3, analysis: 5 } as const;
const DETAIL_ACTION_LIMIT = 12;
const DETAIL_GROUP_LIMIT = 16;
const RECORD_CALCULATION_LIMIT = 6_000;

type RecordedExercise = NonNullable<ReturnType<typeof readRecordedExercise>>;
interface LocalWorkout {
  log: WorkoutLog;
  snapshot: AIWorkoutSnapshot;
  actions: { id: string; name: string; recorded: RecordedExercise }[];
}

function validDate(value: string): boolean {
  return value !== '' && calendarOpeningDate(value, '') === value;
}

/** 只保留窗口内的生效训练。大量旧记录不会排序或计算完整指标。 */
function workoutWindow(logs: readonly WorkoutLog[], scenario: AIWorkoutScenario): WorkoutLog[] {
  const limit = AI_WORKOUT_WINDOW[scenario];
  const window: WorkoutLog[] = [];
  for (const log of logs) {
    const oldest = window.at(-1);
    if (window.length === limit && oldest && compareWorkoutLogs(log, oldest) >= 0) continue;
    if (!validDate(log.localDate) || !log.exercises.some(isRecordedWorkoutExercise)) continue;
    const duplicate = window.findIndex(({ id }) => id === log.id);
    if (duplicate !== -1) {
      if (compareWorkoutLogs(log, window[duplicate]!) >= 0) continue;
      window.splice(duplicate, 1);
    }
    const index = window.findIndex((item) => compareWorkoutLogs(log, item) < 0);
    window.splice(index === -1 ? window.length : index, 0, log);
    if (window.length > limit) window.pop();
  }
  return window;
}

function selection(logs: readonly WorkoutLog[], scenario: AIWorkoutScenario, ids: readonly string[]) {
  const selected = new Set(ids);
  const window = selected.size ? workoutWindow(logs, scenario) : [];
  return { window, selectedCount: selected.size, selectedLogs: window.filter(({ id }) => selected.has(id)) };
}

/** 汇总所有生效记录，明细裁剪时仍保留组数与容量的完整性。 */
function totals(records: readonly RecordedExercise[]): AIWorkoutTotals {
  let sets = 0;
  let known = true;
  let hasKnownGroupCount = false;
  let volume: number | null = null;
  let volumeComplete = true;
  let seconds = 0;
  for (const item of records) {
    sets += item.totalSets;
    known &&= item.groupCountsKnown;
    hasKnownGroupCount ||= item.groupCountsKnown;
    volumeComplete &&= item.volumeComplete;
    if (item.volumeKg !== null && Number.isFinite(item.volumeKg)) volume = (volume ?? 0) + item.volumeKg;
    seconds += item.timedSeconds;
  }
  const roundedVolume = volume === null ? null : roundTrainingVolumeKg(volume);
  return {
    effectiveSets: known ? sets : null, ...(known || !hasKnownGroupCount ? {} : { knownEffectiveSets: sets }),
    volumeKg: Number.isFinite(roundedVolume) ? roundedVolume : null, volumeComplete,
    ...(seconds > 0 && Number.isFinite(seconds) ? { timedSeconds: seconds } : {}),
  };
}

function localWorkout(log: WorkoutLog, index: number): LocalWorkout {
  const actions = log.exercises.flatMap((exercise) => {
    const recorded = readRecordedExercise(exercise);
    return recorded ? [{ id: exercise.exerciseId, name: shortName(exercise.chineseNameSnapshot, '未命名动作'), recorded }] : [];
  });
  const outcome = totals(actions.map(({ recorded }) => recorded));
  return {
    log, actions, snapshot: {
      session: index + 1, localDate: log.localDate, source: log.source, completedActions: actions.length,
      ...outcome, timedSeconds: outcome.timedSeconds ?? 0,
    },
  };
}

type Redact = (value: string) => string;

function shortName(value: string, fallback: string) {
  if (typeof value !== 'string') return fallback;
  return Array.from(value.trimStart().slice(0, 128)).slice(0, 64).join('').trimEnd() || fallback;
}

function localTimeLabel(log: WorkoutLog) {
  if (log.source === 'manual') return '补录';
  const at = new Date(log.completedAt);
  if (!Number.isFinite(at.getTime())) return '时刻未记录';
  return [at.getHours(), at.getMinutes()].map((part) => String(part).padStart(2, '0')).join(':');
}

/** 同日同名又同刻时显示原列表序号，选中若干场后依然能对回选择器。 */
function choiceHeaders(logs: readonly WorkoutLog[], redact: Redact) {
  const headers = logs.map((log) => {
    const sourceName = log.source === 'free' ? '自由训练' : log.source === 'manual' ? '补录训练' : '计划训练';
    const name = log.source === 'plan' ? shortName(log.sessionNameSnapshot, sourceName) : sourceName;
    return { id: log.id, localDate: log.localDate, source: log.source, name: redact(name), timeLabel: localTimeLabel(log) };
  });
  return new Map(headers.map((row, index) => {
    const ambiguous = headers.some((other) => other !== row && other.localDate === row.localDate
      && other.name === row.name && other.timeLabel === row.timeLabel);
    return [row.id, ambiguous ? { ...row, ordinal: index + 1 } : row];
  }));
}

function visibleTotals(totals: AIWorkoutTotals) {
  const { effectiveSets, knownEffectiveSets, volumeKg, volumeComplete, timedSeconds } = totals;
  const groups = effectiveSets !== null ? `${effectiveSets} 个有效组`
    : knownEffectiveSets !== undefined ? `已知 ${knownEffectiveSets} 个有效组` : '有效组数未记录';
  const volume = volumeKg !== null ? `${volumeComplete ? '容量' : '已知容量'} ${volumeKg} kg` : volumeComplete ? '' : '容量未记录';
  return [groups, volume, timedSeconds ? `计时 ${timedSeconds} 秒` : ''].filter(Boolean).join(' · ');
}

function actionSummaries({ actions }: LocalWorkout, redact: Redact) {
  const lines = actions.slice(0, DETAIL_ACTION_LIMIT).map(({ name, recorded }) => {
    const { sets, summary } = recorded;
    const values = sets.length ? sets.slice(0, 3).map((set) => {
      const sides = formatWorkoutSetSides(set);
      const result = sides ?? (set.type === 'timed' ? (count(set.durationSeconds) ? `${set.durationSeconds} 秒` : '')
        : [amount(set.weightKg) === undefined ? '' : `${set.weightKg} kg`, count(set.reps) ? `${set.reps} 次` : ''].filter(Boolean).join(' × '));
      return `${WORKOUT_SET_TYPE_LABELS[set.type]} ${result || '未记录数值'}`;
    }) : ['旧汇总', summary.actualSets === undefined ? '' : `${summary.actualSets} 组`,
      summary.actualWeightKg === undefined ? '' : `${summary.actualWeightKg} kg`, summary.actualReps ? `${summary.actualReps} 次` : ''];
    if (sets.length > 3) values.push(`另有 ${sets.length - 3} 组`);
    return redact([name, ...values].filter(Boolean).join(' · '));
  });
  if (actions.length > lines.length) lines.push(`另有 ${actions.length - lines.length} 个动作`);
  return Object.freeze(lines);
}

function localChoices(logs: readonly WorkoutLog[], workouts: readonly LocalWorkout[], redact: Redact): AIWorkoutChoice[] {
  const headers = choiceHeaders(logs, redact);
  return workouts.map((workout) => {
    const { effectiveSets, knownEffectiveSets, timedSeconds, volumeKg, volumeComplete } = workout.snapshot;
    return {
      ...headers.get(workout.log.id)!, effectiveSets, timedSeconds, volumeKg, volumeComplete,
      ...(knownEffectiveSets === undefined ? {} : { knownEffectiveSets }),
      totalsLabel: visibleTotals(workout.snapshot), actionSummaries: actionSummaries(workout, redact),
    };
  });
}

export function getAIWorkoutChoices(logs: readonly WorkoutLog[], scenario: AIWorkoutScenario) {
  const window = workoutWindow(logs, scenario);
  return localChoices(window, window.map(localWorkout), (value) => value);
}

function jsonBytes(value: unknown): number {
  let size = 0;
  for (const character of JSON.stringify(value)) {
    const point = character.codePointAt(0)!;
    size += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
  }
  return size;
}

function amount(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function count(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

export function aiWorkoutGroup(set: WorkoutSet): AIWorkoutGroup {
  const { type } = set;
  if (type === 'timed') {
    const durationSeconds = count(set.durationSeconds);
    return { type, ...(durationSeconds === undefined ? {} : { durationSeconds }) };
  }
  if (set.split) {
    const sides = recordedWorkoutSetSides(set).flatMap(({ side, reps, weightKg }) => {
      const weight = amount(weightKg);
      return count(reps) === undefined ? [] : [{ side, reps, ...(weight === undefined ? {} : { weightKg: weight }) }];
    });
    return { type, sides, ...(set.split.endedWith ? { endedWith: set.split.endedWith } : {}) };
  }
  const reps = count(set.reps);
  const weightKg = amount(set.weightKg);
  return { type, ...(reps === undefined ? {} : { reps }), ...(weightKg === undefined ? {} : { weightKg }) };
}

function publicActions() {
  const aliases = new Map<string, { action: string; name: string }>();
  return (id: string) => {
    const builtin = exerciseById.get(id);
    if (builtin) return { action: builtin.id, name: Array.from(builtin.chineseName).slice(0, 64).join('') };
    const cached = aliases.get(id);
    if (cached) return cached;
    const index = aliases.size + 1;
    const alias = { action: `local-${index}`, name: `自定义或未知动作 ${index}` };
    aliases.set(id, alias);
    return alias;
  };
}

type ActionAlias = ReturnType<typeof publicActions>;

function appendDetails(workout: LocalWorkout, budget: number, alias: ActionAlias): AIWorkoutSnapshot | undefined {
  const current: AIWorkoutSnapshot = { ...workout.snapshot, exercises: [], omittedActions: workout.actions.length };
  const exercises = current.exercises!;
  const summaryBytes = jsonBytes(workout.snapshot);
  for (const { id, recorded } of workout.actions.slice(0, DETAIL_ACTION_LIMIT)) {
    const exercise: AIWorkoutExercise = { ...alias(id), ...totals([recorded]) };
    if (recorded.sets.length) {
      exercise.groups = [];
      exercise.omittedGroups = recorded.sets.length;
    } else {
      const reps = count(recorded.summary.actualReps);
      const weightKg = amount(recorded.summary.actualWeightKg);
      exercise.legacy = { ...(reps === undefined ? {} : { reps }), ...(weightKg === undefined ? {} : { weightKg }) };
    }
    exercises.push(exercise);
    current.omittedActions = workout.actions.length - exercises.length;
    if (jsonBytes(current) - summaryBytes > budget) {
      exercises.pop();
      current.omittedActions += 1;
      break;
    }
    for (const set of recorded.sets.slice(0, DETAIL_GROUP_LIMIT)) {
      exercise.groups!.push(aiWorkoutGroup(set));
      exercise.omittedGroups! -= 1;
      if (jsonBytes(current) - summaryBytes > budget) {
        exercise.groups!.pop();
        exercise.omittedGroups! += 1;
        break;
      }
    }
    if (exercise.omittedGroups === 0) delete exercise.omittedGroups;
  }
  if (!exercises.length) return undefined;
  if (current.omittedActions === 0) delete current.omittedActions;
  return current;
}

function sameSessionComposition(current: LocalWorkout, previous: LocalWorkout) {
  const performed = (actions: LocalWorkout['actions']) => {
    const grouped = new Map<string, RecordedExercise[]>();
    for (const { id, recorded } of actions) {
      if (recorded.sets.length && recorded.sets.every(({ type }) => type === 'warmup')) continue;
      const rows = grouped.get(id) ?? [];
      rows.push(recorded);
      grouped.set(id, rows);
    }
    return grouped;
  };
  const a = performed(current.actions);
  const b = performed(previous.actions);
  return a.size === b.size && [...a].every(([id, rows]) => sameWorkoutEvidenceComposition(rows, b.get(id) ?? []));
}

function localComparison(workouts: readonly LocalWorkout[], alias: ActionAlias, catalog: ReturnType<typeof exerciseCatalog>) {
  const [current, ...earlier] = workouts;
  if (!current || !earlier.length) return undefined;
  const scopedLogs = workouts.map(({ log }) => log);
  const priorUnit = current.log.source === 'plan' ? workoutSummary(scopedLogs, current.log.id, { catalog })?.previous : undefined;
  const previousUnitWorkout = priorUnit && earlier.find(({ log }) => log.id === priorUnit.logId);
  const comparison: NonNullable<AIWorkoutContext['comparison']> = { currentSession: current.snapshot.session, actions: [] };
  const priority = new Set<number>();
  let reason = priorUnit?.reason;
  if (previousUnitWorkout && priorUnit) {
    const session = previousUnitWorkout.snapshot.session;
    if (priorUnit.comparable) priority.add(session);
    const sameComposition = sameSessionComposition(current, previousUnitWorkout);
    const { groupsChangePercent, volumeChangePercent, groupsComparable } = priorUnit;
    const volumeComparable = sameComposition && priorUnit.volumeComparable;
    const timedComparable = sameComposition && priorUnit.timedComparable;
    if (!sameComposition && !reason) reason = '两场实做组构成不同，容量和计时分别查看。';
    comparison.previousUnit = {
      session, groupsComparable, volumeComparable, timedComparable, comparable: groupsComparable && volumeComparable,
      ...(groupsChangePercent === undefined ? {} : { groupsChangePercent }),
      ...(volumeComparable && volumeChangePercent !== undefined ? { volumeChangePercent } : {}),
    };
  }
  for (const id of [...new Set(current.actions.map((item) => item.id))].slice(0, DETAIL_ACTION_LIMIT)) {
    const currentRecords = current.actions.filter((item) => item.id === id).map(({ recorded }) => recorded);
    const currentMode = workoutExerciseModes(currentRecords);
    const matches = earlier.flatMap((entry) => {
      const records = entry.actions.filter((item) => item.id === id).map(({ recorded }) => recorded);
      return records.length ? [{ entry, records, sameMode: currentMode !== null && currentMode === workoutExerciseModes(records) }] : [];
    });
    const match = matches.find(({ sameMode }) => sameMode) ?? matches[0];
    if (!match) continue;
    const previousSession = match.entry.snapshot.session;
    if (match.sameMode) priority.add(previousSession);
    const currentTotals = totals(currentRecords);
    const previousTotals = totals(match.records);
    const sameComposition = match.sameMode && sameWorkoutEvidenceComposition(currentRecords, match.records);
    const groupsComparable = match.sameMode && currentTotals.effectiveSets !== null && previousTotals.effectiveSets !== null
      && previousTotals.effectiveSets > 0;
    const volumeComparable = sameComposition && currentTotals.volumeComplete && previousTotals.volumeComplete
      && currentTotals.volumeKg !== null && previousTotals.volumeKg !== null && previousTotals.volumeKg > 0;
    const timedComparable = sameComposition && !!currentTotals.timedSeconds && !!previousTotals.timedSeconds;
    comparison.actions.push({
      action: alias(id).action, previousSession, current: currentTotals, previous: previousTotals,
      groupsComparable, volumeComparable, timedComparable, comparable: groupsComparable && volumeComparable,
    });
  }
  if (!comparison.actions.length && !comparison.previousUnit) return undefined;
  return { priority: [...priority], comparison, reason };
}

function sampleHighs(
  histories: ReturnType<typeof workoutPersonalRecords>, payload: AIWorkoutContext, included: readonly string[],
  alias: ActionAlias, redact: Redact,
): AIWorkoutEvidence['sampleHighs'] {
  const results: AIWorkoutEvidence['sampleHighs'][number][] = [];
  for (const history of histories) {
    const seen = new Set<string>();
    // 每个动作同一侧的最新一次重量突破或初始值就是样本内最高重量。
    for (const session of history.sessions) for (const { metric, group } of session.records) {
      const { side, weightKg, reps } = group;
      if (metric !== 'weight' || seen.has(side ?? 'ordinary')) continue;
      seen.add(side ?? 'ordinary');
      const number = included.indexOf(session.logId) + 1;
      const action = alias(history.exerciseId).action;
      const published = payload.records?.some((record) => record.session === number && record.action === action
        && record.metric === 'weight' && record.side === side && record.weightKg === weightKg && record.reps === reps);
      const detailed = payload.workouts[number - 1]?.exercises?.some((entry) => entry.action === action && entry.groups?.some((set) =>
        side ? set.sides?.some((value) => value.side === side && value.weightKg === weightKg && value.reps === reps)
          : set.weightKg === weightKg && set.reps === reps));
      if (!published && !detailed) continue;
      const label = side === 'left' ? ' · 左侧' : side === 'right' ? ' · 右侧' : '';
      const name = redact(shortName(group.exerciseName, '未命名动作') + label);
      results.push(Object.freeze({ logId: session.logId, name, weightKg, reps }));
    }
  }
  return Object.freeze(results);
}

function unitEvidence(payload: AIWorkoutContext, included: readonly string[], reason?: string) {
  const comparison = payload.comparison;
  const prior = comparison?.previousUnit;
  if (!comparison || !prior) return undefined;
  const { groupsChangePercent, volumeChangePercent } = prior;
  return Object.freeze({
    currentLogId: included[comparison.currentSession - 1]!, previousLogId: included[prior.session - 1]!,
    groupsComparable: prior.groupsComparable, volumeComparable: prior.volumeComparable, timedComparable: prior.timedComparable,
    currentTimedSeconds: payload.workouts[comparison.currentSession - 1]!.timedSeconds,
    previousTimedSeconds: payload.workouts[prior.session - 1]!.timedSeconds,
    ...(reason ? { reason } : {}),
    ...(groupsChangePercent === undefined ? {} : { groupsChangePercent }),
    ...(volumeChangePercent === undefined ? {} : { volumeChangePercent }),
  });
}

/** 先保留本次与可比场次，再供其余场次只读汇总；不足量明确记录在范围中。 */
export function buildAITrainingContext(
  logs: readonly WorkoutLog[], selectedIds: readonly string[], scenario: AIWorkoutScenario, catalog = exerciseCatalog(),
  reviewCycles?: AIWorkoutReviewCycles, redact: Redact = (value) => value,
): { payload: AIWorkoutContext; range: AIWorkoutPreviewRange; selectedLogs: readonly WorkoutLog[] } {
  const { selectedLogs, selectedCount, window } = selection(logs, scenario, selectedIds);
  const workouts = selectedLogs.map(localWorkout);
  const sources = { plan: 0, free: 0, manual: 0 };
  for (const { log } of workouts) sources[log.source] += 1;
  const range: AIWorkoutContext['range'] = {
    selectedCount, includedCount: workouts.length, detailCount: 0, summaryCount: workouts.length,
    omittedCount: selectedCount - workouts.length, sources, truncated: selectedCount > workouts.length,
    ...(workouts.length ? { from: workouts.at(-1)!.log.localDate, to: workouts[0]!.log.localDate } : {}),
  };
  const payload: AIWorkoutContext = { range, workouts: workouts.map(({ snapshot }) => snapshot) };
  const budget = AI_WORKOUT_BUDGET_BYTES[scenario];
  const alias = publicActions();
  // 限制逐组比较与纪录计算的工作量。汇总仍保留实际结果。
  const bounded = workouts.reduce((sum, { actions }) => sum + actions.reduce((n, { recorded }) => n + Math.max(1, recorded.sets.length), 0), 0)
    <= RECORD_CALCULATION_LIMIT;
  if (scenario === 'analysis' && reviewCycles && bounded && range.omittedCount === 0) {
    const cycles = selectedWorkoutCycleComparison(selectedLogs, reviewCycles);
    if (cycles) {
      const previous = new Map(workouts.flatMap((workout) => workout.log.source === 'plan' && reviewCycles.previousLogIds.includes(workout.log.id)
        ? [[workout.log.planSessionId, workout] as const] : []));
      const sameComposition = workouts.every((workout) => {
        if (workout.log.source !== 'plan' || !reviewCycles.currentLogIds.includes(workout.log.id)) return true;
        const prior = previous.get(workout.log.planSessionId);
        return prior !== undefined && sameSessionComposition(workout, prior);
      });
      payload.cycleComparison = sameComposition ? cycles : {
        current: cycles.current, previous: cycles.previous, groupsComparable: cycles.groupsComparable,
        volumeComparable: false, timedComparable: false,
        ...(cycles.groupsChangePercent === undefined ? {} : { groupsChangePercent: cycles.groupsChangePercent }),
      };
    }
  }
  const comparison = bounded ? localComparison(workouts, alias, catalog) : undefined;
  if (comparison) {
    payload.comparison = comparison.comparison;
    if (jsonBytes(payload) > budget) {
      delete payload.comparison;
      range.truncated = true;
    }
  }
  const priorities = [...new Set([...(workouts.length ? [1] : []), ...(comparison?.priority ?? []), ...workouts.map(({ snapshot }) => snapshot.session)])]
    .slice(0, DETAIL_SESSION_LIMIT[scenario]);
  const detailedLogIds: string[] = [];
  for (const [index, session] of priorities.entries()) {
    const workout = workouts[session - 1]!;
    const available = budget - jsonBytes(payload) - 256;
    const quota = Math.max(0, Math.floor(available / (priorities.length - index)));
    const detail = appendDetails(workout, quota, alias);
    if (!detail) continue;
    payload.workouts[session - 1] = detail;
    detailedLogIds.push(workout.log.id);
    if (detail.omittedActions || detail.exercises?.some(({ omittedGroups }) => omittedGroups)) range.truncated = true;
  }
  range.detailCount = detailedLogIds.length;
  range.summaryCount -= detailedLogIds.length;
  if (range.summaryCount || (!bounded && workouts.length)) range.truncated = true;

  const includedLogIds = workouts.map(({ log }) => log.id);
  let highs: AIWorkoutEvidence['sampleHighs'] = Object.freeze([]);
  if (bounded && workouts.length > 1) {
    const sessionIds = new Map(workouts.map(({ log, snapshot }) => [log.id, snapshot.session]));
    const histories = workoutPersonalRecords(selectedLogs, { catalog });
    const records = histories.flatMap(({ sessions }) => sessions.flatMap((item) =>
      item.records.flatMap((record) => record.kind === 'record' && Number.isFinite(record.previous) && Number.isFinite(record.value) ? [{
        session: sessionIds.get(item.logId)!, action: alias(record.group.exerciseId).action,
        metric: record.metric, previous: record.previous, value: record.value, weightKg: record.group.weightKg, reps: record.group.reps,
        ...(record.group.side ? { side: record.group.side } : {}),
      }] : []))).sort((a, b) => a.session - b.session);
    if (records.length) {
      const published: NonNullable<AIWorkoutContext['records']> = [];
      payload.records = published;
      for (const item of records) {
        published.push(item);
        if (jsonBytes(payload) > budget) { published.pop(); break; }
      }
      if (!published.length) delete payload.records;
      if (published.length !== records.length) range.truncated = true;
    }
    if (scenario === 'analysis') highs = sampleHighs(histories, payload, includedLogIds, alias, redact);
  }

  // 证据只对应最终发送范围。聊天不附带复盘行，也不导出本机名称或时刻。
  const rows = scenario === 'analysis' ? localChoices(window, workouts, redact).map((row) => Object.freeze({
    ...row, detailed: detailedLogIds.includes(row.id),
  })) : [];
  const unitComparison = scenario === 'analysis' ? unitEvidence(payload, includedLogIds, comparison?.reason) : undefined;
  const evidence: AIWorkoutEvidence = Object.freeze({
    rows: Object.freeze(rows), sampleHighs: highs,
    ...(unitComparison ? { unitComparison } : {}),
    ...(payload.cycleComparison ? { cycleComparison: payload.cycleComparison } : {}),
  });
  return { payload, selectedLogs, range: { ...range, includedLogIds, detailedLogIds, evidence } };
}
