import { calendarOpeningDate, shiftLocalDateKey, startOfLocalWeek } from '@/services/calendar-service';
import { exerciseCatalog, type ExerciseCatalog } from '@/services/custom-exercise-service';
import { comparableWorkoutLaterality, isComparableWorkoutSet } from '@/services/personal-record-service';
import { trainingWindowComparison } from '@/services/statistics-service';
import { newestWorkoutLogs, readRecordedExercise, workoutHistorySetDuration } from '@/services/training-cycle-service';
import { projectWorkoutGoals } from '@/services/workout-goal-service';
import type { WorkoutLogHistory, WorkoutVolumeGaps } from '@/services/workout-log-revision-service';
import { recordedWorkoutSetSides, WORKOUT_SET_SIDE_LABELS } from '@/services/workout-set-sides';
import type { LocalDateKey, WorkoutExerciseResult, WorkoutLog, WorkoutSetSide } from '@/types/training';

export type WorkoutPeriod = 'this-week' | 'last-week' | 'this-month' | 'last-month';

export interface WorkoutPeriodSource {
  logId: string;
  localDate: LocalDateKey;
  headId: string | null;
  exerciseId?: string;
  exerciseInstanceId?: string;
  setId?: string;
  side?: WorkoutSetSide;
  canOpenLog?: false;
}

export interface WorkoutPeriodFact {
  id: string;
  kind: 'training' | 'coverage' | 'effort' | 'timed' | 'missing' | 'comparison' | 'distribution' | 'repeat-high' | 'performance-gap' | 'conflict';
  title: string;
  detail: string;
  metrics: Readonly<Record<string, number>>;
  sources: readonly WorkoutPeriodSource[];
  modelEligible: boolean;
}

export interface WorkoutPeriodStep {
  kind: 'view-source' | 'complete-record' | 'review-source' | 'view-history';
  title: string;
  reason: string;
  sources: readonly WorkoutPeriodSource[];
}

interface WorkoutPeriodCoverage {
  planSessions: number;
  knownSessions: number;
  originalSets: number | null;
  targetSets: number | null;
  completedSets: number | null;
}

type WindowResult = ReturnType<typeof trainingWindowComparison>;

export interface WorkoutPeriodReport extends WindowResult {
  period: WorkoutPeriod;
  range: { startDate: LocalDateKey; endDate: LocalDateKey; isPartial: boolean };
  trainingDays: number;
  coverage: WorkoutPeriodCoverage;
  conflictedSessions: number;
  /** 只用于本机复验来源，不能进入外发载荷。 */
  revision: string;
  facts: readonly WorkoutPeriodFact[];
  nextSteps: readonly WorkoutPeriodStep[];
}

type ReportHistory = Pick<WorkoutLogHistory, 'logs' | 'byLog'>;
type SourceFor = (log: WorkoutLog, row?: WorkoutExerciseResult, setId?: string, side?: WorkoutSetSide) => WorkoutPeriodSource;

function coverPlanSessions(logs: readonly WorkoutLog[]) {
  const planLogs = logs.filter((log) => log.source === 'plan');
  const known = planLogs.flatMap((log) => {
    const goals = log.sourceDraftId ? projectWorkoutGoals(log) : undefined;
    return goals ? [goals] : [];
  });
  const total = (field: 'originalSets' | 'targetSets' | 'completedSets') => known.length
    ? known.reduce((sum, goal) => sum + goal[field], 0) : null;
  const coverage: WorkoutPeriodCoverage = {
    planSessions: planLogs.length, knownSessions: known.length,
    originalSets: total('originalSets'), targetSets: total('targetSets'), completedSets: total('completedSets'),
  };
  return { planLogs, coverage };
}

interface PerformancePoint {
  source: WorkoutPeriodSource;
  name: string;
  weightKg: number;
  reps: number;
}

