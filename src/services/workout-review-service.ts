import { exerciseCatalog, type ExerciseCatalog } from '@/services/custom-exercise-service';
import { workoutPersonalRecords, type PersonalRecord } from '@/services/personal-record-service';
import { computeTrainingVolume } from '@/services/statistics-service';
import { isRecordedWorkoutExercise, newestWorkoutLogs } from '@/services/training-cycle-service';
import { totalWorkoutGoals, workoutCycleCoverage, type WorkoutCycleCoverage } from '@/services/workout-goal-service';
import { workoutVolumeGaps } from '@/services/workout-log-revision-service';
import { summarizeWorkoutOutcome, workoutSummary } from '@/services/workout-summary-service';
import type { AIWorkoutCycleComparison, AIWorkoutReviewCycles } from '@/types/ai';
import type { PlanWorkoutLog, TrainingPlan, WorkoutLog } from '@/types/training';

export type WorkoutReviewMode = 'unit' | 'cycle';
export type WorkoutReviewCycleWindow = 'current' | 'completed';

interface ReviewSelection {
  mode: WorkoutReviewMode;
  planId?: string;
  sessionId?: string;
  cycleWindow?: WorkoutReviewCycleWindow;
}

const RECENT_UNIT_COUNT = 5;

function planHistory(logs: readonly WorkoutLog[]) {
  return newestWorkoutLogs(logs).filter((log): log is PlanWorkoutLog => log.source === 'plan');
}

export function workoutReviewChoices(logs: readonly WorkoutLog[], plans: readonly TrainingPlan[]) {
  const planLabels = new Map(plans.map((plan) => [plan.id, plan.name]));
  for (const log of planHistory(logs)) if (!planLabels.has(log.planId)) planLabels.set(log.planId, log.planNameSnapshot);
  return [...planLabels].map(([id, name]) => ({
    id, name: name.trim() || '计划训练',
    deleted: !plans.some((plan) => plan.id === id),
  }));
}

function period(logs: readonly PlanWorkoutLog[]) {
  const outcomes = logs.map((log) => ({ log, summary: summarizeWorkoutOutcome(log) }));
  const { totalSets, totalVolumeKg } = computeTrainingVolume([...logs]);
  const groupCountsKnown = outcomes.every(({ summary }) => summary.groupCountsKnown);
  return {
    logs,
    count: outcomes.length,
    goals: totalWorkoutGoals(outcomes.map(({ summary }) => summary.goals)),
    coverage: workoutCycleCoverage(logs),
    from: logs.at(-1)?.localDate,
    to: logs[0]?.localDate,
    effectiveSets: outcomes.length && groupCountsKnown ? totalSets : null,
    knownEffectiveSets: totalSets,
    groupCountsKnown,
    hasKnownGroupCount: outcomes.some(({ summary }) => summary.hasKnownGroupCount),
    timedSeconds: outcomes.reduce((sum, { summary }) => sum + summary.timedSeconds, 0),
    volumeKg: totalVolumeKg,
    volumeComplete: outcomes.every(({ summary }) => summary.volumeComplete),
    rows: outcomes.map(({ log, summary }) => ({
      id: log.id, localDate: log.localDate, sessionName: log.sessionNameSnapshot, goals: summary.goals,
      effectiveSets: summary.effectiveSets, groupCountsKnown: summary.groupCountsKnown, volumeKg: summary.volumeKg,
      volumeComplete: summary.volumeComplete, hasKnownGroupCount: summary.hasKnownGroupCount, timedSeconds: summary.timedSeconds,
    })),
  };
}

function percentage(current: number | null, previous: number | null) {
  if (current === null || previous === null || previous <= 0) return undefined;
  const value = (current - previous) / previous * 100;
  return Number.isFinite(value) ? value : undefined;
}

function comparableCycles(
  current: readonly PlanWorkoutLog[], previous: readonly PlanWorkoutLog[],
  currentCoverage = workoutCycleCoverage(current), previousCoverage = workoutCycleCoverage(previous),
) {
  if (current.length !== previous.length || currentCoverage.status !== 'complete' || previousCoverage.status !== 'complete'
    || current[0]!.planId !== previous[0]!.planId || current[0]!.cycleNumber <= previous[0]!.cycleNumber) return false;
  const previousByUnit = new Map(previous.map((log) => [log.planSessionId, log]));
  return current.every((log) => {
    const prior = previousByUnit.get(log.planSessionId);
    return !!prior && workoutSummary([log, prior], log.id)?.previous?.comparable === true;
  });
}

