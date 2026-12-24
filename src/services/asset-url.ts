import type { NormalizedExercise } from '@/types/exercise';
import type { AuthorizedMediaResource, MediaCacheKind, TeachingMediaMime } from './media-cache-types';

const MAX_MANIFEST_LENGTH = 1_000_000;
const MAX_MEDIA_BYTES = 12 * 1024 * 1024;
const MAX_RESOURCES = 4096;
const SOURCE_TAG = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}$/u;
const SAFE_SEGMENT = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/u;
const localHosts = new Set(['localhost', '127.0.0.1', '[::1]', '10.0.2.2']);
const imageTypes = new Set<unknown>(['image/png', 'image/jpeg', 'image/webp']);

export type AuthorizedMediaCatalog = ReadonlyMap<string, AuthorizedMediaResource>;

export function mediaResourceChoiceKey(exerciseId: string, kind: MediaCacheKind): string {
  return `${exerciseId}:${kind}`;
}

function readBase(value: unknown): URL | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && (url.protocol !== 'http:' || !localHosts.has(url.hostname))) return undefined;
    if (url.username || url.password || url.search || url.hash) return undefined;
    if (url.hostname === 'gymvisual.com' || url.hostname.endsWith('.gymvisual.com')) return undefined;
    if (url.pathname.split('/').some((segment) => segment && (segment.toLowerCase() === 'dataset' || !SAFE_SEGMENT.test(segment)))) return undefined;
    return new URL(`${url.origin}${url.pathname.replace(/\/+$/u, '')}/`);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every((key) => keys.includes(key));
}

/** 只有部署方明确列出的自有资源才授予缓存资格，普通媒体域名不参与判断。 */
export function readAuthorizedMediaManifest(raw: string | undefined): AuthorizedMediaCatalog {
  const empty: AuthorizedMediaCatalog = new Map();
  if (!raw || raw.length > MAX_MANIFEST_LENGTH) return empty;
  let manifest: unknown;
  try {
    manifest = JSON.parse(raw) as unknown;
  } catch {
    return empty;
  }
  if (!isRecord(manifest, ['ownership', 'sourceId', 'sourceVersion', 'baseUrl', 'resources']) || manifest.ownership !== 'deployment-owned') return empty;
  const { sourceId, sourceVersion, resources } = manifest;
  if (typeof sourceId !== 'string' || !SOURCE_TAG.test(sourceId) || typeof sourceVersion !== 'string' || !SOURCE_TAG.test(sourceVersion)
    || !Array.isArray(resources) || resources.length > MAX_RESOURCES) return empty;
  const base = readBase(manifest.baseUrl);
  if (!base) return empty;
  const catalog = new Map<string, AuthorizedMediaResource>();
  for (const resource of resources as unknown[]) {
    if (!isRecord(resource, ['exerciseId', 'kind', 'path', 'bytes', 'sha256', 'mimeType'])) return empty;
    const { exerciseId, kind, path, bytes, sha256, mimeType } = resource;
    if (typeof exerciseId !== 'string' || !/^\d{4}$/u.test(exerciseId) || (kind !== 'image' && kind !== 'gif')
      || typeof path !== 'string' || path.length > 256 || !path.split('/').every((segment) => SAFE_SEGMENT.test(segment) && segment.toLowerCase() !== 'dataset')
      || typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes <= 0 || bytes > MAX_MEDIA_BYTES
      || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(sha256)
      || (kind === 'image' ? !imageTypes.has(mimeType) : mimeType !== 'image/gif')) return empty;
    const choice = mediaResourceChoiceKey(exerciseId, kind);
    if (catalog.has(choice)) return empty;
    const remoteUrl = new URL(path, base).href;
    // URL 与内容哈希也参与身份，同版本改源不会误用先前保存的文件。
    const key = JSON.stringify([sourceId, sourceVersion, exerciseId, kind, remoteUrl, sha256]);
    catalog.set(choice, { key, exerciseId, kind, sourceId, sourceVersion, remoteUrl, bytes, sha256, mimeType: mimeType as TeachingMediaMime });
  }
  return catalog;
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

function normalizeAssetPath(assetPath: string): string {
  return assetPath.replace(/^\.?[\\/]+/, '').replace(/\\/g, '/');
}

export function resolveAssetUrl(assetPath: string, baseUrl: string): string {
  return `${normalizeBaseUrl(baseUrl)}/${normalizeAssetPath(assetPath)}`;
}

export function resolveImageUrl(exercise: NormalizedExercise, baseUrl: string): string {
  return resolveAssetUrl(exercise.imagePath, baseUrl);
}

export function resolveGifUrl(exercise: NormalizedExercise, baseUrl: string): string {
  return resolveAssetUrl(exercise.gifPath, baseUrl);
}
