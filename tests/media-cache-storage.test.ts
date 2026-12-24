import { describe, expect, it, vi } from 'vitest';
import { sha256Hex } from '@/services/media-cache-integrity';
import { createNativeMediaCacheStorage, type NativeMediaCacheFiles } from '@/services/media-cache-storage';
import { MEDIA_CACHE_NAMESPACE } from '@/services/media-cache-storage-shared';
import { createWebMediaCacheStorage, type WebMediaCacheEnvironment } from '@/services/media-cache-storage.web';
import type { AuthorizedMediaResource } from '@/services/media-cache-types';

vi.mock('expo-file-system', () => ({ File: class {} }));
vi.mock('expo-file-system/legacy', () => ({ cacheDirectory: null }));

const nativeParent = 'file:///fixture/cache';
const nativeRoot = `${nativeParent}/${MEDIA_CACHE_NAMESPACE}`;
const otherNativeFile = `${nativeParent}/user-state-fixture.json`;
const otherWebCache = 'training-state-fixture';
// 仅含一个透明像素的合成 GIF，用于校验内容和存储生命周期。
const gif = Uint8Array.from(Buffer.from('R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==', 'base64'));
const resource: AuthorizedMediaResource = {
  key: '../../fixture|gif|source-v1', exerciseId: 'fixture', kind: 'gif', sourceId: 'fixture-source', sourceVersion: 'v1',
  remoteUrl: 'http://localhost:4173/fixture.gif', bytes: gif.length, sha256: sha256Hex(gif), mimeType: 'image/gif',
};

function corrupted(bytes: Uint8Array) {
  const changed = bytes.slice();
  changed[changed.length - 1] = 0;
  return changed;
}

function deferred() {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((finish) => { resolve = finish; });
  return { promise, resolve };
}

function nativeDisk() {
  const data = new Map<string, string | Uint8Array | null>([[nativeParent, null], [otherNativeFile, '训练和收藏']]);
  const hooks: { write?: (bytes: Uint8Array) => Promise<Uint8Array>; move?: (from: string, to: string) => void } = {};
  const files: NativeMediaCacheFiles = {
    async info(uri) {
      const value = data.get(uri);
      if (value === undefined) return { exists: false };
      if (value === null) return { exists: true, isDirectory: true };
      return { exists: true, isDirectory: false, size: value.length };
    },
    async makeDirectory(uri) { data.set(uri, null); },
    async readDirectory(uri) {
      return [...data.keys()].filter((path) => path.startsWith(`${uri}/`)).map((path) => path.slice(uri.length + 1)).filter((name) => !name.includes('/'));
    },
    async readText(uri) {
      const value = data.get(uri);
      if (typeof value !== 'string') throw new Error('没有文字登记');
      return value;
    },
    async writeText(uri, content) { data.set(uri, content); },
    async readBytes(uri) {
      const value = data.get(uri);
      if (!(value instanceof Uint8Array)) throw new Error('没有媒体实体');
      return value.slice();
    },
    async writeBytes(uri, content) { data.set(uri, hooks.write ? await hooks.write(content) : content.slice()); },
    async move(from, to) {
      hooks.move?.(from, to);
      for (const [uri, value] of [...data]) {
        if (uri === from || uri.startsWith(`${from}/`)) {
          data.set(`${to}${uri.slice(from.length)}`, value);
          data.delete(uri);
        }
      }
    },
    async remove(uri) {
      for (const path of data.keys()) if (path === uri || path.startsWith(`${uri}/`)) data.delete(path);
    },
  };
  return { data, hooks, files };
}

