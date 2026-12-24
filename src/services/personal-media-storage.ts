import { ensureMediaCacheWrite, serializeMediaCache } from './media-cache-storage-shared';
import {
  PERSONAL_MEDIA_MAX_FILE_BYTES, PERSONAL_MEDIA_MD5, PERSONAL_MEDIA_SHA256,
  type PersonalMediaCatalog, type PersonalMediaDigest, type PersonalMediaResource,
} from './personal-media-catalog';
import type { PersonalMediaDownload } from './personal-media-download';
import type { NativeMediaCacheFiles } from './media-cache-storage';

export const PERSONAL_MEDIA_DIRECTORY = 'liji-personal-media-v1';
export const PERSONAL_MEDIA_QUOTA = 512 * 1024 * 1024;
const MAX_INDEX_BYTES = 2 * 1024 * 1024;
const BLOB_NAME = /^blob-[a-f0-9]{64}-[a-f0-9]{64}\.(?:jpg|gif)$/u;

interface PersonalMediaEntry extends PersonalMediaDigest {
  bytes: number;
  baselineSha256: string;
}

export type PersonalMediaIndex = ReadonlyMap<string, PersonalMediaEntry>;
type MediaFiles = Omit<NativeMediaCacheFiles, 'readBytes'>;
export type VerifyPersonalImage = (uri: string, mime: PersonalMediaResource['mime'], bytes: number) => Promise<PersonalMediaDigest | null>;

export class PersonalMediaQuotaError extends Error {}

function readIndex(raw: string, catalog: PersonalMediaCatalog): PersonalMediaIndex {
  let index: unknown;
  try {
    index = JSON.parse(raw) as unknown;
  } catch {
    return new Map();
  }
  const entries = new Map<string, PersonalMediaEntry>();
  if (!index || typeof index !== 'object' || !('version' in index) || index.version !== 1 || !('source' in index) || index.source !== catalog.baseUrl
    || !('entries' in index) || !index.entries || typeof index.entries !== 'object' || Array.isArray(index.entries)) return entries;
  let total = 0;
  for (const [path, entry] of Object.entries(index.entries) as [string, unknown][]) {
    const resource = catalog.resources.get(path);
    if (!resource || !entry || typeof entry !== 'object' || !('baselineSha256' in entry) || entry.baselineSha256 !== resource.sha256
      || !('md5' in entry) || typeof entry.md5 !== 'string' || !PERSONAL_MEDIA_MD5.test(entry.md5)
      || !('sha256' in entry) || typeof entry.sha256 !== 'string' || !PERSONAL_MEDIA_SHA256.test(entry.sha256) || entry.sha256 === resource.sha256
      || !('bytes' in entry) || typeof entry.bytes !== 'number' || !Number.isSafeInteger(entry.bytes) || entry.bytes <= 0
      || entry.bytes > PERSONAL_MEDIA_MAX_FILE_BYTES || total + entry.bytes > PERSONAL_MEDIA_QUOTA) continue;
    total += entry.bytes;
    entries.set(path, { baselineSha256: resource.sha256, md5: entry.md5, sha256: entry.sha256, bytes: entry.bytes });
  }
  return entries;
}

function blobName(resource: PersonalMediaResource, entry: PersonalMediaEntry) {
  return `blob-${resource.pathKey}-${entry.sha256}.${resource.kind === 'gif' ? 'gif' : 'jpg'}`;
}

export function personalMediaIndexBytes(entries: PersonalMediaIndex): number {
  let bytes = 0;
  for (const entry of entries.values()) bytes += entry.bytes;
  return bytes;
}

