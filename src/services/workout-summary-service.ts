import { workoutPersonalRecords, type PersonalRecord } from '@/services/personal-record-service';
import type { ExerciseCatalog } from '@/services/custom-exercise-service';
import { formatWorkoutSetSides } from '@/services/workout-set-sides';
import { isWorkoutTargetSet, projectWorkoutGoals, type WorkoutGoals } from '@/services/workout-goal-service';
import { workoutVolumeGaps, type WorkoutLogHistory, type WorkoutVolumeGaps } from '@/services/workout-log-revision-service';
import { newestWorkoutLogs, readRecordedExercise, roundTrainingVolumeKg, workoutDuration, workoutExerciseModes, workoutSetSequence, type RecordedExercise } from '@/services/training-cycle-service';
import type { LocalDateKey, WorkoutExerciseResult, WorkoutLog } from '@/types/training';

export interface WorkoutSummaryNextSession {
  id: string;
  name: string;
  order: number;
  cycleNumber: number;
}

/** 唯一有依据的下一练来自拍下该次推进时的结果，不解读当前计划。 */
export interface WorkoutSummaryReceipt {
  logId: string;
  log: WorkoutLog;
  nextSession: WorkoutSummaryNextSession;
}

export interface WorkoutSummaryExercise {
  key: string;
  exerciseId: string;
  name: string;
  status: 'completed' | 'partial' | 'skipped' | 'unrecorded';
  kind: 'planned' | 'temporary' | 'replacement' | 'free' | 'manual';
  originalExerciseId?: string;
  effectiveSets: number;
  groupCountsKnown: boolean;
  hasKnownGroupCount: boolean;
  timedSeconds: number;
  volumeKg: number | null;
  volumeComplete: boolean;
  plannedSets?: number;
  splitSets?: string[];
}

export interface WorkoutSummaryComparison {
  logId: string;
  volumeGaps: WorkoutVolumeGaps;
  localDate: LocalDateKey;
  effectiveSets: number;
  groupCountsKnown: boolean;
  hasKnownGroupCount: boolean;
  timedSeconds: number;
  volumeKg: number | null;
  volumeComplete: boolean;
  comparable: boolean;
  reason?: string;
  groupsComparable: boolean;
  volumeComparable: boolean;
  timedComparable: boolean;
  groupsChangePercent?: number;
  volumeChangePercent?: number;
}

export interface WorkoutSummary {
  log: WorkoutLog;
  volumeGaps: WorkoutVolumeGaps;
  goals?: WorkoutGoals;
  durationSeconds: number | null;
  elapsedSeconds: number | null;
  pausedSeconds: number | null;
  completedActions: number;
  plannedActions: number | null;
  effectiveSets: number;
  groupCountsKnown: boolean;
  hasKnownGroupCount: boolean;
  volumeKg: number | null;
  volumeComplete: boolean;
  timedSeconds: number;
  rows: WorkoutSummaryExercise[];
  previous?: WorkoutSummaryComparison;
  earlierComparable?: { logId: string; localDate: LocalDateKey };
  records: PersonalRecord[];
  nextSession?: WorkoutSummaryNextSession;
}

function isPartialResult(log: WorkoutLog, exercise: WorkoutExerciseResult, recorded: RecordedExercise): boolean {
  if (recorded.sets.some(({ split }) => split?.endedWith !== undefined)) return true;
  const planned = exercise.plannedSetCount;
  if (planned === undefined || planned <= 0 || exercise.setModel !== 'confirmed') return false;
  if (recorded.sets.length < planned) return true;
  if (!log.sourceDraftId || !exercise.exerciseInstanceId) return false;
  const scope = { draftId: log.sourceDraftId, exerciseInstanceId: exercise.exerciseInstanceId };
  const target = log.source === 'plan' && log.targetSnapshot?.rows.find((row) => row.planExerciseId === exercise.planExerciseId);
  if (target) {
    const limit = exercise.plannedSequenceLimit ?? planned;
    return target.targetSets > 0 && new Set(recorded.sets.filter((set) => isWorkoutTargetSet(scope, set, target, limit))
      .map(({ id }) => id)).size < planned;
  }
  if (log.exercises.some((row) => row !== exercise && row.planExerciseId === exercise.planExerciseId)) return false;
  const sequence = recorded.sets.map((set) => workoutSetSequence(scope, set.id));
  // 只有可验证的原组号才能判断额外组是否占了未确认的目标位置。
  return sequence.every((index) => index !== null) && new Set(sequence.filter((index) => index !== null && index < planned)).size < planned;
}

