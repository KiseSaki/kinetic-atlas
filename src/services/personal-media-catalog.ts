import { mediaResourceChoiceKey } from './asset-url';
import { sha256Hex } from './media-cache-integrity';
import type { MediaCacheKind } from './media-cache-types';
import type { NormalizedExercise } from '@/types/exercise';

export const PERSONAL_MEDIA_MAX_FILE_BYTES = 12 * 1024 * 1024;
const ASSET_ROOT = 'file:///android_asset/liji-media/';
export const PERSONAL_MEDIA_KINDS = ['image', 'gif'] as const;
export const PERSONAL_MEDIA_MD5 = /^[a-f0-9]{32}$/u;
export const PERSONAL_MEDIA_SHA256 = /^[a-f0-9]{64}$/u;

export interface PersonalMediaDigest {
  md5: string;
  sha256: string;
}

export interface PersonalMediaResource extends PersonalMediaDigest {
  bytes: number;
  path: string;
  pathKey: string;
  url: string;
  bundledUri: string;
  kind: MediaCacheKind;
  mime: 'image/jpeg' | 'image/gif';
}

type MediaExercise = Pick<NormalizedExercise, 'id' | 'imagePath' | 'gifPath'>;

export interface PersonalMediaCatalog {
  baseUrl: string;
  choices: ReadonlyMap<string, PersonalMediaResource>;
  resources: ReadonlyMap<string, PersonalMediaResource>;
}

export type PersonalMediaSelection = readonly string[] | 'all';

export function readPersonalMediaCatalog(value: unknown, exercises: Iterable<MediaExercise>): PersonalMediaCatalog | null {
  if (!value || typeof value !== 'object' || !('baseUrl' in value) || typeof value.baseUrl !== 'string'
    || !('resources' in value) || !value.resources || typeof value.resources !== 'object' || Array.isArray(value.resources)) return null;

  let base: URL;
  try {
    base = new URL(value.baseUrl);
  } catch {
    return null;
  }
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash
    || base.pathname.split('/').some((segment) => segment && !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/u.test(segment))) return null;
  const baseUrl = `${base.origin}${base.pathname.replace(/\/+$/u, '')}/`;
  const manifest = value.resources as Record<string, unknown>;
  const choices = new Map<string, PersonalMediaResource>();
  const resources = new Map<string, PersonalMediaResource>();
  for (const exercise of exercises) {
    for (const kind of PERSONAL_MEDIA_KINDS) {
      const path = kind === 'gif' ? exercise.gifPath : exercise.imagePath;
      const pattern = kind === 'gif' ? /^videos\/[A-Za-z0-9_-]+\.gif$/u : /^images\/[A-Za-z0-9_-]+\.jpg$/u;
      if (!pattern.test(path) || path.length > 200 || !Object.hasOwn(manifest, path)) return null;
      const entry = manifest[path];
      if (!entry || typeof entry !== 'object' || !('bytes' in entry) || typeof entry.bytes !== 'number' || !Number.isSafeInteger(entry.bytes)
        || entry.bytes <= 0 || entry.bytes > PERSONAL_MEDIA_MAX_FILE_BYTES
        || !('md5' in entry) || typeof entry.md5 !== 'string' || !PERSONAL_MEDIA_MD5.test(entry.md5)
        || !('sha256' in entry) || typeof entry.sha256 !== 'string' || !PERSONAL_MEDIA_SHA256.test(entry.sha256)) return null;
      const { bytes, md5, sha256 } = entry;
      const resource = {
        bytes, md5, sha256, path, kind,
        pathKey: sha256Hex(new TextEncoder().encode(path)),
        url: `${baseUrl}${path}`, bundledUri: `${ASSET_ROOT}${path}`,
        mime: kind === 'gif' ? 'image/gif' as const : 'image/jpeg' as const,
      };
      choices.set(mediaResourceChoiceKey(exercise.id, kind), resource);
      resources.set(path, resource);
    }
  }
  return resources.size > 0 && resources.size === Object.keys(manifest).length ? { baseUrl, choices, resources } : null;
}

export function selectPersonalMedia(
  catalog: PersonalMediaCatalog | null, selection: PersonalMediaSelection, kinds: readonly MediaCacheKind[],
): PersonalMediaResource[] {
  if (!catalog) return [];
  if (selection === 'all') return Array.from(catalog.resources.values()).filter(({ kind }) => kinds.includes(kind));
  const resources = new Map<string, PersonalMediaResource>();
  for (const id of new Set(selection)) {
    for (const kind of new Set(kinds)) {
      const resource = catalog.choices.get(mediaResourceChoiceKey(id, kind));
      if (resource) resources.set(resource.path, resource);
    }
  }
  return Array.from(resources.values());
}