function browserDisk() {
  const namespaces = new Map<string, Map<string, Response>>([[otherWebCache, new Map()]]);
  const hooks: { put?: (url: string, response: Response) => Promise<Response> } = {};
  const revokeObjectURL = vi.fn();
  let lastLease = 0;
  const createObjectURL = vi.fn((_blob: Blob) => `blob:fixture-${++lastLease}`);
  const keyOf = (request: RequestInfo | URL) => typeof request === 'string' ? request : request instanceof URL ? request.href : request.url;
  const environment: WebMediaCacheEnvironment = {
    createObjectURL,
    revokeObjectURL,
    caches: {
      async open(name) {
        const entries = namespaces.get(name) ?? new Map<string, Response>();
        namespaces.set(name, entries);
        return {
          async match(request) { return entries.get(keyOf(request))?.clone(); },
          async put(request, response) {
            const url = keyOf(request);
            const stored = hooks.put ? await hooks.put(url, response) : response;
            entries.set(url, stored.clone());
          },
          async keys() { return [...entries.keys()].map((url) => new Request(url)); },
          async delete(request) { return entries.delete(keyOf(request)); },
        };
      },
      async delete(name) { return namespaces.delete(name); },
    },
  };
  return { namespaces, hooks, environment, createObjectURL, revokeObjectURL };
}

describe('原生教学媒体缓存', () => {
  it('临时包验证后一起登记，重启能读，等长损坏被清走且清理只限本目录', async () => {
    const disk = nativeDisk();
    const cache = createNativeMediaCacheStorage(nativeParent, disk.files);
    expect(await cache.availability()).toBe(true);
    disk.hooks.move = (temporary, registered) => {
      expect(temporary).toMatch(/\/pending-[a-f0-9]{64}$/u);
      expect(disk.data.get(`${temporary}/asset.gif`)).toEqual(gif);
      expect(disk.data.has(`${temporary}/entry.json`)).toBe(true);
      expect(disk.data.has(registered)).toBe(false);
    };
    await cache.save(resource, gif, new AbortController().signal);
    expect([...disk.data.keys()].some((key) => key.includes('/pending-'))).toBe(false);
    const restarted = createNativeMediaCacheStorage(nativeParent, disk.files);
    expect(await restarted.availability()).toBe(true);
    expect(await restarted.list()).toEqual([{ ...resource, cachedAt: expect.any(String) }]);
    const read = await restarted.open(resource);
    expect(read?.uri).toMatch(/\/media-[a-f0-9]{64}\/asset\.gif$/u);
    disk.data.set(read!.uri, corrupted(gif));
    expect(await restarted.open(resource)).toBeNull();
    expect(await restarted.list()).toEqual([]);
    await restarted.clear();
    expect(disk.data.get(otherNativeFile)).toBe('训练和收藏');
    expect(disk.data.has(nativeRoot)).toBe(false);
  });

  it('临时损坏、登记失败和写入中清除均不留下半份，之后可以重试', async () => {
    const disk = nativeDisk();
    const cache = createNativeMediaCacheStorage(nativeParent, disk.files);
    disk.hooks.write = async (bytes) => corrupted(bytes);
    await expect(cache.save(resource, gif, new AbortController().signal)).rejects.toThrow('临时媒体完整性');
    delete disk.hooks.write;
    disk.hooks.move = () => { throw new Error('模拟空间不足'); };
    await expect(cache.save(resource, gif, new AbortController().signal)).rejects.toThrow('模拟空间不足');
    expect([...disk.data.keys()].filter((key) => key.startsWith(`${nativeRoot}/`))).toEqual([]);
    delete disk.hooks.move;

    const entered = deferred();
    const resume = deferred();
    disk.hooks.write = async (bytes) => { entered.resolve(); await resume.promise; return bytes.slice(); };
    const writing = cache.save(resource, gif, new AbortController().signal);
    await entered.promise;
    const clearing = cache.clear();
    resume.resolve();
    await expect(writing).rejects.toMatchObject({ name: 'AbortError' });
    await clearing;
    expect(disk.data.has(nativeRoot)).toBe(false);
    delete disk.hooks.write;
    await cache.save(resource, gif, new AbortController().signal);
    expect(await cache.open(resource)).toBeTruthy();
  });
});

