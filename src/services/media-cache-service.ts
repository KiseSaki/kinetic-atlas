import { mediaResourceChoiceKey, type AuthorizedMediaCatalog } from './asset-url';
import type { AuthorizedMediaResource, MediaCacheEntry, MediaCacheKind, MediaCacheStorage } from './media-cache-types';

type MediaFetchResponse = Pick<Response, 'ok' | 'url' | 'redirected' | 'headers' | 'body' | 'arrayBuffer'>;
export type MediaCacheFetch = (url: string, init: RequestInit) => Promise<MediaFetchResponse>;

export interface MediaCacheTask {
  status: 'idle' | 'running' | 'completed' | 'canceled' | 'failed';
  resourceCount: number;
  completedCount: number;
  totalBytes: number;
  downloadedBytes: number;
  message?: string;
}

interface MediaCacheSnapshot {
  supported: boolean | null;
  entries: readonly MediaCacheEntry[];
  task: MediaCacheTask;
}

interface MediaSelection {
  exerciseIds: readonly string[];
  kinds: readonly MediaCacheKind[];
}

const emptyTask = { resourceCount: 0, completedCount: 0, totalBytes: 0, downloadedBytes: 0 };
const MAX_BATCH_BYTES = 96 * 1024 * 1024;
const PROGRESS_STEP = 64 * 1024;

function selectResources(catalog: AuthorizedMediaCatalog, { exerciseIds, kinds }: MediaSelection) {
  const resources: AuthorizedMediaResource[] = [];
  let unavailableCount = 0;
  for (const id of new Set(exerciseIds)) {
    for (const kind of new Set(kinds)) {
      const resource = catalog.get(mediaResourceChoiceKey(id, kind));
      if (resource) resources.push(resource);
      else unavailableCount += 1;
    }
  }
  return { resources, unavailableCount };
}

function totalBytes(resources: readonly AuthorizedMediaResource[]): number {
  return resources.reduce((sum, { bytes }) => sum + bytes, 0);
}

function checkSignal(signal: AbortSignal) {
  if (signal.aborted) throw new Error('已取消下载。');
}