export function createPersonalMediaStorage(
  catalog: PersonalMediaCatalog, documentDirectory: string, files: MediaFiles, verifyImage: VerifyPersonalImage,
  quota = PERSONAL_MEDIA_QUOTA,
) {
  const root = `${documentDirectory.replace(/\/+$/u, '')}/${PERSONAL_MEDIA_DIRECTORY}`;
  const indexUri = `${root}/index.json`;
  const indexPending = `${root}/index.pending`;
  const pending = `${root}/pending.bin`;
  const run = serializeMediaCache();
  const garbage = new Set<string>();
  let entries: PersonalMediaIndex | undefined;
  let generation = 0;

  const removeOrDefer = async (uri: string) => {
    try {
      await files.remove(uri);
      garbage.delete(uri);
    } catch {
      garbage.add(uri);
    }
  };

  const persist = async (next: PersonalMediaIndex, signal?: AbortSignal) => {
    await files.writeText(indexPending, JSON.stringify({ version: 1, source: catalog.baseUrl, entries: Object.fromEntries(next) }));
    if (signal) ensureMediaCacheWrite(signal, generation, generation);
    // Android 的同目录 rename 一次替换索引。旧文件在新索引落盘后才删除。
    await files.move(indexPending, indexUri);
    entries = next;
  };

  const initialize = async () => {
    if (entries) return entries;
    await files.makeDirectory(root);
    const index = await files.info(indexUri);
    const restored = index.exists && !index.isDirectory && typeof index.size === 'number' && index.size <= MAX_INDEX_BYTES
      ? readIndex(await files.readText(indexUri), catalog) : new Map<string, PersonalMediaEntry>();
    const keep = new Set(Array.from(restored, ([path, entry]) => blobName(catalog.resources.get(path)!, entry)));
    // 恢复只读取索引及目录名。单个媒体等到实际需要时再校验。
    for (const name of await files.readDirectory(root)) {
      if (name === 'pending.bin' || name === 'index.pending' || (BLOB_NAME.test(name) && !keep.has(name))) {
        await removeOrDefer(`${root}/${name}`);
      }
    }
    entries = restored;
    return restored;
  };

  const updateEntry = (current: PersonalMediaIndex, resource: PersonalMediaResource, entry?: PersonalMediaEntry) => {
    const next = new Map(current);
    if (entry) next.set(resource.path, entry);
    else next.delete(resource.path);
    return next;
  };

  return {
    list: () => run(initialize),
    open: async (resource: PersonalMediaResource) => {
      const start = generation;
      const entry = (await run(initialize)).get(resource.path);
      if (!entry || start !== generation) return null;
      const uri = `${root}/${blobName(resource, entry)}`;
      const digest = await verifyImage(uri, resource.mime, entry.bytes).catch(() => null);
      if (start !== generation || entries?.get(resource.path) !== entry) return null;
      return { uri, valid: digest?.md5 === entry.md5 && digest.sha256 === entry.sha256 };
    },
    save(resource: PersonalMediaResource, download: PersonalMediaDownload, signal: AbortSignal) {
      const start = generation;
      return run(async () => {
        ensureMediaCacheWrite(signal, start, generation);
        const current = await initialize();
        // 限额也包括未提交的暂存文件和仍被索引引用的旧文件。
        for (const uri of garbage) await removeOrDefer(uri);
        if (garbage.size || personalMediaIndexBytes(current) + download.bytes.length > quota) throw new PersonalMediaQuotaError();
        const previous = current.get(resource.path);
        let candidateUri: string | undefined;
        let moved = false;
        let committed = false;
        try {
          await files.writeBytes(pending, download.bytes);
          const digest = await verifyImage(pending, resource.mime, download.bytes.length);
          ensureMediaCacheWrite(signal, start, generation);
          if (!digest || digest.md5 !== download.md5 || !PERSONAL_MEDIA_SHA256.test(digest.sha256)) throw new Error('媒体内容与校验信息不符。');
          if (digest.sha256 === (previous ?? resource).sha256) return false;
          const next = digest.sha256 === resource.sha256 ? undefined : { ...digest, bytes: download.bytes.length, baselineSha256: resource.sha256 };
          if (next) {
            candidateUri = `${root}/${blobName(resource, next)}`;
            await files.move(pending, candidateUri);
            moved = true;
          }
          ensureMediaCacheWrite(signal, start, generation);
          await persist(updateEntry(current, resource, next), signal);
          committed = true;
          if (previous) await removeOrDefer(`${root}/${blobName(resource, previous)}`);
          return true;
        } finally {
          if (!moved) await removeOrDefer(pending);
          if (moved && !committed && candidateUri) await removeOrDefer(candidateUri);
        }
      });
    },
    discard: (resource: PersonalMediaResource, uri: string) => run(async () => {
      const current = await initialize();
      const entry = current.get(resource.path);
      if (!entry || uri !== `${root}/${blobName(resource, entry)}`) return false;
      await persist(updateEntry(current, resource));
      await removeOrDefer(uri);
      return true;
    }),
    clear() {
      generation += 1;
      return run(async () => {
        const current = await initialize();
        await persist(new Map());
        for (const [path, entry] of current) await removeOrDefer(`${root}/${blobName(catalog.resources.get(path)!, entry)}`);
        await removeOrDefer(pending);
        for (const uri of garbage) await removeOrDefer(uri);
        if (garbage.size) throw new Error('部分增量文件将在存储恢复后清理。');
      });
    },
  };
}

export type PersonalMediaStorage = ReturnType<typeof createPersonalMediaStorage>;
