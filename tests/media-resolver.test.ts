import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exerciseById } from '@/data';

const network = vi.hoisted(() => vi.fn());
vi.mock('expo/fetch', () => ({ fetch: network }));
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('@/services/media-cache-storage', () => ({ mediaCacheStorage: { availability: async () => false } }));

const exercise = exerciseById.get('0025')!;
const previewBase = 'https://preview.example.test/exercises';
const authorizedManifest = JSON.stringify({
  ownership: 'deployment-owned', sourceId: 'sample', sourceVersion: 'v1', baseUrl: 'https://owned.example.test/teaching',
  resources: [{ exerciseId: exercise.id, kind: 'image', path: 'bench.png', bytes: 1, sha256: 'a'.repeat(64), mimeType: 'image/png' }],
});

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('__DEV__', false);
  vi.stubEnv('EXPO_PUBLIC_ENABLE_EXERCISE_MEDIA', undefined);
  vi.stubEnv('EXPO_PUBLIC_EXERCISE_ASSET_BASE_URL', undefined);
  vi.stubEnv('EXPO_PUBLIC_AUTHORIZED_MEDIA_MANIFEST', undefined);
  network.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('教学媒体的构建边界', () => {
  it('未显式启用的生产模式忽略配置，也不提供缓存下载', async () => {
    vi.stubEnv('EXPO_PUBLIC_EXERCISE_ASSET_BASE_URL', previewBase);
    vi.stubEnv('EXPO_PUBLIC_AUTHORIZED_MEDIA_MANIFEST', authorizedManifest);
    const media = await import('@/services/media-resolver');
    expect(media.resolveImageUrl(exercise)).toBeNull();
    expect(media.resolveGifUrl(exercise)).toBeNull();
    expect(media.authorizedTeachingMedia(exercise.id, 'image')).toBeUndefined();
    expect(await media.teachingMediaCache.start([exercise.id], ['image', 'gif'])).toBe(false);
    expect(network).not.toHaveBeenCalled();
  });

  it('开发模式保留 Android 模拟器本地来源', async () => {
    vi.stubGlobal('__DEV__', true);
    const media = await import('@/services/media-resolver');
    expect(media.resolveImageUrl(exercise)).toBe(`http://10.0.2.2:4173/dataset/${exercise.imagePath}`);
  });

  it('仅开启预览不会使用开发来源', async () => {
    vi.stubEnv('EXPO_PUBLIC_ENABLE_EXERCISE_MEDIA', '1');
    const media = await import('@/services/media-resolver');
    expect(media.resolveImageUrl(exercise)).toBeNull();
    expect(media.resolveGifUrl(exercise)).toBeNull();
  });

  it('显式启用后优先使用授权清单，其余媒体走部署方配置的地址', async () => {
    vi.stubEnv('EXPO_PUBLIC_ENABLE_EXERCISE_MEDIA', '1');
    vi.stubEnv('EXPO_PUBLIC_EXERCISE_ASSET_BASE_URL', previewBase);
    vi.stubEnv('EXPO_PUBLIC_AUTHORIZED_MEDIA_MANIFEST', authorizedManifest);
    const media = await import('@/services/media-resolver');
    expect(media.resolveImageUrl(exercise)).toBe('https://owned.example.test/teaching/bench.png');
    expect(media.resolveGifUrl(exercise)).toBe(`${previewBase}/${exercise.gifPath}`);
    expect(media.teachingMediaCache.estimate([exercise.id], ['image', 'gif'])).toMatchObject({ resourceCount: 1, unavailableCount: 1 });
  });
});
