import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { readPersonalMediaCatalog } from '@/services/personal-media-catalog';
import type { PersonalMediaFetch } from '@/services/personal-media-download';
import { createPersonalMediaService } from '@/services/personal-media-service';
import { createPersonalMediaStorage } from '@/services/personal-media-storage';

const baseline = Uint8Array.from(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'));
const revised = baseline.with(13, 127);
const newer = baseline.with(13, 91);
const alt = baseline.with(13, 38);
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const baseUrl = 'https://media.example.test/library/';
const exercise = { id: '0001', imagePath: 'images/sample.jpg', gifPath: 'videos/sample.gif' };
const exercise2 = { id: '0002', imagePath: 'images/other.jpg', gifPath: 'videos/other.gif' };
const digest = (value: Uint8Array) => ({ md5: createHash('md5').update(value).digest('hex'), sha256: createHash('sha256').update(value).digest('hex') });
const metadata = (value: Uint8Array) => ({ ...digest(value), bytes: value.length });
const report = (url: string, status: number, value?: Uint8Array<ArrayBuffer>, headers?: HeadersInit) => {
  const body = value?.buffer as ArrayBuffer | undefined;
  const response = new Response(body, { status, headers: {
    ...(value ? { 'Content-Type': url.endsWith('.gif') ? 'image/gif' : 'image/jpeg', 'Content-Length': String(value.length), ETag: `"${digest(value).md5}"` } : {}),
    ...headers,
  } });
  Object.defineProperty(response, 'url', { value: url });
  return response;
};

function fixture() {
  const disk = new Map<string, Uint8Array | string>();
  const io = {
    info: async (uri: string) => {
      const value = disk.get(uri);
      return value === undefined ? { exists: false as const } : { exists: true as const, isDirectory: false, size: value.length };
    },
    makeDirectory: async () => {},
    readDirectory: async (dir: string) => Array.from(disk.keys(), (uri) => uri.slice(`${dir}/`.length)),
    readText: async (uri: string) => { const value = disk.get(uri); if (typeof value === 'string') return value; throw new Error('缺少索引'); },
    writeText: async (uri: string, value: string) => { disk.set(uri, value); },
    writeBytes: async (uri: string, value: Uint8Array) => { disk.set(uri, value.slice()); },
    move: vi.fn(async (from: string, to: string) => {
      const value = disk.get(from);
      if (value === undefined) throw new Error('源文件丢失');
      disk.set(to, value);
      disk.delete(from);
    }),
    remove: async (uri: string) => { disk.delete(uri); },
  };
  const verify = vi.fn(async (uri: string, _mime: string, size: number) => {
    const value = disk.get(uri);
    return value instanceof Uint8Array && value.length === size ? digest(value) : null;
  });
  const fetchMedia = vi.fn<PersonalMediaFetch>(async (url) => report(url, 304));
  const isWifi = vi.fn(async () => true);
  let savedSetting: string | null = null;
  let now = 100_000_000;
  const restart = (baseGif = baseline, quota?: number) => {
    const resources = {
      [exercise.imagePath]: metadata(jpeg), [exercise.gifPath]: metadata(baseGif),
      [exercise2.imagePath]: metadata(jpeg), [exercise2.gifPath]: metadata(alt),
    };
    const catalog = readPersonalMediaCatalog({ baseUrl, resources }, [exercise, exercise2])!;
    return createPersonalMediaService(catalog, {
      storage: createPersonalMediaStorage(catalog, 'file:///fixture/', io, verify, quota), fetchMedia, isWifi,
      readSettings: async () => savedSetting, writeSettings: async (saved) => { savedSetting = saved; }, now: () => now, requestIntervalMs: 0,
    });
  };
  return { disk, io, verify, fetchMedia, isWifi, restart, nextDay: () => { now += 24 * 60 * 60 * 1000; } };
}

describe('个人版教学媒体增量', () => {
  it('直接用内置版 ETag 获取 304，未读取媒体内容，并只检查已知路径', async () => {
    const fixtureState = fixture();
    const app = fixtureState.restart();
    expect(app.bundledUri(exercise.id, 'gif')).toBe(`file:///android_asset/liji-media/${exercise.gifPath}`);
    expect(app.bundledUri('unknown', 'gif')).toBeNull();
    expect(await app.start([exercise.id, exercise.id, 'unknown'], ['gif'])).toBe(true);
    expect(fixtureState.fetchMedia).toHaveBeenCalledExactlyOnceWith(`${baseUrl}${exercise.gifPath}`, expect.objectContaining({
      credentials: 'omit', redirect: 'error', headers: expect.objectContaining({ 'If-None-Match': `"${digest(baseline).md5}"` }),
    }));
    expect(fixtureState.verify).not.toHaveBeenCalled();
    expect(app.getSnapshot().task).toMatchObject({ status: 'completed', unchangedCount: 1, downloadedBytes: 0 });
  });

  it('原子保存并跨启动恢复，云端再次 304 时修复丢失或损坏的增量', async () => {
    const f = fixture();
    let app = f.restart();
    f.fetchMedia.mockImplementationOnce(async (url) => report(url, 200, revised));
    expect(await app.start([exercise.id], ['gif'])).toBe(true);
    expect(app.getSnapshot()).toMatchObject({ cachedCount: 1, cachedBytes: revised.length, task: { updatedCount: 1 } });
    const original = (await app.open(exercise.id, 'gif'))!;
    expect(original.uri).toContain(digest(revised).sha256);
    f.verify.mockClear();
    app = f.restart();
    await app.refresh();
    expect(f.verify).not.toHaveBeenCalled();
    expect(await app.open(exercise.id, 'gif')).toEqual(original);

    f.disk.set(original.uri, baseline);
    f.fetchMedia.mockImplementationOnce(async (url) => report(url, 304)).mockImplementationOnce(async (url) => report(url, 200, revised));
    expect(await app.start([exercise.id], ['gif'])).toBe(true);
    expect(f.fetchMedia.mock.calls.slice(-2).map(([, init]) => new Headers(init.headers).get('If-None-Match')))
      .toEqual([`"${digest(revised).md5}"`, `"${digest(baseline).md5}"`]);
    expect(await app.open(exercise.id, 'gif')).toEqual(original);
  });

  it('拒绝跳转、MIME、越界、响应体和 ETag 错误，且索引提交失败时保住可用版本', async () => {
    const f = fixture();
    const app = f.restart();
    f.fetchMedia.mockImplementationOnce(async (url) => report(url, 200, revised));
    await app.start([exercise.id], ['gif']);
    const original = await app.open(exercise.id, 'gif');
    const invalid = [
      () => report('https://different.example.test/library/sample.gif', 200, newer),
      (url: string) => report(url, 200, newer, { 'Content-Type': 'text/html' }),
      (url: string) => report(url, 200, newer, { 'Content-Length': '12582913' }),
      (url: string) => report(url, 200, newer, { 'Content-Length': String(newer.length - 1) }),
      (url: string) => report(url, 200, newer.with(newer.length - 2, 29)),
      (url: string) => report(url, 200, newer, { ETag: `"${digest(revised).md5}"` }),
    ];
    for (const reject of invalid) {
      f.fetchMedia.mockImplementationOnce(async (url) => reject(url));
      expect(await app.start([exercise.id], ['gif'])).toBe(false);
    }
    const move = f.io.move.getMockImplementation()!;
    f.io.move.mockImplementation((from, to) => to.endsWith('/index.json') ? Promise.reject(new Error('写入失败')) : move(from, to));
    f.fetchMedia.mockImplementationOnce(async (url) => report(url, 200, newer));
    expect(await app.start([exercise.id], ['gif'])).toBe(false);
    expect(await app.open(exercise.id, 'gif')).toEqual(original);
    expect(await f.restart().open(exercise.id, 'gif')).toEqual(original);
    expect(Array.from(f.disk.keys()).filter((name) => name.includes('/blob-'))).toEqual([original!.uri]);
  });

  it('取消下载不登记缓存，清理及更换内置基线后只用内置媒体', async () => {
    const f = fixture();
    const app = f.restart();
    let entered!: () => void;
    const pending = new Promise<void>((resolve) => { entered = resolve; });
    f.fetchMedia.mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new Error('下载已取消')), { once: true });
      entered();
    }));
    const operation = app.start([exercise.id], ['gif']);
    await pending;
    app.cancel();
    expect(await operation).toBe(false);
    expect(app.getSnapshot()).toMatchObject({ cachedCount: 0, task: { status: 'canceled' } });

    f.fetchMedia.mockImplementationOnce(async (url) => report(url, 200, revised));
    expect(await app.retry()).toBe(true);
    expect(await app.clear()).toBe(true);
    expect(await app.open(exercise.id, 'gif')).toBeNull();
    expect(app.bundledUri(exercise.id, 'gif')).toBeTruthy();
    f.fetchMedia.mockImplementationOnce(async (url) => report(url, 200, revised));
    expect(await app.start([exercise.id], ['gif'])).toBe(true);
    const newBuild = f.restart(newer);
    expect(await newBuild.open(exercise.id, 'gif')).toBeNull();
    expect(newBuild.getSnapshot().cachedCount).toBe(0);
    expect(Array.from(f.disk.keys()).some((uri) => uri.includes('/blob-'))).toBe(false);
  });

  it('默认仅 Wi-Fi 自动检查指定的下一练，跨启动限频并记住关闭设置', async () => {
    const f = fixture();
    const app = f.restart();
    await app.refresh();
    expect(app.getSnapshot()).toMatchObject({ autoNext: true, wifiOnly: true });
    f.isWifi.mockResolvedValue(false);
    expect(await app.checkNextAutomatically([exercise.id])).toBe(false);
    expect(await app.start([exercise.id], ['gif'])).toBe(false);
    expect(f.fetchMedia).not.toHaveBeenCalled();
    expect(await app.setWifiOnly(false)).toBe(true);
    expect(await app.checkNextAutomatically([exercise.id])).toBe(true);
    expect(f.fetchMedia.mock.calls.map(([url]) => url)).toEqual([`${baseUrl}${exercise.imagePath}`, `${baseUrl}${exercise.gifPath}`]);
    const restarted = f.restart();
    expect(await restarted.checkNextAutomatically([exercise2.id])).toBe(false);
    f.nextDay();
    expect(await restarted.setAutoNext(false)).toBe(true);
    expect(await f.restart().checkNextAutomatically([exercise2.id])).toBe(false);
    expect(f.fetchMedia).toHaveBeenCalledTimes(2);
  });

  it('清单约束 HTTPS 且空间不足时保留内置来源', async () => {
    expect(readPersonalMediaCatalog({ baseUrl: 'http://media.example.test', resources: {} }, [exercise])).toBeNull();
    const f = fixture();
    const app = f.restart(baseline, revised.length - 1);
    f.fetchMedia.mockImplementationOnce(async (url) => report(url, 200, revised));
    expect(await app.start([exercise.id], ['gif'])).toBe(false);
    expect(app.getSnapshot().task.message).toContain('空间不足');
    expect(await app.open(exercise.id, 'gif')).toBeNull();
    expect(app.bundledUri(exercise.id, 'gif')).toBeTruthy();
  });
});
