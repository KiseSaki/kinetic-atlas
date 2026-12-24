import { migratePersistedState, partializeUserState, readFormatVersion, USER_STATE_VERSION, type PersistedUserState } from '@/stores/user-persistence';
import { mergeChatSessionDeletions, retainChatSessions } from '@/services/chat-deletion-service';
import { parseWorkoutLogRevisions, resolveWorkoutLogHistory } from '@/services/workout-log-revision-service';
import type { CustomExercise } from '@/types/exercise';

/**
 * 训练数据导入导出与本地备份纯函数。
 * 备份只在本机 JSON 文本与状态间流转，不依赖任何后端，始终离线可用。
 */

export const BACKUP_APP_ID = 'kinetic-atlas';
export const BACKUP_VERSION = 1;

export interface BackupFile {
  app: typeof BACKUP_APP_ID;
  backupVersion: number;
  stateVersion: number;
  exportedAt: string;
  data: PersistedUserState;
}

/** 只用本机同 ID 的私有备注恢复动作副本。 */
export function restoreCustomExerciseNotes(incoming: readonly CustomExercise[], local: readonly CustomExercise[]): CustomExercise[] {
  const notesById = new Map(local.map(({ id, note }) => [id, note]));
  return incoming.map((exercise) => {
    const note = notesById.get(exercise.id);
    if (exercise.note === note) return exercise;
    const restored = { ...exercise };
    if (note === undefined) delete restored.note;
    else restored.note = note;
    return restored;
  });
}

/** 只导出持久化白名单，不携带本机试练约定、AI 凭据、授权或自定义动作私有备注。 */
export function sanitizeBackupState(state: PersistedUserState): PersistedUserState {
  const safe = partializeUserState(state);
  return {
    ...safe,
    customExercises: restoreCustomExerciseNotes(safe.customExercises, []),
    aiSettings: {
      apiKey: '', consentAccepted: false, enabled: safe.aiSettings.enabled, selectedModelId: safe.aiSettings.selectedModelId,
    },
  };
}

/** 将当前持久化状态序列化为可读的备份 JSON。 */
export function exportBackup(state: PersistedUserState, nowIso: string): string {
  const backup: BackupFile = {
    app: BACKUP_APP_ID,
    backupVersion: BACKUP_VERSION,
    stateVersion: USER_STATE_VERSION,
    exportedAt: nowIso,
    data: sanitizeBackupState({ ...state, workoutLogRevisions: parseWorkoutLogRevisions(state.workoutLogRevisions) }),
  };
  return JSON.stringify(backup, null, 2);
}

export interface BackupDisclosure {
  bodyWeightRecords: number;
  chatSessions: number;
  chatSessionDeletions: number;
}

export interface BackupSummary extends BackupDisclosure {
  plans: number;
  customExercises: number;
  logs: number;
  revisions: number;
  revisionConflicts: number;
  revisionDiagnostics: number;
  skips: number;
  favorites: number;
  exportedAt: string;
}

type ChatBackup = Pick<PersistedUserState, 'chatSessions' | 'chatSessionDeletions'>;

/** 确认窗口只接收数量，不传会话标题、正文或身体数据原值。 */
export function backupDisclosure(data: ChatBackup & Pick<PersistedUserState, 'bodyWeightRecords'>): BackupDisclosure {
  return {
    chatSessions: data.chatSessions.length,
    chatSessionDeletions: data.chatSessionDeletions?.length ?? 0,
    bodyWeightRecords: data.bodyWeightRecords.length,
  };
}

/** 仅统计删除记录实际命中的会话，整包覆盖导致的丢失另行提示。 */
export function chatDeletionImpact(local: ChatBackup, incoming: ChatBackup) {
  const deleted = mergeChatSessionDeletions(local.chatSessionDeletions, incoming.chatSessionDeletions);
  return {
    local: local.chatSessions.length - retainChatSessions(local.chatSessions, deleted).length,
    incoming: incoming.chatSessions.length - retainChatSessions(incoming.chatSessions, deleted).length,
    pending: deleted.length - new Set(incoming.chatSessionDeletions).size,
  };
}

/** 解析并校验备份 JSON；旧版本或缺失字段通过迁移归一化，非法内容抛出可读错误。 */
export function parseBackup(json: string, fallbackModelId?: string): BackupFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('备份内容不是有效的 JSON');
  }
  const obj = (parsed ?? {}) as Record<string, unknown>;
  if (obj.app !== BACKUP_APP_ID) {
    throw new Error('不是 Kinetic Atlas 的备份文件');
  }
  const version = readFormatVersion(obj.backupVersion, BACKUP_VERSION, '备份文件');
  if (!obj.data || typeof obj.data !== 'object' || Array.isArray(obj.data)) {
    throw new Error('备份文件缺少数据内容');
  }
  // 清除文件夹带的密钥、授权和私有备注。
  const data = sanitizeBackupState(migratePersistedState(obj.data, obj.stateVersion, fallbackModelId));
  return {
    app: BACKUP_APP_ID,
    backupVersion: obj.backupVersion === undefined ? BACKUP_VERSION : version,
    stateVersion: USER_STATE_VERSION,
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : '',
    data,
  };
}

/** 提取备份摘要，供导入前确认与结果反馈。 */
export function summarizeBackup(backup: BackupFile): BackupSummary {
  const history = resolveWorkoutLogHistory(backup.data.workoutLogs, backup.data.workoutLogRevisions);
  const revisionConflicts = [...history.byLog.values()].filter(({ branches }) => branches.length > 1).length;
  return {
    plans: backup.data.plans.length,
    customExercises: backup.data.customExercises.length,
    logs: backup.data.workoutLogs.length,
    revisions: backup.data.workoutLogRevisions.length,
    revisionConflicts,
    revisionDiagnostics: history.diagnostics.length,
    skips: backup.data.workoutSkips.length,
    favorites: backup.data.favorites.length,
    ...backupDisclosure(backup.data),
    exportedAt: backup.exportedAt,
  };
}
