import { createRecoveryPointStorage, RecoveryPointChangedError, recoveryPointNames, type RecoveryPointFiles } from '@/services/recovery-point-repository';

export * from '@/services/recovery-point-repository';

/** Node 测试使用独立内存，避免加载 Expo 文件模块或访问真实设备数据。 */
export function memoryRecoveryPointFiles(selectKeys = recoveryPointNames) {
  const values = new Map<string, string>();
  function match(expected?: readonly string[]) {
    if (expected && JSON.stringify(selectKeys([...values.keys()])) !== JSON.stringify(expected)) {
      throw new RecoveryPointChangedError();
    }
  }
  const files: RecoveryPointFiles = {
    keys: async () => [...values.keys()],
    get: async (name) => values.get(name) ?? null,
    add: async (name, content, expected) => {
      match(expected);
      if (values.has(name)) throw new Error('恢复点已经存在。');
      values.set(name, content);
    },
    remove: async (names, expected) => { match(expected); for (const name of names) values.delete(name); },
  };
  return { files, values };
}

export const recoveryPointStorage = createRecoveryPointStorage(memoryRecoveryPointFiles().files);
