import { File } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import { validateMediaCacheBytes } from './media-cache-integrity';
import {
  cacheStorageKey, ensureMediaCacheWrite, MEDIA_CACHE_NAMESPACE, readMediaCacheEntry, sameMediaResource, serializeMediaCache,
} from './media-cache-storage-shared';
import type { AuthorizedMediaResource, MediaCacheEntry, MediaCacheStorage, TeachingMediaMime } from './media-cache-types';

type MediaFileInfo = { exists: false } | { exists: true; isDirectory: boolean; size?: number };

export interface NativeMediaCacheFiles {
  info: (uri: string) => Promise<MediaFileInfo>;
  makeDirectory: (uri: string) => Promise<void>;
  readDirectory: (uri: string) => Promise<string[]>;
  readText: (uri: string) => Promise<string>;
  writeText: (uri: string, text: string) => Promise<void>;
  readBytes: (uri: string) => Promise<Uint8Array>;
  writeBytes: (uri: string, bytes: Uint8Array) => Promise<void>;
  move: (from: string, to: string) => Promise<void>;
  remove: (uri: string) => Promise<void>;
}

const entityName = /^media-[a-f0-9]{64}$/u;
const temporaryName = /^pending-[a-f0-9]{64}$/u;
const extensions: Record<TeachingMediaMime, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
};

function entityUri(directory: string, entry: AuthorizedMediaResource) {
  return `${directory}/asset.${extensions[entry.mimeType]}`;
}

export function createNativeMediaCacheStorage(cacheDirectory: string | null, files: NativeMediaCacheFiles): MediaCacheStorage {
  const base = cacheDirectory?.replace(/\/+$/u, '');
  const root = base?.startsWith('file:///') ? `${base}/${MEDIA_CACHE_NAMESPACE}` : null;
  const run = serializeMediaCache();
  let generation = 0;

  const removeQuietly = async (uri: string) => { await files.remove(uri).catch(() => undefined); };

  const readEntry = async (directory: string, name: string) => {
    try {
      const entry = readMediaCacheEntry(await files.readText(`${directory}/entry.json`));
      if (!entry || name !== `media-${cacheStorageKey(entry.key)}`) return null;
      const entity = await files.info(entityUri(directory, entry));
      return entity.exists && !entity.isDirectory && entity.size === entry.bytes ? entry : null;
    } catch {
      return null;
    }
  };

  const validateEntity = async (directory: string, resource: AuthorizedMediaResource) => {
    try {
      const uri = entityUri(directory, resource);
      const info = await files.info(uri);
      return info.exists && !info.isDirectory && info.size === resource.bytes
        && validateMediaCacheBytes(resource, await files.readBytes(uri));
    } catch {
      return false;
    }
  };

  return {
    availability: () => run(async () => {
      if (!root) return false;
      try {
        await files.makeDirectory(root);
        await files.readDirectory(root);
        return true;
      } catch {
        return false;
      }
    }),
    list: () => run(async () => {
      if (!root || !(await files.info(root)).exists) return [];
      const entries: MediaCacheEntry[] = [];
      for (const name of await files.readDirectory(root)) {
        if (temporaryName.test(name)) {
          await removeQuietly(`${root}/${name}`);
          continue;
        }
        if (!entityName.test(name)) continue;
        const directory = `${root}/${name}`;
        const entry = await readEntry(directory, name);
        if (entry) entries.push(entry);
        else await removeQuietly(directory);
      }
      return entries;
    }),
    open(resource) {
      const start = generation;
      return run(async () => {
        if (!root) return null;
        const name = `media-${cacheStorageKey(resource.key)}`;
        const directory = `${root}/${name}`;
        const entry = await readEntry(directory, name);
        if (!entry || !sameMediaResource(entry, resource) || !await validateEntity(directory, resource)) {
          await removeQuietly(directory);
          return null;
        }
        return start === generation ? { uri: entityUri(directory, resource) } : null;
      });
    },
    save(resource, bytes, signal) {
      const start = generation;
      return run(async () => {
        ensureMediaCacheWrite(signal, start, generation);
        if (!root) throw new Error('当前设备没有可用的离线媒体存储。');
        if (!validateMediaCacheBytes(resource, bytes)) throw new Error('媒体完整性校验失败。');
        const key = cacheStorageKey(resource.key);
        const name = `media-${key}`;
        const destination = `${root}/${name}`;
        const temporary = `${root}/pending-${key}`;
        const existing = await readEntry(destination, name);
        if (existing && sameMediaResource(existing, resource) && await validateEntity(destination, resource)) {
          ensureMediaCacheWrite(signal, start, generation);
          return;
        }
        let committing = false;
        let moved = false;
        try {
          await files.makeDirectory(root);
          await files.remove(temporary);
          await files.makeDirectory(temporary);
          ensureMediaCacheWrite(signal, start, generation);
          await files.writeBytes(entityUri(temporary, resource), bytes);
          if (!await validateEntity(temporary, resource)) throw new Error('临时媒体完整性校验失败。');
          const entry: MediaCacheEntry = { ...resource, cachedAt: new Date().toISOString() };
          await files.writeText(`${temporary}/entry.json`, JSON.stringify(entry));
          ensureMediaCacheWrite(signal, start, generation);
          await files.remove(destination);
          ensureMediaCacheWrite(signal, start, generation);
          // 同一目录内移动整个临时包，实体与登记一起可见。
          committing = true;
          await files.move(temporary, destination);
          moved = true;
          ensureMediaCacheWrite(signal, start, generation);
        } catch (error) {
          if (committing) await removeQuietly(destination);
          throw error;
        } finally {
          if (!moved) await removeQuietly(temporary);
        }
      });
    },
    clear() {
      generation += 1;
      return run(async () => { if (root) await files.remove(root); });
    },
  };
}

export const mediaCacheStorage = createNativeMediaCacheStorage(FileSystem.cacheDirectory, {
  info: (uri) => FileSystem.getInfoAsync(uri),
  makeDirectory: (uri) => FileSystem.makeDirectoryAsync(uri, { intermediates: true }),
  readDirectory: (uri) => FileSystem.readDirectoryAsync(uri),
  readText: (uri) => FileSystem.readAsStringAsync(uri),
  writeText: (uri, text) => FileSystem.writeAsStringAsync(uri, text),
  readBytes: (uri) => new File(uri).bytes(),
  writeBytes: async (uri, bytes) => {
    const file = new File(uri);
    file.create();
    file.write(bytes);
  },
  move: (from, to) => FileSystem.moveAsync({ from, to }),
  remove: (uri) => FileSystem.deleteAsync(uri, { idempotent: true }),
});
