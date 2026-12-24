import { mediaResourceChoiceKey } from './asset-url';
import { serializeMediaCache } from './media-cache-storage-shared';
import type { MediaCacheKind, MediaCacheUri } from './media-cache-types';
import { PERSONAL_MEDIA_KINDS, selectPersonalMedia, type PersonalMediaCatalog, type PersonalMediaSelection } from './personal-media-catalog';
import { downloadPersonalMedia, type PersonalMediaFetch } from './personal-media-download';
import { personalMediaIndexBytes, PersonalMediaQuotaError, type PersonalMediaIndex, type PersonalMediaStorage } from './personal-media-storage';

export interface PersonalMediaTask {
  status: 'idle' | 'running' | 'completed' | 'canceled' | 'failed';
  requestedIds?: PersonalMediaSelection;
  resourceCount: number;
  completedCount: number;
  updatedCount: number;
  unchangedCount: number;
  failedCount: number;
  downloadedBytes: number;
  message?: string;
}

interface PersonalMediaSnapshot {
  ready: boolean;
  canUpdate: boolean;
  wifiOnly: boolean;
  autoNext: boolean;
  embeddedCount: number;
  embeddedBytes: number;
  cachedCount: number;
  cachedBytes: number;
  cacheRevision: number;
  task: PersonalMediaTask;
}

interface PersonalMediaPreferences { wifiOnly: boolean; autoNext: boolean; lastAutomaticAt: number }
interface PersonalMediaDependencies {
  storage: PersonalMediaStorage;
  fetchMedia: PersonalMediaFetch;
  isWifi: () => Promise<boolean>;
  readSettings: () => Promise<string | null>;
  writeSettings: (raw: string) => Promise<void>;
  now?: () => number;
  requestIntervalMs?: number;
}

const DEFAULT_SETTINGS = { wifiOnly: true, autoNext: true, lastAutomaticAt: 0 };
const IDLE: PersonalMediaTask = {
  status: 'idle', resourceCount: 0, completedCount: 0, updatedCount: 0, unchangedCount: 0, failedCount: 0, downloadedBytes: 0,
};
const AUTO_INTERVAL_MS = 24 * 60 * 60 * 1000;
const CONCURRENCY = 3;
const MAX_CONSECUTIVE_FAILURES = 6;

class PersonalMediaTaskError extends Error {}

function readSettings(raw: string | null): PersonalMediaPreferences {
  if (!raw) return DEFAULT_SETTINGS;
  try {
    const value = JSON.parse(raw) as Partial<PersonalMediaPreferences> | null;
    return {
      wifiOnly: value?.wifiOnly !== false,
      autoNext: value?.autoNext !== false,
      lastAutomaticAt: typeof value?.lastAutomaticAt === 'number' && Number.isSafeInteger(value.lastAutomaticAt) ? value.lastAutomaticAt : 0,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function requestPause(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish, { once: true });
  });
}

