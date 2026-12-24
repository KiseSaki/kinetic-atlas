import type { BackupSummary } from '@/services/backup-service';
import { selectWorkoutLogHistory, type UserState } from '@/stores/user-store';

export const workoutRevisionMergeExplanation = '两端的更正历史会合并保留。遇到分支时暂用共同基线，可在训练记录中比较并选择；隔离项可在训练数据查看。';

export function revisionSummaryText({ revisions, revisionConflicts, revisionDiagnostics }: Pick<
  BackupSummary, 'revisions' | 'revisionConflicts' | 'revisionDiagnostics'
>) {
  const details = [`${revisions} 条历史修订`];
  if (revisionConflicts) details.push(`${revisionConflicts} 条训练记录有待选择的分支`);
  if (revisionDiagnostics) details.push(`${revisionDiagnostics} 项隔离诊断`);
  return details.join('、');
}

export function mergedRevisionSummary(state: UserState) {
  const history = selectWorkoutLogHistory(state);
  const revisionConflicts = [...history.byLog.values()].filter(({ branches }) => branches.length > 1).length;
  return revisionSummaryText({ revisions: state.workoutLogRevisions.length, revisionConflicts, revisionDiagnostics: history.diagnostics.length });
}

export function workoutBackupUploadError(state: Pick<UserState, 'pendingWorkoutLogRevisionId' | 'pendingWorkoutSave' | 'pendingManualWorkoutSaveId' | 'pendingPlanFileImport' | 'persistenceError'>) {
  if (state.persistenceError) return '本机训练数据尚未恢复，请先恢复后再上传。';
  if (state.pendingPlanFileImport) return '请先完成计划文件导入，再上传备份。';
  if (state.pendingWorkoutLogRevisionId || state.pendingWorkoutSave || state.pendingManualWorkoutSaveId) {
    return '请先保存待处理的训练打卡、补录或历史更正，再上传备份。';
  }
  return undefined;
}
