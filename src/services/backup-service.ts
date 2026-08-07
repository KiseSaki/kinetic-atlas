import { migratePersistedState, type PersistedUserState } from '@/stores/user-persistence';

/**
 * 训练数据导入导出与本地备份纯函数。
 * 备份只在本机 JSON 文本与状态间流转，不依赖任何后端，始终离线可用。
 */

export const BACKUP_APP_ID = 'kinetic-atlas';
export const BACKUP_VERSION = 1;

export interface BackupFile {
  app: typeof BACKUP_APP_ID;
  backupVersion: number;
  exportedAt: string;
  data: PersistedUserState;
}

/** 备份与同步只允许导出非敏感 AI 设置；API Key 只留在当前设备的本地持久化中。 */
export function sanitizeBackupState(state: PersistedUserState): PersistedUserState {
  return {
    ...state,
    aiSettings: { ...state.aiSettings, apiKey: '' },
  };
}

/** 将当前持久化状态序列化为可读的备份 JSON。 */
export function exportBackup(state: PersistedUserState, nowIso: string): string {
  const backup: BackupFile = {
    app: BACKUP_APP_ID,
    backupVersion: BACKUP_VERSION,
    exportedAt: nowIso,
    data: sanitizeBackupState(state),
  };
  return JSON.stringify(backup, null, 2);
}

export interface BackupSummary {
  plans: number;
  logs: number;
  skips: number;
  favorites: number;
  bodyWeightRecords: number;
  exportedAt: string;
}

/** 解析并校验备份 JSON；旧版本或缺失字段通过迁移归一化，非法内容抛出可读错误。 */
export function parseBackup(json: string): BackupFile {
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
  if (!obj.data || typeof obj.data !== 'object') {
    throw new Error('备份文件缺少数据内容');
  }
  // 兼容旧版本可能已经导出过的 Key，导入时也不得把它带入应用状态。
  const data = sanitizeBackupState(migratePersistedState(obj.data));
  return {
    app: BACKUP_APP_ID,
    backupVersion: typeof obj.backupVersion === 'number' ? obj.backupVersion : BACKUP_VERSION,
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : '',
    data,
  };
}

/** 提取备份摘要，供导入前确认与结果反馈。 */
export function summarizeBackup(backup: BackupFile): BackupSummary {
  return {
    plans: backup.data.plans.length,
    logs: backup.data.workoutLogs.length,
    skips: backup.data.workoutSkips.length,
    favorites: backup.data.favorites.length,
    bodyWeightRecords: backup.data.bodyWeightRecords.length,
    exportedAt: backup.exportedAt,
  };
}