function recordedPeriodDetails(logs: readonly WorkoutLog[], catalog: ExerciseCatalog, sourceFor: SourceFor) {
  const distribution = new Map<string, { name: string; sets: number; sources: WorkoutPeriodSource[] }>();
  const points = new Map<string, { weightKg: number; sessions: Map<string, PerformancePoint> }>();
  const comparable = new Map<string, ReturnType<typeof comparableWorkoutLaterality>>();
  const groupsUnknown: WorkoutPeriodSource[] = [];
  const timed: WorkoutPeriodSource[] = [];
  const timingUnknown: WorkoutPeriodSource[] = [];
  for (const log of logs) {
    for (const exercise of log.exercises) {
      const recorded = readRecordedExercise(exercise);
      if (!recorded) continue;
      const { exerciseId } = exercise;
      const name = exercise.chineseNameSnapshot?.trim() || catalog.byId.get(exerciseId)?.chineseName || '训练动作';
      if (!recorded.groupCountsKnown) groupsUnknown.push(sourceFor(log, exercise));
      if (recorded.totalSets > 0) {
        const entry = distribution.get(exerciseId) ?? { name, sets: 0, sources: [] };
        entry.sets += recorded.totalSets;
        entry.sources.push(sourceFor(log, exercise));
        distribution.set(exerciseId, entry);
      }
      if (!comparable.has(exerciseId)) comparable.set(exerciseId, comparableWorkoutLaterality(exerciseId, catalog));
      const laterality = comparable.get(exerciseId);
      for (const set of recorded.sets) {
        if (set.type === 'timed') {
          (workoutHistorySetDuration(set) === undefined ? timingUnknown : timed).push(sourceFor(log, exercise, set.id));
        }
        if (set.type !== 'working' || !laterality || set.split?.endedWith) continue;
        const entries = set.split ? recordedWorkoutSetSides(set)
          : laterality === 'bilateral' ? [{ side: undefined, reps: set.reps, weightKg: set.weightKg }] : [];
        if (set.split && entries.length !== 2) continue;
        for (const { side, reps, weightKg } of entries) {
          const measure = { id: set.id, type: set.type, ...(reps === undefined ? {} : { reps }), ...(weightKg === undefined ? {} : { weightKg }) };
          if (!isComparableWorkoutSet(measure)) continue;
          const key = JSON.stringify([exerciseId, side]);
          const existing = points.get(key);
          if (existing && existing.weightKg > measure.weightKg) continue;
          const high = existing?.weightKg === measure.weightKg ? existing
            : { weightKg: measure.weightKg, sessions: new Map<string, PerformancePoint>() };
          const previous = high.sessions.get(log.id);
          if (!previous || previous.reps < measure.reps) {
            high.sessions.set(log.id, { source: sourceFor(log, exercise, set.id, side), name, weightKg: measure.weightKg, reps: measure.reps });
          }
          points.set(key, high);
        }
      }
    }
  }
  return { distribution, points, groupsUnknown, timed, timingUnknown };
}

function performanceFacts(points: ReturnType<typeof recordedPeriodDetails>['points'], reliable: boolean) {
  const facts: WorkoutPeriodFact[] = [];
  for (const [key, { weightKg, sessions }] of points) {
    const ranked = [...sessions.values()].sort((left, right) => right.reps - left.reps);
    const best = ranked[0];
    if (!best || ranked.length < 2) continue;
    const name = best.name + (best.source.side ? `（${WORKOUT_SET_SIDE_LABELS[best.source.side]}）` : '');
    const repeated = ranked.filter(({ reps }) => reps === best.reps);
    if (repeated.length > 1) {
      const days = new Set(repeated.map(({ source }) => source.localDate)).size;
      facts.push({ id: `repeat-high:${key}`, kind: 'repeat-high', title: `${name}重复达到本期高点`,
        detail: `本期已知最重正式组 ${weightKg} kg × ${best.reps} 次，${repeated.length} 场在 ${days} 个训练日达到。`,
        metrics: { weightKg, reps: best.reps, sessions: repeated.length, days }, sources: repeated.map(({ source }) => source), modelEligible: reliable });
    }
    const latestDay = [...sessions.values()].reduce((latest, { source }) => source.localDate > latest ? source.localDate : latest, '');
    const latestBest = ranked.find(({ source }) => source.localDate === latestDay);
    if (latestBest && latestBest.reps < best.reps) {
      facts.push({ id: `performance-gap:${key}`, kind: 'performance-gap', title: `${name}同重量次数变化`,
        detail: `同为 ${weightKg} kg 的正式组，较早最高 ${best.reps} 次，最近有该重量记录的训练日最高 ${latestBest.reps} 次。`,
        metrics: { weightKg, bestReps: best.reps, comparisonReps: latestBest.reps, sessions: 2 },
        sources: [best.source, latestBest.source], modelEligible: reliable });
    }
  }
  return facts;
}

