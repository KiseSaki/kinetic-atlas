import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import { createRecoveryPointStorage, RECOVERY_POINT_MAX_FILE_BYTES, type RecoveryPointFiles } from './recovery-point-repository';

export * from './recovery-point-repository';

// Android 备份规则仅包含 sharedpref。其他原生环境使用不会进入系统备份的应用缓存目录。
const base = Platform.OS === 'android' ? FileSystem.documentDirectory : FileSystem.cacheDirectory;

export function createNativeBackupFiles(directoryName: 'liji-recovery-points-v1' | 'liji-daily-backups-v1'): RecoveryPointFiles {
  function rootDirectory(): string {
    if (!base?.startsWith('file:///')) throw new Error('设备缺少应用专用的备份目录。');
    return `${base.replace(/\/+$/u, '')}/${directoryName}`;
  }

  return {
    async keys() {
      const root = rootDirectory();
      const info = await FileSystem.getInfoAsync(root);
      return info.exists ? FileSystem.readDirectoryAsync(root) : [];
    },
    async get(name) {
      const path = `${rootDirectory()}/${name}`;
      const info = await FileSystem.getInfoAsync(path);
      if (!info.exists) return null;
      if (info.isDirectory || (info.size !== undefined && info.size > RECOVERY_POINT_MAX_FILE_BYTES)) throw new Error('备份文件格式无效。');
      return FileSystem.readAsStringAsync(path, { encoding: FileSystem.EncodingType.UTF8 });
    },
    async add(name, content) {
      const root = rootDirectory();
      const path = `${root}/${name}`;
      const temporary = `${root}/writing.pending`;
      await FileSystem.makeDirectoryAsync(root, { intermediates: true });
      if ((await FileSystem.getInfoAsync(path)).exists) throw new Error('备份文件已经存在。');
      try {
        // 同一目录的暂存文件写完并核对后再移到正式文件名。失败时只清理本次暂存。
        await FileSystem.writeAsStringAsync(temporary, content, { encoding: FileSystem.EncodingType.UTF8 });
        if (await FileSystem.readAsStringAsync(temporary, { encoding: FileSystem.EncodingType.UTF8 }) !== content) {
          throw new Error('备份暂存文件未通过回读核对。');
        }
        await FileSystem.moveAsync({ from: temporary, to: path });
      } catch (error) {
        await FileSystem.deleteAsync(temporary, { idempotent: true }).catch(() => undefined);
        throw error;
      }
    },
    async remove(names) {
      const root = rootDirectory();
      for (const name of names) await FileSystem.deleteAsync(`${root}/${name}`, { idempotent: true });
    },
  };
}

export const recoveryPointStorage = createRecoveryPointStorage(createNativeBackupFiles('liji-recovery-points-v1'));
