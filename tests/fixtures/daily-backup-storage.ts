import { createDailyBackupStorage, dailyBackupNames } from '@/services/daily-backup-repository';
import { memoryRecoveryPointFiles } from './recovery-point-storage';

export * from '@/services/daily-backup-repository';

export const dailyBackupStorage = createDailyBackupStorage(memoryRecoveryPointFiles(dailyBackupNames).files);