function projectSummary(log: WorkoutLog) {
  const plannedLines = new Set<string>();
  const recordedById = new Map<string, RecordedExercise[]>();
  let completedActions = 0;
  let effectiveSets = 0;
  let timedSeconds = 0;
  let volumeKg: number | null = null;
  let volumeComplete = true;
  let groupCountsKnown = true;
  let hasKnownGroupCount = false;
  let plannedLinesKnown = true;

  const rows = log.exercises.map((exercise, index): WorkoutSummaryExercise => {
    const recorded = readRecordedExercise(exercise);
    const source = exercise.source;
    if (log.source === 'plan' && source?.kind !== 'temporary') {
      if (exercise.planExerciseId) plannedLines.add(exercise.planExerciseId);
      else plannedLinesKnown = false;
    }
    const splitSets = recorded?.sets.flatMap((set, setIndex) => {
      const text = formatWorkoutSetSides(set);
      if (!text) return [];
      const index = exercise.sets?.length === recorded.sets.length ? setIndex : exercise.sets?.indexOf(set) ?? setIndex;
      return [`第 ${index + 1} 组 · ${text}`];
    });
    if (recorded) {
      completedActions += 1;
      effectiveSets += recorded.totalSets;
      groupCountsKnown &&= recorded.groupCountsKnown;
      hasKnownGroupCount ||= recorded.groupCountsKnown;
      volumeComplete &&= recorded.volumeComplete;
      if (recorded.volumeKg !== null) volumeKg = (volumeKg ?? 0) + recorded.volumeKg;
      timedSeconds += recorded.timedSeconds;
      const entries = recordedById.get(exercise.exerciseId) ?? [];
      entries.push(recorded);
      recordedById.set(exercise.exerciseId, entries);
    }

    const status = exercise.skipped ? 'skipped' : recorded ? isPartialResult(log, exercise, recorded) ? 'partial' : 'completed' : 'unrecorded';
    return {
      key: exercise.exerciseInstanceId ? `instance-${exercise.exerciseInstanceId}` : `legacy-${index}`,
      exerciseId: exercise.exerciseId,
      name: (typeof exercise.chineseNameSnapshot === 'string' && exercise.chineseNameSnapshot.trim())
        || (typeof exercise.englishNameSnapshot === 'string' && exercise.englishNameSnapshot.trim()) || exercise.exerciseId,
      status,
      kind: log.source === 'plan' ? source?.kind ?? 'planned' : log.source,
      ...(source?.kind === 'replacement' ? { originalExerciseId: source.originalExerciseId } : {}),
      ...(exercise.plannedSetCount === undefined ? {} : { plannedSets: exercise.plannedSetCount }),
      effectiveSets: recorded?.totalSets ?? 0,
      groupCountsKnown: recorded?.groupCountsKnown ?? true,
      hasKnownGroupCount: recorded?.groupCountsKnown ?? false,
      timedSeconds: recorded?.timedSeconds ?? 0,
      volumeKg: roundTrainingVolumeKg(recorded?.volumeKg ?? null),
      volumeComplete: recorded?.volumeComplete ?? true,
      ...(splitSets?.length ? { splitSets } : {}),
    };
  });

  return {
    rows, recordedById, completedActions,
    plannedActions: log.source === 'plan' && plannedLinesKnown && plannedLines.size ? plannedLines.size : null,
    effectiveSets, timedSeconds, groupCountsKnown, hasKnownGroupCount, volumeKg: roundTrainingVolumeKg(volumeKg), volumeComplete,
  };
}

/** 复用总结的有效组与容量口径，首页不计算整场比较或历史纪录。 */
export function summarizeWorkoutOutcome(log: WorkoutLog) {
  const { completedActions, effectiveSets, groupCountsKnown, hasKnownGroupCount, timedSeconds, volumeKg, volumeComplete, rows } = projectSummary(log);
  const firstExerciseName = rows.find(({ status }) => status === 'completed' || status === 'partial')?.name;
  return { log, goals: projectWorkoutGoals(log), completedActions, effectiveSets, groupCountsKnown, hasKnownGroupCount, timedSeconds, volumeKg, volumeComplete,
    ...(firstExerciseName ? { firstExerciseName } : {}) };
}

function changePercent(current: number | null, previous: number | null): number | undefined {
  if (current === null || previous === null || previous <= 0) return undefined;
  const change = (current - previous) / previous * 100;
  return Number.isFinite(change) ? change : undefined;
}

function comparisonReason(current: Map<string, RecordedExercise[]>, previous: Map<string, RecordedExercise[]>) {
  let performed = false;
  for (const id of new Set([...current.keys(), ...previous.keys()])) {
    const now = current.get(id) ?? [];
    const before = previous.get(id) ?? [];
    const a = workoutExerciseModes(now);
    const b = workoutExerciseModes(before);
    if ((!a && now.some((row) => !row.sets.length || row.sets.some((set) => set.type !== 'warmup')))
      || (!b && before.some((row) => !row.sets.length || row.sets.some((set) => set.type !== 'warmup')))) {
      return '缺少可核对的逐组明细，分别查看两场成绩。';
    }
    if (!a && !b) continue;
    if (!now.length || !before.length) return '两场的实际动作不同，分别查看成绩。';
    if (!a || !b) return '有动作在其中一场只做了热身，不能和正式训练比较。';
    if (a !== b) return '两场的组型或完成侧别不同，分别查看成绩。';
    performed = true;
  }
  return performed ? undefined : '只有热身或没有可比较的实做组。';
}

