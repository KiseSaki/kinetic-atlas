import type { AppearanceMode } from './appearance';

export const APPEARANCE_STORAGE_KEY = 'kinetic-atlas-appearance-v1';

interface AppearanceStorage {
  getItem(key: string): Promise<string | null>;
  getAllKeys(): Promise<readonly string[]>;
  setItem(key: string, value: string): Promise<void>;
}

interface AppearancePreference {
  mode: AppearanceMode | null;
  saveFailed: boolean;
}

function isAppearanceMode(value: unknown): value is AppearanceMode {
  return value === 'system' || value === 'light' || value === 'dark';
}

export function createAppearancePreference(storage: AppearanceStorage) {
  const initial: AppearancePreference = { mode: null, saveFailed: false };
  const listeners = new Set<() => void>();
  let preference = initial;
  let restoration: Promise<void> | undefined;
  let pendingWrite = Promise.resolve();
  let revision = 0;

  function publish(next: AppearancePreference) {
    preference = next;
    for (const notify of listeners) notify();
  }

  function setMode(mode: AppearanceMode): Promise<void> {
    const current = ++revision;
    publish({ mode, saveFailed: false });
    // 串行落盘，跳过已被后续选择取代的待写入值。
    pendingWrite = pendingWrite.then(async () => {
      if (current !== revision) return;
      try {
        await storage.setItem(APPEARANCE_STORAGE_KEY, mode);
      } catch {
        if (current === revision) publish({ mode, saveFailed: true });
      }
    });
    return pendingWrite;
  }

  async function readPreference(existingUserKey: string | undefined) {
    // 只读取键名识别旧安装，不读取训练内容。
    const existingInstall = storage.getAllKeys().then(
      (keys) => keys.some((key) => key === existingUserKey),
      () => undefined,
    );
    const stored = await storage.getItem(APPEARANCE_STORAGE_KEY).catch(() => undefined);
    if (preference.mode !== null) return;
    if (isAppearanceMode(stored)) {
      publish({ mode: stored, saveFailed: false });
      return;
    }

    const existing = await existingInstall;
    if (preference.mode !== null) return;
    if (existing === false && stored === null) {
      // 记住新安装的默认值，首次保存训练数据后仍跟随系统。
      await setMode('system');
      return;
    }
    publish({ mode: existing === false ? 'system' : 'dark', saveFailed: false });
  }

  return {
    getSnapshot: () => preference,
    getServerSnapshot: () => initial,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
    restore(existingUserKey: string | undefined) {
      restoration ??= readPreference(existingUserKey);
      return restoration;
    },
    setMode,
  };
}
