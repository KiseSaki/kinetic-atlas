import { exerciseCatalog, isCustomExerciseItem, type ExerciseCatalog } from '@/services/custom-exercise-service';
import { isWorkoutDraftExerciseCompleted, readRecordedExercise, validatePrescription, workoutExerciseModes, workoutLogForDraft } from '@/services/training-cycle-service';
import { sessionSeconds } from '@/services/training-time-service';
import type { WorkoutEntry } from '@/services/workout-entry-service';
import { createWorkoutTargetSnapshot, isWorkoutTargetSet } from '@/services/workout-goal-service';
import { resolveWorkoutLogHistory, type WorkoutLogHistory } from '@/services/workout-log-revision-service';
import { summarizeWorkoutOutcome } from '@/services/workout-summary-service';
import { compareWorkoutOriginalTargets, sameUnitWorkoutLogs, type WorkoutTargetOrigin } from '@/services/workout-target-service';
import type { ExercisePrescription, LocalDateKey, PlanWorkoutLog, WorkoutLog, WorkoutTargetSnapshot } from '@/types/training';
import { bodyPartLabels, targetLabels } from '@/utils/labels';

type HomeWorkoutEntry = Extract<WorkoutEntry, { kind: 'start' | 'resume' }>;

export interface HomeSessionSelection {
  planId: string;
  nextSessionId: string;
  sessionId: string;
}

export interface WorkoutRowComparison extends WorkoutTargetOrigin {
  name: string;
  logId: string;
  localDate: LocalDateKey;
  exerciseNumber: number;
  setNumber: number;
  setId: string;
  value: string;
}

export interface HomeSessionReview {
  logId: string;
  localDate: LocalDateKey;
  canOpenLog: boolean;
  headline: string;
  headlineBase: string;
  replacements?: number;
  details: string[];
  arrangement?: '本次按原动作和组数' | '计划已调整' | '上次处方资料不足';
  comparisons: WorkoutRowComparison[];
}

/** 只为该行寻找可核对的实做数值，不据此判断达标或生成加重建议。 */
function comparisonForRow(
  logs: readonly PlanWorkoutLog[], row: WorkoutTargetSnapshot['rows'][number], catalog: ExerciseCatalog,
): WorkoutRowComparison | undefined {
  for (const log of logs) {
    const matches = log.exercises.filter((item) => item.planExerciseId === row.planExerciseId);
    const [item] = matches;
    if (matches.length !== 1 || !item || item.exerciseId !== row.exerciseId || item.source?.kind === 'temporary') continue;
    const record = readRecordedExercise(item);
    if (!record?.volumeComplete || workoutExerciseModes([record]) !== (row.type === 'timed' ? 'time' : 'ordinary')) continue;
    const target = log.targetSnapshot?.rows.find(({ planExerciseId }) => planExerciseId === row.planExerciseId);
    const scope = log.sourceDraftId && item.exerciseInstanceId ? { draftId: log.sourceDraftId, exerciseInstanceId: item.exerciseInstanceId } : undefined;
    const set = record.sets.find((candidate) => candidate.type === row.type && !candidate.split
      && (!log.targetSnapshot || (target?.targetSets && scope && isWorkoutTargetSet(scope, candidate, target, item.plannedSetCount ?? 0))));
    if (!set?.id || item.sets?.filter(({ id }) => id === set.id).length !== 1) continue;
    return {
      planId: log.planId, planSessionId: log.planSessionId, planExerciseId: row.planExerciseId, exerciseId: item.exerciseId,
      name: item.chineseNameSnapshot?.trim() || catalog.byId.get(item.exerciseId)?.chineseName || '未知动作',
      logId: log.id, localDate: log.localDate, exerciseNumber: log.exercises.indexOf(item) + 1,
      setId: set.id, setNumber: item.sets.indexOf(set) + 1,
      value: set.type === 'timed' ? `${set.durationSeconds} 秒` : `${set.weightKg} kg × ${set.reps} 次`,
    };
  }
}