export function createPersonalMediaService(catalog: PersonalMediaCatalog | null, dependencies?: PersonalMediaDependencies) {
  const listeners = new Set<() => void>();
  const settingsQueue = serializeMediaCache();
  const now = dependencies?.now ?? Date.now;
  let settings = DEFAULT_SETTINGS;
  let index: PersonalMediaIndex = new Map();
  let snapshot: PersonalMediaSnapshot = {
    ready: !dependencies, canUpdate: !!dependencies, wifiOnly: true, autoNext: catalog !== null,
    embeddedCount: catalog?.resources.size ?? 0, embeddedBytes: 0, cachedCount: 0, cachedBytes: 0, cacheRevision: 0, task: IDLE,
  };
  if (catalog) for (const resource of catalog.resources.values()) snapshot.embeddedBytes += resource.bytes;
  let initialization: Promise<void> | undefined;
  let active: { controller: AbortController; done: Promise<boolean>; automatic: boolean } | undefined;
  let last: { selection: PersonalMediaSelection; kinds: readonly MediaCacheKind[] } | undefined;
  let clearing = false;

  const publish = (patch: Partial<PersonalMediaSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) listener();
  };

  const task = (patch: Partial<PersonalMediaTask>) => publish({ task: { ...snapshot.task, ...patch } });
  const readIndex = async () => {
    if (!dependencies) return;
    const next = await dependencies.storage.list();
    if (next === index) return;
    index = next;
    publish({ cachedCount: index.size, cachedBytes: personalMediaIndexBytes(index), cacheRevision: snapshot.cacheRevision + 1 });
  };

  const refresh = () => {
    if (!dependencies || snapshot.ready && snapshot.canUpdate) return Promise.resolve();
    initialization ??= (async () => {
      try {
        settings = readSettings(await dependencies.readSettings());
        await readIndex();
        publish({ ready: true, canUpdate: true, wifiOnly: settings.wifiOnly, autoNext: settings.autoNext });
      } catch {
        publish({ ready: true, canUpdate: false });
      }
    })().finally(() => { initialization = undefined; });
    return initialization;
  };

  const saveSettings = async (patch: Partial<PersonalMediaPreferences>) => {
    if (!dependencies) return false;
    await refresh();
    return settingsQueue(async () => {
      try {
        const next = { ...settings, ...patch };
        await dependencies.writeSettings(JSON.stringify(next));
        settings = next;
        if (snapshot.wifiOnly !== next.wifiOnly || snapshot.autoNext !== next.autoNext) publish({ wifiOnly: next.wifiOnly, autoNext: next.autoNext });
        return true;
      } catch {
        return false;
      }
    });
  };

  async function check(
    resources: ReturnType<typeof selectPersonalMedia>, controller: AbortController, automatic: boolean,
  ): Promise<boolean> {
    if (!dependencies) return false;
    const { signal } = controller;
    const { isWifi, fetchMedia, storage, requestIntervalMs = 125 } = dependencies;
    let wifiLost = false;
    let wifiCheck: Promise<boolean> | undefined;
    let onlineTimer: ReturnType<typeof setInterval> | undefined;
    const canUseNetwork = async () => {
      if (signal.aborted) return false;
      if (!settings.wifiOnly) return true;
      wifiCheck ??= Promise.resolve().then(isWifi).catch(() => false).finally(() => { wifiCheck = undefined; });
      if (await wifiCheck || !settings.wifiOnly) return !signal.aborted;
      wifiLost = true;
      controller.abort();
      return false;
    };

    try {
      await refresh();
      if (!snapshot.canUpdate) throw new PersonalMediaTaskError('当前设备暂时无法使用增量媒体存储。');
      if (!resources.length) throw new PersonalMediaTaskError('当前选择没有可检查的内置媒体。');
      if (await canUseNetwork()) {
        if (automatic && !await saveSettings({ lastAutomaticAt: now() })) throw new PersonalMediaTaskError('无法保存自动检查状态。');
        let next = 0;
        let consecutiveFailures = 0;
        let quotaReached = false;
        let nextRequestAt = Date.now();
        const waitForRequest = async () => {
          const requestAt = Math.max(Date.now(), nextRequestAt);
          nextRequestAt = requestAt + requestIntervalMs;
          await requestPause(requestAt - Date.now(), signal);
          return !quotaReached && consecutiveFailures < MAX_CONSECUTIVE_FAILURES && await canUseNetwork();
        };
        const worker = async () => {
          while (!signal.aborted && !quotaReached && consecutiveFailures < MAX_CONSECUTIVE_FAILURES) {
            const resource = resources[next++];
            if (!resource) return;
            if (!await waitForRequest()) return;
            let downloadedBytes = 0;
            try {
              const previous = index.get(resource.path);
              let download = await downloadPersonalMedia(fetchMedia, resource, (previous ?? resource).md5, signal);
              if (!download && previous && !signal.aborted) {
                const overlay = await storage.open(resource);
                if (!overlay?.valid) {
                  if (overlay && await storage.discard(resource, overlay.uri)) await readIndex();
                  // 云端的 304 只代表版本一致。失效的增量用内置版本标记重新请求。
                  if (!await waitForRequest()) return;
                  download = await downloadPersonalMedia(fetchMedia, resource, resource.md5, signal);
                }
              }
              if (signal.aborted) return;
              downloadedBytes = download?.bytes.length ?? 0;
              const updated = download ? await storage.save(resource, download, signal) : false;
              if (updated) await readIndex();
              consecutiveFailures = 0;
              task({
                completedCount: snapshot.task.completedCount + 1, updatedCount: snapshot.task.updatedCount + Number(updated),
                unchangedCount: snapshot.task.unchangedCount + Number(!updated), downloadedBytes: snapshot.task.downloadedBytes + downloadedBytes,
              });
            } catch (error) {
              if (signal.aborted) return;
              quotaReached ||= error instanceof PersonalMediaQuotaError;
              consecutiveFailures += 1;
              task({ completedCount: snapshot.task.completedCount + 1, failedCount: snapshot.task.failedCount + 1,
                downloadedBytes: snapshot.task.downloadedBytes + downloadedBytes });
            }
          }
        };
        onlineTimer = setInterval(() => { void canUseNetwork(); }, 2000);
        await Promise.all(Array.from({ length: Math.min(resources.length, CONCURRENCY) }, worker));
        if (!signal.aborted && snapshot.task.failedCount > 0) {
          task({ status: 'failed', message: quotaReached ? '增量媒体存储空间不足，可清理已更新文件后重试。' : '部分媒体无法安全更新，仍可使用现有媒体。' });
          return false;
        }
      }
      if (signal.aborted) {
        task(wifiLost ? { status: 'failed', message: '连接未计费的 Wi-Fi 后可继续检查媒体。' }
          : { status: 'canceled', message: '已停止检查，已保存的媒体仍可使用。' });
        return false;
      }
      task({ status: 'completed' });
      return true;
    } catch (error) {
      task({ status: 'failed', message: error instanceof PersonalMediaTaskError ? error.message : '无法检查媒体更新。' });
      return false;
    } finally {
      if (onlineTimer !== undefined) clearInterval(onlineTimer);
    }
  }

  const startTask = (selection: PersonalMediaSelection, kinds: readonly MediaCacheKind[], automatic = false) => {
    if (!dependencies || active || clearing) return Promise.resolve(false);
    const requestedIds = selection === 'all' ? 'all' : [...new Set(selection)];
    const resources = selectPersonalMedia(catalog, requestedIds, kinds);
    last = { selection: requestedIds, kinds: [...kinds] };
    const controller = new AbortController();
    const done = Promise.resolve().then(() => check(resources, controller, automatic)).finally(() => { active = undefined; });
    active = { controller, done, automatic };
    publish({ task: { ...IDLE, requestedIds, status: 'running', resourceCount: resources.length } });
    return done;
  };

  const choice = (id: string, kind: MediaCacheKind) => catalog?.choices.get(mediaResourceChoiceKey(id, kind));
  const discard = async (id: string, kind: MediaCacheKind, uri: string) => {
    const resource = choice(id, kind);
    if (!dependencies || !resource || clearing) return false;
    try {
      if (!await dependencies.storage.discard(resource, uri)) return false;
      await readIndex();
      return true;
    } catch {
      return false;
    }
  };

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    refresh,
    bundledUri: (id: string, kind: MediaCacheKind) => choice(id, kind)?.bundledUri ?? null,
    getAssetRevision: (id: string, kind: MediaCacheKind) => {
      const resource = choice(id, kind);
      return resource ? index.get(resource.path)?.sha256 ?? null : null;
    },
    start: (selection: PersonalMediaSelection, kinds: readonly MediaCacheKind[] = PERSONAL_MEDIA_KINDS) => startTask(selection, kinds),
    cancel: () => active?.controller.abort(),
    retry: () => last ? startTask(last.selection, last.kinds) : Promise.resolve(false),
    setWifiOnly: (wifiOnly: boolean) => saveSettings({ wifiOnly }),
    setAutoNext: async (autoNext: boolean) => {
      const saved = await saveSettings({ autoNext });
      if (saved && !autoNext && active?.automatic) active.controller.abort();
      return saved;
    },
    checkNextAutomatically: async (ids: readonly string[]) => {
      if (!dependencies || !ids.length || active || clearing) return false;
      await refresh();
      const eligible = () => {
        const time = now();
        return settings.autoNext && snapshot.canUpdate && (!settings.lastAutomaticAt || settings.lastAutomaticAt > time
          || time - settings.lastAutomaticAt >= AUTO_INTERVAL_MS);
      };
      if (!eligible()) return false;
      if (settings.wifiOnly && !await Promise.resolve().then(dependencies.isWifi).catch(() => false)) return false;
      if (!eligible()) return false;
      return startTask(ids, PERSONAL_MEDIA_KINDS, true);
    },
    estimate: (selection: PersonalMediaSelection, kinds: readonly MediaCacheKind[] = PERSONAL_MEDIA_KINDS) => {
      const resources = selectPersonalMedia(catalog, selection, kinds);
      let cachedCount = 0;
      let cachedBytes = 0;
      for (const resource of resources) {
        const entry = index.get(resource.path);
        if (entry) { cachedCount += 1; cachedBytes += entry.bytes; }
      }
      return { resourceCount: resources.length, cachedCount, cachedBytes };
    },
    open: async (id: string, kind: MediaCacheKind): Promise<MediaCacheUri | null> => {
      const resource = choice(id, kind);
      if (!dependencies || !resource || clearing) return null;
      await refresh();
      if (clearing || !index.has(resource.path)) return null;
      try {
        const result = await dependencies.storage.open(resource);
        if (!result || clearing) return null;
        if (result.valid) return { uri: result.uri };
        await discard(id, kind, result.uri);
      } catch {
        return null;
      }
      return null;
    },
    discard,
    clear: async () => {
      if (!dependencies || clearing) return false;
      clearing = true;
      try {
        active?.controller.abort();
        await active?.done;
        await dependencies.storage.clear();
        last = undefined;
        publish({ task: IDLE });
        return true;
      } catch {
        return false;
      } finally {
        await readIndex().catch(() => undefined);
        clearing = false;
      }
    },
  };
}
