import { createDailyBackupStorage } from './daily-backup-repository';
import { createNativeBackupFiles } from './recovery-point-storage';

export * from './daily-backup-repository';

export const dailyBackupStorage = createDailyBackupStorage(createNativeBackupFiles('liji-daily-backups-v1'));
