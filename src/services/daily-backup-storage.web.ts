import { createDailyBackupStorage, dailyBackupNames } from './daily-backup-repository';
import { createBrowserRecoveryPointFiles } from './recovery-point-storage.web';

export * from './daily-backup-repository';

export const dailyBackupStorage = createDailyBackupStorage(createBrowserRecoveryPointFiles(() => globalThis.indexedDB, {
  databaseName: 'kinetic-atlas-local-daily-backups', storeName: 'daily-backups', names: dailyBackupNames,
}));