function withSafeGaps(gaps: WorkoutVolumeGaps, suspects: ReadonlySet<string>): WorkoutVolumeGaps {
  return { ...gaps, items: gaps.items.map((item) => {
    if (!item.target || !suspects.has(item.logId)) return item;
    const blocked = { ...item, reason: '请先核对这场记录的来源或更正。' };
    delete blocked.target;
    return blocked;
  }) };
}

/** 本期截至当地今天，历史期使用完整日历窗口。对照期保持紧邻且等长。 */
export function buildWorkoutPeriodReport(
  { logs, byLog }: ReportHistory, period: WorkoutPeriod, today: LocalDateKey, catalog = exerciseCatalog(),
): WorkoutPeriodReport {
  const week = period === 'this-week' || period === 'last-week';
  const isPartial = period === 'this-week' || period === 'this-month';
  const start = week ? startOfLocalWeek(today) : `${today.slice(0, 7)}-01`;
  const end = isPartial ? today : shiftLocalDateKey(start, -1);
  const windows = trainingWindowComparison(logs, week ? 'week' : 'month', end);
  const { startDate, endDate } = windows.current;
  const range = { startDate, endDate, isPartial };
  const within = (day: LocalDateKey, earliest = startDate) => day >= earliest && day <= endDate && Boolean(calendarOpeningDate(day, ''));
  const windowLogs = newestWorkoutLogs(logs.filter(({ localDate }) => within(localDate, windows.previous.startDate)));
  const currentLogs = windowLogs.filter(({ localDate }) => localDate >= startDate);
  const suspicious = logs.filter((log) => {
    const view = byLog.get(log.id);
    if (!view?.duplicateLogId && !view?.diagnostics.length && !(view && view.branches.length > 1)) return false;
    return [log, ...(view?.branches.map((branch) => branch.log) ?? [])].some(({ localDate }) => within(localDate, windows.previous.startDate));
  });
  const suspects = new Set(suspicious.map(({ id }) => id));
  const currentReliable = suspicious.every((log) => !within(log.localDate)
    && !byLog.get(log.id)?.branches.some((branch) => within(branch.log.localDate)));
  const sourceFor: SourceFor = ({ id, localDate }, exercise, setId, side) => {
    const view = byLog.get(id);
    return { logId: id, localDate, headId: view?.headId ?? null,
      ...(view?.duplicateLogId ? { canOpenLog: false as const } : {}),
      ...(exercise ? { exerciseId: exercise.exerciseId } : {}),
      ...(exercise?.exerciseInstanceId ? { exerciseInstanceId: exercise.exerciseInstanceId } : {}),
      ...(setId ? { setId } : {}), ...(side ? { side } : {}) };
  };
  const sources = currentLogs.map((log) => sourceFor(log));
  const changes: WindowResult['changes'] = suspicious.length ? {} : windows.changes;
  const current = { ...windows.current, volumeGaps: withSafeGaps(windows.current.volumeGaps, suspects) };
  const previous = { ...windows.previous, volumeGaps: withSafeGaps(windows.previous.volumeGaps, suspects) };
  const trainingDays = current.days.filter(({ logCount }) => logCount > 0).length;
  const { planLogs, coverage } = coverPlanSessions(currentLogs);
  const { distribution, points, groupsUnknown, timed, timingUnknown } = recordedPeriodDetails(currentLogs, catalog, sourceFor);
  const facts: WorkoutPeriodFact[] = [];
  if (current.logCount) {
    const freeSessions = currentLogs.filter((log) => log.source === 'free').length;
    facts.push({ id: 'training', kind: 'training', title: '训练天数与场次', detail: `${trainingDays} 个训练日，共 ${current.logCount} 场。`,
      metrics: { days: trainingDays, sessions: current.logCount, planSessions: coverage.planSessions, freeSessions,
        manualSessions: current.logCount - freeSessions - coverage.planSessions }, sources, modelEligible: currentReliable });
    if (coverage.planSessions) {
      const { planSessions, knownSessions, originalSets, targetSets, completedSets } = coverage;
      const scope = `${planSessions} 场计划训练，${knownSessions} 场有开练目标证据。`;
      facts.push({ id: 'coverage', kind: 'coverage', title: '计划目标组覆盖',
        detail: `${scope}${originalSets === null ? '' : `已知场次原定 ${originalSets} 组，本次目标 ${targetSets} 组，完成 ${completedSets} 组。`}`,
        metrics: { planSessions, knownSessions, ...(originalSets === null ? {} : { originalSets, targetSets: targetSets!, completedSets: completedSets! }) },
        sources: planLogs.map((log) => sourceFor(log)), modelEligible: currentReliable });
    }
    if (current.hasKnownGroupCount || current.totalVolumeKg !== null) {
      const { totalVolumeKg, totalSets, hasKnownGroupCount, groupCountsKnown, volumeComplete } = current;
      facts.push({ id: 'effort', kind: 'effort', title: '有效组和已知训练容量',
        detail: `有效组${hasKnownGroupCount ? `已知 ${totalSets} 组` : '缺少组数依据'}，训练容量${totalVolumeKg === null ? '缺少可计算数据' : `已知 ${totalVolumeKg} kg` }。`,
        metrics: { ...(hasKnownGroupCount ? { knownSets: totalSets } : {}), ...(totalVolumeKg === null ? {} : { volumeKg: totalVolumeKg }),
          groupCountsComplete: Number(groupCountsKnown), volumeComplete: Number(totalVolumeKg !== null && volumeComplete) },
        sources, modelEligible: currentReliable && (totalVolumeKg === null || Number.isFinite(totalVolumeKg)) });
    }
    if (timed.length) {
      facts.push({ id: 'timed', kind: 'timed', title: '实录计时', detail: `逐组共记录 ${current.timedSeconds} 秒。`,
        metrics: { seconds: current.timedSeconds, sessions: new Set(timed.map(({ logId }) => logId)).size }, sources: timed, modelEligible: currentReliable });
    }
  }

  const missingVolume = current.volumeGaps.items;
  const missingPlan = planLogs.filter((log) => !log.sourceDraftId || !log.targetSnapshot);
  const currentById = new Map(currentLogs.map((log) => [log.id, log]));
  const volumeSources = missingVolume.flatMap((gap) => {
    const log = currentById.get(gap.logId);
    return log ? [sourceFor(log, log.exercises[gap.exerciseNumber - 1], gap.target?.setId, gap.side)] : [];
  });
  const nextSteps: WorkoutPeriodStep[] = [];
  const missingSources = [...volumeSources, ...groupsUnknown, ...timingUnknown, ...missingPlan.map((log) => sourceFor(log))];
  if (missingSources.length) {
    const volumeSessions = new Set(missingVolume.map(({ logId }) => logId)).size;
    const groupSessions = new Set(groupsUnknown.map(({ logId }) => logId)).size;
    const volumeFields = current.volumeGaps.fieldCount;
    facts.push({ id: 'missing', kind: 'missing', title: '记录缺项',
      detail: [`${volumeSessions} 场缺少完整容量证据`, `${groupSessions} 场组数不全`, `${missingPlan.length} 场缺少计划目标`,
        ...(timingUnknown.length ? [`${timingUnknown.length} 个计时组缺实做秒数`] : [])].join('，') + '。',
      metrics: { volumeFields, volumeSessions, groupSessions, planSessions: missingPlan.length, timedSets: timingUnknown.length },
      sources: missingSources, modelEligible: currentReliable });
    nextSteps.push(missingVolume.some(({ target }) => target)
      ? { kind: 'complete-record', title: '核对可补的记录', reason: '查看原场次和组。能定位的缺项可补记。', sources: volumeSources }
      : { kind: 'view-source', title: '查看缺少依据的记录', reason: '打开原场次核对记录范围。', sources: missingSources });
  }
  const metrics = { ...(changes.logCount === undefined ? {} : { sessionsChangePercent: changes.logCount }),
    ...(changes.totalSets === undefined ? {} : { setsChangePercent: changes.totalSets }),
    ...(changes.totalVolumeKg === undefined ? {} : { volumeChangePercent: changes.totalVolumeKg }) };
  if (Object.keys(metrics).length) {
    const text = Object.entries({ 训练场次: changes.logCount, 有效组: changes.totalSets, 已知容量: changes.totalVolumeKg })
      .flatMap(([name, change]) => change === undefined ? [] : [`${name} ${change > 0 ? '+' : ''}${Number(change.toFixed(1))}%`]).join('，');
    facts.push({ id: 'comparison', kind: 'comparison', title: '相邻等长期间对照', detail: `${previous.startDate} 至 ${previous.endDate}，${text}。`,
      metrics, sources: windowLogs.map((log) => sourceFor(log)), modelEligible: true });
  }
  const prominent = [...distribution].sort(([, left], [, right]) => right.sets - left.sets).slice(0, 3);
  for (const [exerciseId, { name, sets, sources: actionSources }] of prominent) {
    const sessions = new Set(actionSources.map(({ logId }) => logId)).size;
    facts.push({ id: `distribution:${exerciseId}`, kind: 'distribution', title: `${name}的已知组量`,
      detail: `${sessions} 场共 ${sets} 组，本期已知有效组共 ${current.totalSets} 组。`,
      metrics: { knownSets: sets, totalKnownSets: current.totalSets, sessions },
      sources: actionSources, modelEligible: currentReliable });
  }
  facts.push(...performanceFacts(points, currentReliable));
  if (suspicious.length) {
    const conflictSources = suspicious.map((log) => sourceFor(log));
    const detail = `${suspicious.length} 场涉及重复标识、无法应用的更正或并行修订。涉及这些来源的事实暂停提供给模型。`;
    facts.push({ id: 'conflict', kind: 'conflict', title: '来源需要核对', detail, metrics: {}, sources: conflictSources, modelEligible: false });
    nextSteps.unshift({ kind: 'review-source', title: '核对来源与更正', reason: detail, sources: conflictSources });
  }
  if (sources.length) nextSteps.push({ kind: 'view-source', title: '查看本期训练记录', reason: '按原日期和场次核对实做。', sources });
  else nextSteps.push({ kind: 'view-history', title: '查看训练日历', reason: '本期没有已保存的训练场次。', sources: [] });

  // 这里使用实际日志而非计数摘要，备注更正或来源替换也能使已预览的报告过期。
  const revisions = [...new Set([...windowLogs, ...suspicious])].map((log) => {
    const view = byLog.get(log.id);
    return [log, view?.headId, view?.duplicateLogId, view?.branches.map(({ revisionId, log: branch }) => [revisionId, branch.localDate]), view?.diagnostics];
  });
  const evidence = facts.map(({ id, modelEligible, metrics, sources }) => [id, modelEligible, metrics, sources]);
  return { period, range, current, previous, changes, trainingDays, coverage, conflictedSessions: suspicious.length,
    revision: JSON.stringify([period, today, previous.startDate, range, revisions, evidence]), facts, nextSteps };
}
