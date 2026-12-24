export type MediaCacheKind = 'image' | 'gif';
export type TeachingMediaMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

export interface AuthorizedMediaResource {
  key: string;
  exerciseId: string;
  kind: MediaCacheKind;
  sourceId: string;
  sourceVersion: string;
  remoteUrl: string;
  bytes: number;
  sha256: string;
  mimeType: TeachingMediaMime;
}

export interface MediaCacheEntry extends AuthorizedMediaResource {
  cachedAt: string;
}

export interface MediaCacheUri {
  uri: string;
  release?: () => void;
}

/** 适配器负责临时写入、校验、原子登记和本地实体清理。 */
export interface MediaCacheStorage {
  availability: () => Promise<boolean>;
  list: () => Promise<MediaCacheEntry[]>;
  open: (resource: AuthorizedMediaResource) => Promise<MediaCacheUri | null>;
  save: (resource: AuthorizedMediaResource, bytes: Uint8Array, signal: AbortSignal) => Promise<void>;
  clear: () => Promise<void>;
}