function comparePrevious(
  previousLog: WorkoutLog, current: ReturnType<typeof projectSummary>, allLogs: readonly WorkoutLog[], conflict: boolean,
): WorkoutSummaryComparison {
  const previous = projectSummary(previousLog);
  const reason = conflict ? '记录有重复或更正分歧，核对后再比较。' : comparisonReason(current.recordedById, previous.recordedById);
  const comparable = reason === undefined;
  const groupsChangePercent = comparable && current.groupCountsKnown && previous.groupCountsKnown
    ? changePercent(current.effectiveSets, previous.effectiveSets) : undefined;
  const volumeChangePercent = comparable && current.volumeComplete && previous.volumeComplete
    ? changePercent(current.volumeKg, previous.volumeKg) : undefined;
  return {
    logId: previousLog.id, localDate: previousLog.localDate, effectiveSets: previous.effectiveSets,
    volumeGaps: workoutVolumeGaps(previous.volumeComplete ? [] : [previousLog], allLogs),
    groupCountsKnown: previous.groupCountsKnown, hasKnownGroupCount: previous.hasKnownGroupCount,
    volumeKg: previous.volumeKg, volumeComplete: previous.volumeComplete, timedSeconds: previous.timedSeconds,
    comparable, ...(reason ? { reason } : {}), groupsComparable: groupsChangePercent !== undefined, volumeComparable: volumeChangePercent !== undefined,
    timedComparable: comparable && current.timedSeconds > 0 && previous.timedSeconds > 0,
    ...(groupsChangePercent === undefined ? {} : { groupsChangePercent }),
    ...(volumeChangePercent === undefined ? {} : { volumeChangePercent }),
  };
}

/** 实时总结与历史共用纯查询。缺失、待保存的日志都不会产生总结。 */
export function workoutSummary(
  logs: readonly WorkoutLog[], logId: string, { pendingLogId, receipt, originalLog, catalog, byLog }: {
    pendingLogId?: string | undefined;
    byLog?: WorkoutLogHistory['byLog'];
    receipt?: WorkoutSummaryReceipt | null;
    originalLog?: WorkoutLog | undefined;
    catalog?: ExerciseCatalog;
  } = {},
): WorkoutSummary | null {
  if (pendingLogId === logId) return null;
  const ordered = newestWorkoutLogs(logs.filter(({ id }) => id !== pendingLogId));
  const index = ordered.findIndex(({ id }) => id === logId);
  const log = ordered[index];
  if (!log) return null;

  const earlier = ordered.slice(index + 1).filter((candidate) => candidate.id !== logId
    && (log.sourceDraftId === undefined || candidate.sourceDraftId !== log.sourceDraftId));
  const current = projectSummary(log);
  const conflict = (item: WorkoutLog) => {
    const view = byLog?.get(item.id);
    return view ? view.duplicateLogId || view.branches.length > 1 : ordered.some((other) => other !== item && other.id === item.id);
  };
  const sameUnit = log.source === 'plan' ? earlier.filter((candidate) => candidate.source === 'plan'
    && candidate.planId === log.planId && candidate.planSessionId === log.planSessionId) : [];
  const adjacent = sameUnit[0];
  const previous = adjacent ? comparePrevious(adjacent, current, ordered, conflict(log) || conflict(adjacent)) : undefined;
  // 更早的依据只能单独回看，不能替换相邻场次或跨过缺项计算涨跌。
  const comparable = previous && (!previous.comparable || !previous.volumeComplete) && !conflict(log)
    && current.groupCountsKnown && current.volumeComplete ? sameUnit.slice(1).find((candidate) => {
      if (conflict(candidate)) return false;
      const other = projectSummary(candidate);
      return other.groupCountsKnown && other.volumeComplete && !comparisonReason(current.recordedById, other.recordedById);
    }) : undefined;
  const records = earlier.length ? workoutPersonalRecords([log, ...earlier], { exerciseIds: [...current.recordedById.keys()], ...(catalog ? { catalog } : {}) })
    .flatMap(({ sessions }) => sessions.find((session) => session.logId === logId)?.records.filter(({ kind }) => kind === 'record') ?? []) : [];
  const nextSession = log.source === 'plan' && !conflict(log) && receipt?.logId === logId
    && receipt.log === (byLog?.get(logId)?.original ?? originalLog ?? log) ? receipt.nextSession : undefined;
  const goals = projectWorkoutGoals(log);
  return {
    log, ...workoutDuration(log),
    volumeGaps: workoutVolumeGaps(current.volumeComplete ? [] : [log], ordered),
    completedActions: current.completedActions, plannedActions: current.plannedActions, effectiveSets: current.effectiveSets,
    groupCountsKnown: current.groupCountsKnown, hasKnownGroupCount: current.hasKnownGroupCount,
    volumeKg: current.volumeKg, volumeComplete: current.volumeComplete, timedSeconds: current.timedSeconds, rows: current.rows, records,
    ...(goals ? { goals } : {}), ...(previous ? { previous } : {}), ...(nextSession ? { nextSession } : {}),
    ...(comparable ? { earlierComparable: { logId: comparable.id, localDate: comparable.localDate } } : {}),
  };
}