describe('浏览器教学媒体缓存', () => {
  it('能力按浏览器存储判断，重读校验媒体并释放播放租约', async () => {
    const disk = browserDisk();
    const cache = createWebMediaCacheStorage(() => disk.environment);
    expect(await cache.availability()).toBe(true);
    await cache.save(resource, gif, new AbortController().signal);
    const entries = disk.namespaces.get(MEDIA_CACHE_NAMESPACE)!;
    expect(entries.size).toBe(1);
    const restarted = createWebMediaCacheStorage(() => disk.environment);
    const recent = `https://kinetic-atlas-media.invalid/pending-${Date.now()}-fixture-${'a'.repeat(64)}`;
    const stale = `https://kinetic-atlas-media.invalid/pending-${Date.now() - 25 * 60 * 60 * 1000}-fixture-${'b'.repeat(64)}`;
    entries.set(recent, new Response(gif));
    entries.set(stale, new Response(gif));
    expect(await restarted.list()).toHaveLength(1);
    expect(entries.has(recent)).toBe(true);
    expect(entries.has(stale)).toBe(false);
    const first = await restarted.open(resource);
    const second = await restarted.open(resource);
    expect(first?.uri).toBe('blob:fixture-1');
    expect(second?.uri).toBe('blob:fixture-2');
    expect(disk.createObjectURL).toHaveBeenCalledWith(expect.objectContaining({ type: 'image/gif', size: gif.length }));
    first?.release?.();
    first?.release?.();
    expect(disk.revokeObjectURL.mock.calls).toEqual([['blob:fixture-1']]);

    const saved = [...entries].find(([url]) => url.includes('/media-'))!;
    entries.set(saved[0], new Response(corrupted(gif).buffer, { headers: saved[1].headers }));
    expect(await restarted.open(resource)).toBeNull();
    expect(await restarted.list()).toEqual([]);
    await restarted.clear();
    second?.release?.();
    expect(disk.revokeObjectURL.mock.calls).toEqual([['blob:fixture-1'], ['blob:fixture-2']]);
    expect(disk.namespaces.has(otherWebCache)).toBe(true);
    expect(disk.namespaces.has(MEDIA_CACHE_NAMESPACE)).toBe(false);
  });

  it('取消正式登记和空间不足都撤回暂存，能力缺失时不假报保存', async () => {
    const disk = browserDisk();
    const cache = createWebMediaCacheStorage(() => disk.environment);
    const entered = deferred();
    const resume = deferred();
    disk.hooks.put = async (url, response) => {
      if (url.includes('/media-')) { entered.resolve(); await resume.promise; }
      return response;
    };
    const controller = new AbortController();
    const operation = cache.save(resource, gif, controller.signal);
    await entered.promise;
    controller.abort();
    resume.resolve();
    await expect(operation).rejects.toMatchObject({ name: 'AbortError' });
    expect(disk.namespaces.get(MEDIA_CACHE_NAMESPACE)?.size).toBe(0);

    disk.hooks.put = async (url, response) => {
      if (url.includes('/media-')) throw new DOMException('模拟配额不足', 'QuotaExceededError');
      return response;
    };
    await expect(cache.save(resource, gif, new AbortController().signal)).rejects.toMatchObject({ name: 'QuotaExceededError' });
    expect(disk.namespaces.get(MEDIA_CACHE_NAMESPACE)?.size).toBe(0);
    delete disk.hooks.put;
    await cache.save(resource, gif, new AbortController().signal);
    expect(await cache.list()).toHaveLength(1);

    const unavailable = createWebMediaCacheStorage(() => undefined);
    expect(await unavailable.availability()).toBe(false);
    expect(await unavailable.list()).toEqual([]);
    await expect(unavailable.save(resource, gif, new AbortController().signal)).rejects.toThrow('没有可用的离线媒体存储');
  });
});