function cycleDifference(current: WorkoutCycleCoverage, previous: WorkoutCycleCoverage) {
  if (!current.wrapped) return '本轮尚未结束。两轮分别展示实际数据，回到首练后再核对覆盖。';
  const statuses = [current.status, previous.status];
  if (statuses.includes('unknown')) return '旧记录缺少开练时的单元顺序，无法核对整轮覆盖。';
  if (statuses.includes('changed')) return '轮内计划有变化，分别查看两轮的实际成绩。';
  if (statuses.includes('duplicate')) return '同一轮有重复训练单元，每场成绩均保留，不比较整轮变化。';
  if (statuses.includes('partial')) return '已回到首练，但有单元未覆盖，分别展示实际数据。';
  return '两轮的单元、实做动作或组型和侧别缺少一致依据，分别查看实际成绩。';
}

/** 仅从实际纳入的场次重算，不接受界面传来的报告数值。场次编号对应发送样本，不能反推出本机 ID。 */
export function selectedWorkoutCycleComparison(
  logs: readonly WorkoutLog[], cycles: AIWorkoutReviewCycles,
): AIWorkoutCycleComparison | undefined {
  const { currentLogIds, previousLogIds } = cycles;
  const ids = new Set([...currentLogIds, ...previousLogIds]);
  if (ids.size !== logs.length || ids.size !== currentLogIds.length + previousLogIds.length || logs.some(({ id }) => !ids.has(id))) return;
  const current = logs.filter((log): log is PlanWorkoutLog => log.source === 'plan' && currentLogIds.includes(log.id));
  const previous = logs.filter((log): log is PlanWorkoutLog => log.source === 'plan' && previousLogIds.includes(log.id));
  if (current.length !== currentLogIds.length || previous.length !== previousLogIds.length
    || !comparableCycles(current, previous)) return;
  const totals = (entries: PlanWorkoutLog[]) => {
    const { effectiveSets, volumeKg, volumeComplete, timedSeconds } = period(entries);
    return Object.freeze({
      sessions: Object.freeze(entries.map((log) => logs.indexOf(log) + 1)), effectiveSets, volumeKg, volumeComplete, timedSeconds,
    });
  };
  const now = totals(current);
  const prior = totals(previous);
  const groupsChangePercent = percentage(now.effectiveSets, prior.effectiveSets);
  const volumeChangePercent = now.volumeComplete && prior.volumeComplete ? percentage(now.volumeKg, prior.volumeKg) : undefined;
  return Object.freeze({
    current: now, previous: prior,
    groupsComparable: groupsChangePercent !== undefined,
    volumeComparable: volumeChangePercent !== undefined,
    timedComparable: now.timedSeconds > 0 && prior.timedSeconds > 0,
    ...(groupsChangePercent === undefined ? {} : { groupsChangePercent }),
    ...(volumeChangePercent === undefined ? {} : { volumeChangePercent }),
  });
}

function recordsForReview(logs: readonly WorkoutLog[], included: readonly PlanWorkoutLog[], catalog: ExerciseCatalog) {
  const ids = new Set(included.map(({ id }) => id));
  const exerciseIds = [...new Set(included.flatMap((log) => log.exercises.filter(isRecordedWorkoutExercise).map(({ exerciseId }) => exerciseId)))];
  if (!exerciseIds.length) return [];
  const byLog = new Map<string, PersonalRecord[]>();
  for (const { sessions } of workoutPersonalRecords(logs, { catalog, exerciseIds })) {
    for (const session of sessions) {
      if (!ids.has(session.logId)) continue;
      const records = session.records.filter(({ kind }) => kind === 'record');
      if (records.length) byLog.set(session.logId, [...(byLog.get(session.logId) ?? []), ...records]);
    }
  }
  return included.flatMap(({ id, localDate }) => (byLog.get(id) ?? []).map((record) => ({ logId: id, localDate, record })));
}

