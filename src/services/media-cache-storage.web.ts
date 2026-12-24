import { validateMediaCacheBytes } from './media-cache-integrity';
import {
  cacheStorageKey, ensureMediaCacheWrite, MEDIA_CACHE_NAMESPACE, readMediaCacheEntry, sameMediaResource, serializeMediaCache,
} from './media-cache-storage-shared';
import type { AuthorizedMediaResource, MediaCacheEntry, MediaCacheStorage } from './media-cache-types';

type MediaWebCache = Pick<Cache, 'match' | 'put' | 'keys' | 'delete'>;
export interface WebMediaCacheEnvironment {
  caches: { open: (name: string) => Promise<MediaWebCache>; delete: (name: string) => Promise<boolean> };
  createObjectURL: (blob: Blob) => string;
  revokeObjectURL: (url: string) => void;
}

const cacheOrigin = 'https://kinetic-atlas-media.invalid';
const entryHeader = 'x-kinetic-atlas-media-entry';
const staleTemporaryAfterMs = 24 * 60 * 60 * 1000;

function finalUrl(key: string) {
  return `${cacheOrigin}/media-${cacheStorageKey(key)}`;
}

function isStaleTemporary(url: string, now: number) {
  if (!url.startsWith(`${cacheOrigin}/`)) return false;
  const stamp = /^pending-(\d+)-[a-z0-9]+-[a-f0-9]{64}$/u.exec(url.slice(cacheOrigin.length + 1))?.[1];
  return stamp !== undefined && Number.isSafeInteger(Number(stamp)) && now - Number(stamp) >= staleTemporaryAfterMs;
}

function responseEntry(response: Response, url: string): MediaCacheEntry | null {
  try {
    const encoded = response.headers.get(entryHeader);
    if (!encoded) return null;
    const entry = readMediaCacheEntry(decodeURIComponent(encoded));
    return entry && finalUrl(entry.key) === url && response.body && response.headers.get('content-length') === String(entry.bytes)
      && response.headers.get('content-type') === entry.mimeType ? entry : null;
  } catch {
    return null;
  }
}

function storedResponse(body: ArrayBuffer, resource: AuthorizedMediaResource) {
  const entry: MediaCacheEntry = { ...resource, cachedAt: new Date().toISOString() };
  return new Response(body, { headers: {
    'content-type': resource.mimeType,
    'content-length': String(resource.bytes),
    [entryHeader]: encodeURIComponent(JSON.stringify(entry)),
  } });
}

function browserEnvironment(): WebMediaCacheEnvironment | undefined {
  try {
    const browserCaches = globalThis.caches;
    if (!browserCaches || typeof globalThis.URL?.createObjectURL !== 'function' || typeof globalThis.URL.revokeObjectURL !== 'function') return undefined;
    return {
      caches: browserCaches,
      createObjectURL: (blob) => URL.createObjectURL(blob),
      revokeObjectURL: (url) => URL.revokeObjectURL(url),
    };
  } catch {
    return undefined;
  }
}

export function createWebMediaCacheStorage(getEnvironment: () => WebMediaCacheEnvironment | undefined = browserEnvironment): MediaCacheStorage {
  const run = serializeMediaCache();
  const leases = new Map<string, (url: string) => void>();
  let generation = 0;

  function release(url: string) {
    const revoke = leases.get(url);
    leases.delete(url);
    revoke?.(url);
  }

  return {
    availability: () => run(async () => {
      const environment = getEnvironment();
      if (!environment) return false;
      try {
        await environment.caches.open(MEDIA_CACHE_NAMESPACE);
        return true;
      } catch {
        return false;
      }
    }),
    list: () => run(async () => {
      const environment = getEnvironment();
      if (!environment) return [];
      const cache = await environment.caches.open(MEDIA_CACHE_NAMESPACE);
      const entries: MediaCacheEntry[] = [];
      const now = Date.now();
      for (const request of await cache.keys()) {
        // 浏览器标签页共用缓存，近期的暂存仍可能由另一标签页写入。
        if (isStaleTemporary(request.url, now)) {
          await cache.delete(request);
          continue;
        }
        if (!request.url.startsWith(`${cacheOrigin}/media-`)) continue;
        const response = await cache.match(request);
        if (!response) continue;
        const entry = responseEntry(response, request.url);
        if (entry) entries.push(entry);
        else await cache.delete(request);
      }
      return entries;
    }),
    open(resource) {
      const start = generation;
      return run(async () => {
        const environment = getEnvironment();
        if (!environment) return null;
        const cache = await environment.caches.open(MEDIA_CACHE_NAMESPACE);
        const url = finalUrl(resource.key);
        const response = await cache.match(url);
        if (!response) return null;
        const entry = responseEntry(response, url);
        const bytes = entry && sameMediaResource(entry, resource) ? await response.arrayBuffer().catch(() => null) : null;
        if (!bytes || !validateMediaCacheBytes(resource, new Uint8Array(bytes))) {
          await cache.delete(url);
          return null;
        }
        if (start !== generation) return null;
        const uri = environment.createObjectURL(new Blob([bytes], { type: resource.mimeType }));
        leases.set(uri, environment.revokeObjectURL);
        return { uri, release: () => release(uri) };
      });
    },
    save(resource, bytes, signal) {
      const start = generation;
      return run(async () => {
        ensureMediaCacheWrite(signal, start, generation);
        const environment = getEnvironment();
        if (!environment) throw new Error('当前浏览器没有可用的离线媒体存储。');
        if (!validateMediaCacheBytes(resource, bytes)) throw new Error('媒体完整性校验失败。');
        const cache = await environment.caches.open(MEDIA_CACHE_NAMESPACE);
        const destination = finalUrl(resource.key);
        const temporary = `${cacheOrigin}/pending-${Date.now()}-${Math.random().toString(36).slice(2) || '0'}-${cacheStorageKey(resource.key)}`;
        const cached = await cache.match(destination);
        const entry = cached && responseEntry(cached, destination);
        if (cached && entry && sameMediaResource(entry, resource)) {
          const previous = await cached.arrayBuffer().catch(() => null);
          if (previous && validateMediaCacheBytes(resource, new Uint8Array(previous))) {
            ensureMediaCacheWrite(signal, start, generation);
            return;
          }
        }

        let published = false;
        let pendingCleanup = true;
        try {
          ensureMediaCacheWrite(signal, start, generation);
          await cache.put(temporary, new Response(bytes.slice().buffer));
          const staged = await cache.match(temporary);
          const checkedBytes = await staged?.arrayBuffer();
          if (!checkedBytes || !validateMediaCacheBytes(resource, new Uint8Array(checkedBytes))) throw new Error('临时媒体完整性校验失败。');
          // 正式条目用单个 Response 存储登记与实体，中间状态只保留在临时键。
          await cache.delete(temporary);
          pendingCleanup = false;
          ensureMediaCacheWrite(signal, start, generation);
          await cache.put(destination, storedResponse(checkedBytes, resource));
          published = true;
          ensureMediaCacheWrite(signal, start, generation);
        } catch (error) {
          if (published) await cache.delete(destination).catch(() => undefined);
          throw error;
        } finally {
          if (pendingCleanup) await cache.delete(temporary).catch(() => undefined);
        }
      });
    },
    clear() {
      generation += 1;
      return run(async () => {
        for (const url of leases.keys()) release(url);
        const environment = getEnvironment();
        if (environment) await environment.caches.delete(MEDIA_CACHE_NAMESPACE);
      });
    },
  };
}

export const mediaCacheStorage = createWebMediaCacheStorage();
