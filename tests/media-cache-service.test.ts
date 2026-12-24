import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { readAuthorizedMediaManifest, resolveAssetUrl } from '@/services/asset-url';
import { sha256Hex, validateMediaCacheBytes } from '@/services/media-cache-integrity';
import { createTeachingMediaCache } from '@/services/media-cache-service';
import type { AuthorizedMediaResource, MediaCacheEntry, MediaCacheStorage } from '@/services/media-cache-types';

// 本机合成的单像素图片，仅用于验证本地缓存。
const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aR9sAAAAASUVORK5CYII=', 'base64'));
const gif = Uint8Array.from(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'));
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

const manifest = {
  ownership: 'deployment-owned', sourceId: 'test-owned', sourceVersion: 'v1', baseUrl: 'http://127.0.0.1:4174/owned',
  resources: [
    { exerciseId: '0025', kind: 'image', path: 'bench.png', bytes: png.length, sha256: digest(png), mimeType: 'image/png' },
    { exerciseId: '0025', kind: 'gif', path: 'bench.gif', bytes: gif.length, sha256: digest(gif), mimeType: 'image/gif' },
  ],
};
const catalog = readAuthorizedMediaManifest(JSON.stringify(manifest));
const photo = catalog.get('0025:image')!;

function fakeStorage(supported = true) {
  const files = new Map<string, { bytes: Uint8Array; entry: MediaCacheEntry }>();
  const release = vi.fn();
  const storage = {
    availability: vi.fn(async () => supported),
    list: vi.fn(async () => [...files.values()].map(({ entry }) => entry)),
    open: vi.fn(async (resource: AuthorizedMediaResource) => {
      const file = files.get(resource.key);
      if (!file) return null;
      if (!validateMediaCacheBytes(resource, file.bytes)) {
        files.delete(resource.key);
        return null;
      }
      return { uri: 'blob:synthetic', release };
    }),
    save: vi.fn(async (resource: AuthorizedMediaResource, bytes: Uint8Array, signal: AbortSignal) => {
      if (signal.aborted || !validateMediaCacheBytes(resource, bytes)) throw new Error('未通过校验。');
      files.set(resource.key, { bytes, entry: { ...resource, cachedAt: '2026-12-22T09:00:00.000Z' } });
    }),
    clear: vi.fn(async () => { files.clear(); }),
  } satisfies MediaCacheStorage;
  return { storage, files, release };
}

function response(bytes: Uint8Array, mime: string) {
  return new Response(Uint8Array.from(bytes), { headers: { 'Content-Type': mime, 'Content-Length': String(bytes.length) } });
}

describe('教学媒体授权与离线缓存', () => {
  it('普通媒体地址不授权下载，拒绝受限来源、路径越界、重复条目及不完整清单', async () => {
    const { storage } = fakeStorage();
    const fetchMedia = vi.fn();
    const disabled = createTeachingMediaCache(readAuthorizedMediaManifest(undefined), storage, fetchMedia);
    expect(resolveAssetUrl('images/0025.jpg', 'https://assets.example.test')).toBe('https://assets.example.test/images/0025.jpg');
    expect(await disabled.start(['0025'], ['image'])).toBe(false);
    expect(fetchMedia).not.toHaveBeenCalled();
    expect(disabled.estimate(['0025'], ['image'])).toMatchObject({ resourceCount: 0, unavailableCount: 1 });
    expect(photo.remoteUrl).toBe('http://127.0.0.1:4174/owned/bench.png');
    const first = manifest.resources[0]!;
    for (const invalid of [
      { ...manifest, ownership: 'stream-only' },
      { ...manifest, baseUrl: 'https://assets.gymvisual.com/owned' },
      { ...manifest, baseUrl: 'http://localhost:4173/DATASET' },
      { ...manifest, baseUrl: 'https://assets.example.test/owned?key=value' },
      { ...manifest, baseUrl: 'http://assets.example.test/owned' },
      { ...manifest, resources: [{ ...first, path: '../bench.png' }] },
      { ...manifest, resources: [{ ...first, path: '%2e%2e/bench.png' }] },
      { ...manifest, resources: [{ ...first, sha256: '' }] },
      { ...manifest, resources: [first, first] },
    ]) expect(readAuthorizedMediaManifest(JSON.stringify(invalid)).size).toBe(0);
    const moved = readAuthorizedMediaManifest(JSON.stringify({ ...manifest, baseUrl: 'https://own.example.test/owned' }));
    expect(moved.get('0025:image')?.key).not.toBe(photo.key);
  });

  it('摘要与原生 Node SHA-256 一致，并拒绝同字节数的损坏内容', () => {
    for (const length of [0, 1, 55, 56, 63, 64, 65, 129, 1024]) {
      const bytes = Uint8Array.from({ length: length + 4 }, (_, index) => (index ** 2 + 3) % 256).subarray(3, length + 3);
      expect(sha256Hex(bytes), `${length}字节`).toBe(digest(bytes));
    }
    const changed = png.slice();
    changed[24] = changed[24]! ^ 1;
    expect(validateMediaCacheBytes(photo, png)).toBe(true);
    expect(validateMediaCacheBytes(photo, changed)).toBe(false);
    expect(validateMediaCacheBytes(photo, png.subarray(0, -1))).toBe(false);
  });

  it('队列只下载授权选项，重试保留先前成功，本地播放不需要网络且损坏后可重取', async () => {
    const { storage, files, release } = fakeStorage();
    let failGif = true;
    const fetchMedia = vi.fn(async (url: string, _options: RequestInit) => url.endsWith('.gif')
      ? response(gif, failGif ? 'text/html' : 'image/gif') : response(png, 'image/png'));
    const cache = createTeachingMediaCache(catalog, storage, fetchMedia);
    await cache.refresh();
    const unsub = cache.subscribe(vi.fn());
    expect(cache.estimate(['0025', '0025', '0289'], ['image', 'gif'])).toMatchObject({ resourceCount: 2, bytes: png.length + gif.length, unavailableCount: 2 });
    expect(await cache.start(['0025'], ['image', 'gif'])).toBe(false);
    expect(files.size).toBe(1);
    expect(cache.getSnapshot().task).toMatchObject({ status: 'failed', completedCount: 1 });
    expect(fetchMedia.mock.calls[0]?.[1]).toMatchObject({ redirect: 'error', credentials: 'omit', cache: 'no-store' });
    failGif = false;
    expect(await cache.retry()).toBe(true);
    expect(fetchMedia).toHaveBeenCalledTimes(3);
    expect(release).toHaveBeenCalledOnce();
    expect(cache.getSnapshot()).toMatchObject({ supported: true, task: { status: 'completed', completedCount: 2, totalBytes: gif.length } });
    expect((await cache.open('0025', 'gif'))?.uri).toBe('blob:synthetic');
    expect(await cache.open('0289', 'gif')).toBeNull();
    const changed = files.get(photo.key)!.bytes;
    changed[24] = changed[24]! ^ 1;
    expect(await cache.open('0025', 'image')).toBeNull();
    expect(cache.estimate(['0025'], ['image']).cachedCount).toBe(0);
    expect(await cache.start(['0025'], ['image'])).toBe(true);
    expect(await cache.clear()).toBe(true);
    expect(cache.getSnapshot()).toMatchObject({ entries: [], task: { status: 'idle' } });
    unsub();
  });

  it('取消禁止晚到提交，拒绝超额或重定向响应，存储不可用时不下载', async () => {
    const { storage } = fakeStorage();
    let began!: () => void;
    const requested = new Promise<void>((resolve) => { began = resolve; });
    const mediaFetch = vi.fn((_url: string, options: RequestInit) => new Promise<Response>((_resolve, reject) => {
      options.signal?.addEventListener('abort', () => reject(new Error('请求终止')), { once: true });
      began();
    }));
    const cache = createTeachingMediaCache(catalog, storage, mediaFetch);
    const running = cache.start(['0025'], ['image']);
    await requested;
    cache.cancel();
    expect(await running).toBe(false);
    expect(cache.getSnapshot().task.status).toBe('canceled');
    expect(storage.save).not.toHaveBeenCalled();

    const tooLong = createTeachingMediaCache(catalog, storage, async () => new Response(new Uint8Array(png.length + 1), { headers: { 'Content-Type': 'image/png' } }));
    expect(await tooLong.start(['0025'], ['image'])).toBe(false);
    expect(tooLong.getSnapshot().task.message).toContain('超过授权');
    const redirected = createTeachingMediaCache(catalog, storage, async () => {
      const media = response(png, 'image/png');
      Object.defineProperty(media, 'redirected', { value: true });
      return media;
    });
    expect(await redirected.start(['0025'], ['image'])).toBe(false);
    expect(storage.save).not.toHaveBeenCalled();
    const offlineFetch = vi.fn();
    const unsupported = createTeachingMediaCache(catalog, fakeStorage(false).storage, offlineFetch);
    expect(await unsupported.start(['0025'], ['image'])).toBe(false);
    expect(unsupported.getSnapshot().supported).toBe(false);
    expect(offlineFetch).not.toHaveBeenCalled();
  });
});