function reviewPreviousSession(
  previous: PlanWorkoutLog, logs: readonly PlanWorkoutLog[], current: WorkoutTargetSnapshot | undefined,
  catalog: ExerciseCatalog, byLog: WorkoutLogHistory['byLog'],
): HomeSessionReview {
  const { goals, effectiveSets, groupCountsKnown, hasKnownGroupCount, timedSeconds } = summarizeWorkoutOutcome(previous);
  const { targetSnapshot: original, exercises } = previous;
  const details: string[] = [];
  const session = previous.sessionNameSnapshot?.trim() || '同一单元';
  const count = hasKnownGroupCount ? `${groupCountsKnown ? '' : '已知 '}${effectiveSets} 个有效组` : '组数未记录';
  const headlineBase = `上次${session} · ${goals ? `实做 ${goals.completedSets}/${goals.targetSets} 组，原定 ${goals.originalSets} 组`
    : timedSeconds > 0 ? `${count}，计时 ${timedSeconds} 秒` : count}`;
  const review: HomeSessionReview = {
    logId: previous.id, localDate: previous.localDate, canOpenLog: !byLog.get(previous.id)?.duplicateLogId,
    headlineBase, headline: headlineBase,
    details, comparisons: [],
  };
  const reliable = logs.filter(({ id }) => {
    const view = byLog.get(id);
    return !view?.duplicateLogId && !(view && view.branches.length > 1);
  });
  for (const row of current?.rows ?? []) {
    const comparison = comparisonForRow(reliable, row, catalog);
    if (comparison) review.comparisons.push(comparison);
  }
  if (reliable[0] !== previous) {
    details.push(review.canOpenLog ? '上次记录有更正分歧，请先核对原记录。' : '上次记录编号重复，暂时无法确定来源。');
    return review;
  }
  if (!goals || !original) {
    details.push('上次没有保存原定目标，仅展示实做记录。');
    return review;
  }
  const name = (id: string) => exercises.find((item) => item.exerciseId === id)?.chineseNameSnapshot?.trim()
    || catalog.byId.get(id)?.chineseName || '未知动作';
  let replacements = 0;
  let identified = original.sessionIds[previous.sessionOrderSnapshot] === previous.planSessionId;
  for (const row of goals.rows) {
    const lines = exercises.filter((item) => item.planExerciseId === row.planExerciseId && item.source?.kind !== 'temporary');
    const action = name(row.originalExerciseId);
    if (!lines.length || lines.some(({ source }) => source?.kind === 'replacement' && source.originalExerciseId !== row.originalExerciseId)) {
      identified = false;
    }
    const changed = [...new Set([row.exerciseId, ...lines.map((line) => line.exerciseId)])].filter((id) => id !== row.originalExerciseId);
    if (changed.length) {
      replacements++;
      details.push(`${action} 替换为 ${changed.map(name).join('、')}`);
    }
    if (!row.targetSets) details.push(`${action} 上次未安排`);
    else {
      if (row.targetSets < row.originalSets) details.push(`${action} 从 ${row.originalSets} 组减为 ${row.targetSets} 组`);
      if (lines.length && lines.every((line) => line.skipped)) details.push(`${action} 上次跳过`);
      else if (row.completedSets < row.targetSets) details.push(`${action} 上次完成 ${row.completedSets}/${row.targetSets} 组`);
    }
  }
  if (replacements) {
    review.replacements = replacements;
    review.headline += `，替换 ${replacements} 项`;
  }
  const additions = exercises.filter((item) => item.source?.kind === 'temporary' && readRecordedExercise(item));
  if (additions.length) details.push(`临时加练 ${additions.map((item) => name(item.exerciseId)).join('、')}`);
  if (goals.extraSets) details.push(`额外完成 ${goals.extraSets} 组`);
  if (goals.partialSideSets) details.push(`只完成一侧 ${goals.partialSideSets} 组`);
  if (goals.isDeload) details.push('上次为减量训练');
  if (current && identified) {
    const comparison = compareWorkoutOriginalTargets(original, current);
    if (comparison.status === 'same') {
      if (replacements || goals.originalSets !== goals.targetSets) review.arrangement = '本次按原动作和组数';
    } else {
      review.arrangement = comparison.status === 'unknown' ? '上次处方资料不足' : '计划已调整';
      details.push(comparison.reason);
    }
  }
  return review;
}

function homePrescription(prescription: ExercisePrescription | undefined) {
  if (!prescription || !Number.isInteger(prescription.sets) || prescription.sets <= 0) return null;
  let label = `${prescription.sets} 组`;
  const { durationSeconds, repMin, repMax } = prescription;
  if (durationSeconds !== undefined && durationSeconds > 0) {
    label += ` × ${durationSeconds} 秒`;
  } else if (repMin !== undefined && repMin > 0) {
    const reps = repMax !== undefined && repMax > repMin ? `${repMin}–${repMax}` : repMin;
    label += ` × ${reps} 次`;
  }
  return { label, sets: validatePrescription(prescription).valid ? prescription.sets : null };
}