/** 用生效日志重算本地报告，按计划身份和整轮边界分组。自由和补录只可作为全局纪录比较的既有基线。 */
export function buildWorkoutReview(
  logs: readonly WorkoutLog[], plans: readonly TrainingPlan[], selection: ReviewSelection, catalog = exerciseCatalog(),
) {
  const planLogs = planHistory(logs).filter(({ planId }) => planId === selection.planId);
  const plan = plans.find(({ id }) => id === selection.planId);
  const sessionChoices = new Map(plan?.sessions.map((item) => [item.id, item.name.trim() || `第 ${item.order + 1} 练`]));
  for (const log of planLogs) if (!sessionChoices.has(log.planSessionId)) {
    sessionChoices.set(log.planSessionId, log.sessionNameSnapshot.trim() || `第 ${log.sessionOrderSnapshot + 1} 练`);
  }
  const chosenSessionId = selection.sessionId && sessionChoices.has(selection.sessionId) ? selection.sessionId
    : planLogs[0]?.planSessionId ?? plan?.sessions[plan.currentSessionIndex]?.id;
  const sameUnit = planLogs.filter(({ planSessionId }) => planSessionId === chosenSessionId).slice(0, RECENT_UNIT_COUNT);
  const rounds = new Map<number, PlanWorkoutLog[]>();
  for (const log of planLogs) {
    const bucket = rounds.get(log.cycleNumber) ?? [];
    bucket.push(log);
    rounds.set(log.cycleNumber, bucket);
  }
  const wrappedRounds = [...rounds.entries()].filter(([, entries]) => entries.some(({ completedCycle }) => completedCycle))
    .sort(([left], [right]) => right - left);
  const latestCycle = selection.cycleWindow === 'completed' ? wrappedRounds[0]?.[0] : plan?.cycleNumber ?? planLogs[0]?.cycleNumber;
  const currentRound = latestCycle === undefined ? [] : rounds.get(latestCycle) ?? [];
  const previousWrapped = latestCycle === undefined ? undefined : wrappedRounds.find(([number]) => number < latestCycle);
  const inCycle = selection.mode === 'cycle';
  const [latest, earlier] = sameUnit;
  const included = inCycle ? currentRound : sameUnit;
  const prior = inCycle ? previousWrapped?.[1] ?? [] : earlier ? [earlier] : [];
  const current = period(included);
  const previous = period(prior);
  const currentGaps = workoutVolumeGaps(current.volumeComplete ? [] : included, logs);
  const latestOnly = inCycle ? current : period(latest ? [latest] : []);
  const unitComparison = !inCycle && latest && earlier ? workoutSummary([latest, earlier], latest.id, { catalog })?.previous : undefined;
  const currentComplete = (inCycle ? current.coverage : workoutCycleCoverage(currentRound)).status === 'complete';
  const comparable = inCycle ? comparableCycles(currentRound, prior, current.coverage, previous.coverage) : unitComparison?.comparable === true;
  const groupsChange = comparable ? percentage(latestOnly.effectiveSets, previous.effectiveSets) : undefined;
  const volumeComplete = latestOnly.volumeComplete && previous.volumeComplete;
  const volumeChange = comparable && volumeComplete ? percentage(latestOnly.volumeKg, previous.volumeKg) : undefined;
  const timedComparison = comparable && latestOnly.timedSeconds > 0 && previous.timedSeconds > 0
    ? { previousSeconds: previous.timedSeconds, currentSeconds: latestOnly.timedSeconds } : undefined;
  const comparisonNote = inCycle
    ? selection.cycleWindow === 'completed' && latestCycle === undefined ? '暂无末练打卡后回到首练的记录。'
      : !previousWrapped ? '暂无上一轮结束时的记录。'
        : !comparable ? cycleDifference(current.coverage, previous.coverage) : null
    : !earlier ? '同一单元至少需要两次训练才能比较变化。'
      : unitComparison?.reason ?? null;
  const selectedRecords = recordsForReview(logs, included, catalog);
  const reviewCycles: AIWorkoutReviewCycles | undefined = inCycle && comparable
    ? { currentLogIds: included.map(({ id }) => id), previousLogIds: prior.map(({ id }) => id) } : undefined;
  return {
    mode: selection.mode, plan, planId: selection.planId,
    sessionId: chosenSessionId, sessionChoices: [...sessionChoices].map(([id, name]) => ({ id, name })),
    latestCycle, previousCycle: previousWrapped?.[0], currentComplete,
    current: { ...current, volumeGaps: currentGaps },
    previous: { ...previous, volumeGaps: workoutVolumeGaps(previous.volumeComplete ? [] : prior, logs) },
    comparisonCurrentGaps: inCycle ? currentGaps : workoutVolumeGaps(latestOnly.volumeComplete ? [] : latestOnly.logs, logs),
    groupsChange, volumeChange, timedComparison,
    groupsComparable: groupsChange !== undefined, volumeComparable: volumeChange !== undefined,
    comparisonNote: comparisonNote ?? (volumeComplete ? null : '有已完成的组缺少容量记录，训练容量无法比较。'),
    records: selectedRecords, reviewCycles,
    allowedLogIds: [...new Set([...included, ...prior].map(({ id }) => id))],
  };
}
