import { sha256Hex } from './media-cache-integrity';
import type { AuthorizedMediaResource, MediaCacheEntry, TeachingMediaMime } from './media-cache-types';

export const MEDIA_CACHE_NAMESPACE = 'kinetic-atlas-teaching-media-v1';

const mimeTypes: readonly TeachingMediaMime[] = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

export function cacheStorageKey(key: string): string {
  return sha256Hex(new TextEncoder().encode(key));
}

export function readMediaCacheEntry(encoded: string): MediaCacheEntry | null {
  try {
    const entry = JSON.parse(encoded) as Partial<MediaCacheEntry> | null;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || Object.keys(entry).length !== 10) return null;
    const { key, exerciseId, kind, sourceId, sourceVersion, remoteUrl, bytes, sha256, mimeType, cachedAt } = entry;
    if (typeof key !== 'string' || !key || typeof exerciseId !== 'string' || !exerciseId
      || (kind !== 'image' && kind !== 'gif') || typeof sourceId !== 'string' || !sourceId
      || typeof sourceVersion !== 'string' || !sourceVersion || typeof remoteUrl !== 'string' || !remoteUrl
      || typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes <= 0
      || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/iu.test(sha256)
      || !mimeType || !mimeTypes.includes(mimeType) || (kind === 'gif') !== (mimeType === 'image/gif')
      || typeof cachedAt !== 'string' || !Number.isFinite(Date.parse(cachedAt))) return null;
    return { key, exerciseId, kind, sourceId, sourceVersion, remoteUrl, bytes, sha256, mimeType, cachedAt };
  } catch {
    return null;
  }
}

export function sameMediaResource(entry: MediaCacheEntry, resource: AuthorizedMediaResource): boolean {
  return entry.key === resource.key && entry.exerciseId === resource.exerciseId && entry.kind === resource.kind
    && entry.sourceId === resource.sourceId && entry.sourceVersion === resource.sourceVersion && entry.remoteUrl === resource.remoteUrl
    && entry.bytes === resource.bytes && entry.sha256 === resource.sha256 && entry.mimeType === resource.mimeType;
}

/** 清理与登记在同一适配器内串行执行，任务失败不堵塞之后的重试。 */
export function serializeMediaCache() {
  let tail = Promise.resolve();
  return <T>(operation: () => Promise<T>): Promise<T> => {
    const result = tail.then(operation);
    tail = result.then(() => undefined, () => undefined);
    return result;
  };
}

export function ensureMediaCacheWrite(signal: AbortSignal, generation: number, current: number) {
  if (signal.aborted || generation !== current) {
    const error = new Error('离线媒体保存已取消。');
    error.name = 'AbortError';
    throw error;
  }
}