export function homeSessionPreview(
  entry: HomeWorkoutEntry, logs: readonly WorkoutLog[], selection?: HomeSessionSelection | null, catalog = exerciseCatalog(),
  options: { nowIso?: string; byLog?: WorkoutLogHistory['byLog'] } = {},
) {
  const draft = entry.kind === 'resume' ? entry.draft : null;
  const free = draft?.source === 'free';
  const planDraft = draft?.source === 'plan' ? draft : undefined;
  const sessionId = planDraft?.planSessionId ?? (entry.kind === 'start' ? entry.session.id : undefined);
  const planId = planDraft?.planId ?? (entry.kind === 'start' ? entry.plan.id : undefined);
  const ownLog = draft ? workoutLogForDraft(logs, draft.id) : undefined;
  const steps = free ? [] : entry.plan?.sessions ?? [];
  const selected = entry.kind === 'start' && selection?.planId === entry.plan.id
    && selection.nextSessionId === entry.session.id && selection.sessionId !== entry.session.id
    ? steps.find(({ id }) => id === selection.sessionId)
    : undefined;
  const session = free ? undefined : selected ?? entry.session;
  const prescribed = session?.exercises ?? [];
  const rows = draft ? draft.exercises.map((action) => {
    const recordedPrescription = prescribed.find(({ id, exerciseId }) => id === action.planExerciseId && exerciseId === action.exerciseId);
    const currentPrescription = action.prescriptionTargets
      ? { ...action.prescriptionTargets, sets: action.plannedSetCount } : recordedPrescription?.prescription;
    return {
      id: action.exerciseInstanceId,
      exerciseId: action.exerciseId,
      name: action.chineseNameSnapshot,
      prescription: homePrescription(currentPrescription),
      completed: isWorkoutDraftExerciseCompleted(action),
    };
  }) : [...prescribed].sort((a, b) => a.order - b.order).map((action) => ({
    id: action.id,
    exerciseId: action.exerciseId,
    name: catalog.byId.get(action.exerciseId)?.chineseName ?? '未知动作',
    prescription: homePrescription(action.prescription),
    completed: false,
  }));

  const targets = [...new Set(rows.flatMap(({ exerciseId }) => {
    const exercise = catalog.byId.get(exerciseId);
    const label = exercise ? isCustomExerciseItem(exercise) ? exercise.muscleName : targetLabels[exercise.target] ?? bodyPartLabels[exercise.bodyPart] : undefined;
    return label ? [label] : [];
  }))];
  const viewedSessionId = planDraft?.planSessionId ?? session?.id;
  const relatedLogs = !planId || !viewedSessionId ? [] : sameUnitWorkoutLogs(logs, planId, viewedSessionId, {
    before: draft?.startedAt ?? options.nowIso, excludeDraftId: draft?.id,
  });
  const previous = relatedLogs[0];
  const current = entry.kind === 'start' && session && previous ? createWorkoutTargetSnapshot(entry.plan, session) : undefined;
  const stepIndex = steps.findIndex(({ id }) => id === sessionId);
  const totalSets = rows.reduce<number | null>((total, row) => {
    const sets = row.prescription?.sets;
    return total !== null && sets != null ? total + sets : null;
  }, 0);
  const estimate = entry.kind === 'start' && totalSets
    ? sessionSeconds(prescribed.map(({ id, prescription }) => ({ sourceRowId: id, prescription })), session?.supersets)
    : null;

  return {
    name: free ? '自由训练' : planDraft?.planSnapshot?.sessionName || session?.name?.trim()
      || (ownLog?.source === 'plan' ? ownLog.sessionNameSnapshot?.trim() : undefined) || '训练草稿',
    cycle: planDraft?.cycleNumber ?? (entry.kind === 'start' ? entry.plan.cycleNumber : undefined),
    isDeload: draft ? planDraft?.targetSnapshot?.isDeload : session?.isDeload === true,
    targets: targets.length > 3 ? `${targets.slice(0, 3).join(' · ')} 等` : targets.join(' · '),
    completed: rows.filter((row) => row.completed).length,
    steps,
    stepIndex,
    previewSessionId: selected?.id,
    nextSessionName: entry.kind === 'start' ? entry.session.name.trim() || `第 ${entry.plan.currentSessionIndex + 1} 练` : undefined,
    rows,
    totalSets,
    estimatedSeconds: Number.isFinite(estimate) ? estimate : null,
    previous,
    previousReview: previous ? reviewPreviousSession(previous, relatedLogs, current, catalog,
      options.byLog ?? resolveWorkoutLogHistory(logs, []).byLog) : undefined,
  };
}
