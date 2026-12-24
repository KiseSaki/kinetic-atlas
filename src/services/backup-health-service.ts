import { readRecordedExercise } from '@/services/training-cycle-service';
import type { WorkoutLogHistory } from '@/services/workout-log-revision-service';
import type { WorkoutSetDraft } from '@/types/training';

export interface BackupHealth {
  logs: number;
  duplicateLogs: number;
  incompleteLogs: number;
  missingSets: number;
  missingWeightSets: number;
  missingRepSets: number;
  legacySummaryRows: number;
  missingSummaryWeights: number;
  missingSummaryReps: number;
  revisionDiagnostics: number;
  revisionConflicts: number;
}

/** 旧汇总按动作为单位，逐组缺项按原组计数，左右同一缺项只计一次。 */
export function describeBackupHealth(history: WorkoutLogHistory): BackupHealth {
  const summary: BackupHealth = {
    logs: 0, duplicateLogs: 0, incompleteLogs: 0,
    missingSets: 0, missingWeightSets: 0, missingRepSets: 0, legacySummaryRows: 0,
    missingSummaryWeights: 0, missingSummaryReps: 0,
    revisionDiagnostics: history.diagnostics.length, revisionConflicts: 0,
  };
  for (const { duplicateLogId, effective, branches } of history.byLog.values()) {
    if (branches.length > 1) summary.revisionConflicts++;
    if (duplicateLogId) {
      summary.duplicateLogs++;
      continue;
    }
    summary.logs++;
    let incomplete = false;
    for (const exercise of effective.exercises) {
      const missing = new Set<WorkoutSetDraft>();
      const weights = new Set<WorkoutSetDraft>();
      const reps = new Set<WorkoutSetDraft>();
      const recorded = readRecordedExercise(exercise, ({ set, field }) => {
        missing.add(set);
        (field === 'weightKg' ? weights : reps).add(set);
      });
      if (!recorded) continue;
      if (!recorded.sets.length && exercise.setModel === undefined) {
        const noWeight = recorded.summary.actualWeightKg === undefined;
        const noReps = recorded.summary.actualReps === undefined;
        summary.legacySummaryRows++;
        if (noWeight) summary.missingSummaryWeights++;
        if (noReps) summary.missingSummaryReps++;
        incomplete ||= noWeight || noReps;
      }
      summary.missingSets += missing.size;
      summary.missingWeightSets += weights.size;
      summary.missingRepSets += reps.size;
      incomplete ||= missing.size > 0;
    }
    if (incomplete) summary.incompleteLogs++;
  }
  return summary;
}