async function download(
  mediaFetch: MediaCacheFetch, resource: AuthorizedMediaResource, signal: AbortSignal, progress: (received: number) => void,
): Promise<Uint8Array> {
  checkSignal(signal);
  let response: MediaFetchResponse;
  try {
    response = await mediaFetch(resource.remoteUrl, {
      signal, redirect: 'error', credentials: 'omit', cache: 'no-store',
      headers: { Accept: resource.mimeType },
    });
  } catch {
    throw new Error('无法连接授权媒体来源，请稍后重试。');
  }
  checkSignal(signal);
  const rejectResponse = async (message: string): Promise<never> => {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(message);
  };
  if (!response.ok || response.redirected || (response.url && response.url !== resource.remoteUrl)) {
    return rejectResponse('授权媒体地址不可用或发生变更。');
  }
  if (response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== resource.mimeType) {
    return rejectResponse('下载内容与授权的教学媒体类型不符。');
  }
  const lengthHeader = response.headers.get('content-length');
  const encoding = response.headers.get('content-encoding');
  const directLength = lengthHeader !== null && (!encoding || encoding.toLowerCase() === 'identity');
  if (directLength && (!/^\d+$/u.test(lengthHeader) || Number(lengthHeader) !== resource.bytes)) {
    return rejectResponse('下载内容与授权的文件大小不符。');
  }
  if (!response.body) {
    if (!directLength) throw new Error('此设备无法安全读取未知下载长度的媒体。');
    const bytes = new Uint8Array(await response.arrayBuffer());
    checkSignal(signal);
    if (bytes.length !== resource.bytes) throw new Error('下载内容与授权的文件大小不符。');
    progress(bytes.length);
    return bytes;
  }
  const reader = response.body.getReader();
  const bytes = new Uint8Array(resource.bytes);
  let received = 0;
  let noted = 0;
  let complete = false;
  try {
    for (;;) {
      const chunk = await reader.read();
      checkSignal(signal);
      if (chunk.done) { complete = true; break; }
      if (received + chunk.value.length > bytes.length) throw new Error('下载内容超过授权的文件大小。');
      bytes.set(chunk.value, received);
      received += chunk.value.length;
      if (received - noted >= PROGRESS_STEP) {
        progress(received);
        noted = received;
      }
    }
  } finally {
    if (!complete) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  if (received !== resource.bytes) throw new Error('下载内容不完整，请重试。');
  progress(received);
  return bytes;
}

export function createTeachingMediaCache(
  catalog: AuthorizedMediaCatalog, storage: MediaCacheStorage, mediaFetch: MediaCacheFetch = (url, init) => fetch(url, init),
) {
  let snapshot: MediaCacheSnapshot = { supported: null, entries: [], task: { ...emptyTask, status: 'idle' } };
  const listeners = new Set<() => void>();
  let active: { controller: AbortController; done: Promise<boolean> } | null = null;
  let last: MediaSelection | undefined;
  let listing = 0;
  let clearing = false;
  const publish = (patch: Partial<MediaCacheSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) listener();
  };
  const updateTask = (patch: Partial<MediaCacheTask>) => publish({ task: { ...snapshot.task, ...patch } });
  const refresh = async () => {
    const request = ++listing;
    let supported = false;
    let entries: MediaCacheEntry[] = [];
    try {
      supported = await storage.availability();
      if (supported) entries = await storage.list();
    } catch {
      supported = false;
    }
    if (request !== listing) return;
    const prior = snapshot.entries;
    const stable = prior.length === entries.length && prior.every((entry, index) => entry.key === entries[index]!.key && entry.cachedAt === entries[index]!.cachedAt);
    if (snapshot.supported !== supported || !stable) publish({ supported, entries: stable ? prior : entries });
  };

  async function run(selection: MediaSelection, signal: AbortSignal): Promise<boolean> {
    const { resources } = selectResources(catalog, selection);
    try {
      if (!resources.length) throw new Error('当前选择没有可离线保存的授权教学媒体。');
      if (!(await storage.availability())) throw new Error('当前设备没有可用的持久媒体缓存。');
      const existing = new Set((await storage.list()).map(({ key }) => key));
      const pending: AuthorizedMediaResource[] = [];
      let completed = 0;
      for (const resource of resources) {
        checkSignal(signal);
        const local = existing.has(resource.key) ? await storage.open(resource).catch(() => null) : null;
        if (local) {
          local.release?.();
          completed += 1;
        } else pending.push(resource);
      }
      const bytes = totalBytes(pending);
      if (bytes > MAX_BATCH_BYTES) throw new Error('单次最多离线保存 96 MB，请减少所选动作或媒体。');
      updateTask({ completedCount: completed, totalBytes: bytes });
      let received = 0;
      for (const resource of pending) {
        const payload = await download(mediaFetch, resource, signal, (progress) => updateTask({ downloadedBytes: received + progress }));
        checkSignal(signal);
        try {
          await storage.save(resource, payload, signal);
        } catch {
          throw new Error('文件校验或保存失败，请检查可用空间后重试。');
        }
        received += payload.length;
        completed += 1;
        updateTask({ completedCount: completed, downloadedBytes: received });
      }
      checkSignal(signal);
      updateTask({ status: 'completed' });
      return true;
    } catch (error) {
      updateTask(signal.aborted ? { status: 'canceled', message: '已取消。已保存的教学媒体仍可使用。' }
        : { status: 'failed', message: error instanceof Error ? error.message : '无法离线保存教学媒体。' });
      return false;
    }
  }

  const start = (exerciseIds: readonly string[], kinds: readonly MediaCacheKind[]): Promise<boolean> => {
    if (active || clearing) return Promise.resolve(false);
    const selection = { exerciseIds: [...exerciseIds], kinds: [...kinds] };
    last = selection;
    const controller = new AbortController();
    const done = Promise.resolve().then(() => run(selection, controller.signal)).finally(async () => {
      if (active?.controller === controller) active = null;
      if (!clearing) await refresh();
    });
    active = { controller, done };
    publish({ task: { ...emptyTask, status: 'running', resourceCount: selectResources(catalog, selection).resources.length } });
    return done;
  };

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    refresh,
    estimate: (exerciseIds: readonly string[], kinds: readonly MediaCacheKind[]) => {
      const { resources, unavailableCount } = selectResources(catalog, { exerciseIds, kinds });
      const keys = new Set(snapshot.entries.map(({ key }) => key));
      const cached = resources.filter(({ key }) => keys.has(key));
      return { resourceCount: resources.length, bytes: totalBytes(resources), cachedCount: cached.length, cachedBytes: totalBytes(cached), unavailableCount };
    },
    start,
    cancel: () => active?.controller.abort(),
    retry: () => last ? start(last.exerciseIds, last.kinds) : Promise.resolve(false),
    open: async (exerciseId: string, kind: MediaCacheKind) => {
      const resource = catalog.get(mediaResourceChoiceKey(exerciseId, kind));
      if (!resource || clearing) return null;
      try {
        const result = await storage.open(resource);
        if (!result && snapshot.entries.some(({ key }) => key === resource.key)) await refresh();
        return result;
      } catch {
        return null;
      }
    },
    clear: async () => {
      if (clearing) return false;
      clearing = true;
      listing += 1;
      try {
        const job = active;
        job?.controller.abort();
        await job?.done;
        await storage.clear();
        publish({ entries: [], task: { ...emptyTask, status: 'idle' } });
        last = undefined;
        return true;
      } catch {
        return false;
      } finally {
        clearing = false;
        await refresh();
      }
    },
  };
}
