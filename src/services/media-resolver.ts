import { fetch as expoFetch } from 'expo/fetch';
import { Platform } from 'react-native';
import {
  mediaResourceChoiceKey,
  readAuthorizedMediaManifest,
  resolveGifUrl as resolveGifUrlWithBase,
  resolveImageUrl as resolveImageUrlWithBase,
} from './asset-url';
import { createTeachingMediaCache } from './media-cache-service';
import { mediaCacheStorage } from './media-cache-storage';
import type { MediaCacheKind } from './media-cache-types';
import { isPersonalMediaBuild, personalMedia } from './personal-media';
import type { NormalizedExercise } from '@/types/exercise';

export type { MediaCacheEntry, MediaCacheKind, MediaCacheUri } from './media-cache-types';

// 非开发构建只有在部署方主动启用媒体时才使用其配置。
const enabled = __DEV__ || process.env.EXPO_PUBLIC_ENABLE_EXERCISE_MEDIA === '1';
const authorized = readAuthorizedMediaManifest(enabled ? process.env.EXPO_PUBLIC_AUTHORIZED_MEDIA_MANIFEST : undefined);
const mediaBaseUrl = enabled && (process.env.EXPO_PUBLIC_EXERCISE_ASSET_BASE_URL || (__DEV__ && getDefaultBaseUrl()));

export function authorizedTeachingMedia(exerciseId: string, kind: MediaCacheKind) {
  return authorized.get(mediaResourceChoiceKey(exerciseId, kind));
}

export const teachingMediaCache = createTeachingMediaCache(authorized, mediaCacheStorage, (url, options) =>
  Platform.OS === 'web' ? fetch(url, options) : expoFetch(url, options));

function getDefaultBaseUrl(): string {
  if (Platform.OS === 'android') return 'http://10.0.2.2:4173/dataset';
  return 'http://localhost:4173/dataset';
}

export function resolveImageUrl(exercise: NormalizedExercise): string | null {
  if (isPersonalMediaBuild) return personalMedia.bundledUri(exercise.id, 'image');
  const resource = authorizedTeachingMedia(exercise.id, 'image');
  return resource?.remoteUrl ?? (mediaBaseUrl && exercise.imagePath ? resolveImageUrlWithBase(exercise, mediaBaseUrl) : null);
}

export function resolveGifUrl(exercise: NormalizedExercise): string | null {
  if (isPersonalMediaBuild) return personalMedia.bundledUri(exercise.id, 'gif');
  const resource = authorizedTeachingMedia(exercise.id, 'gif');
  return resource?.remoteUrl ?? (mediaBaseUrl && exercise.gifPath ? resolveGifUrlWithBase(exercise, mediaBaseUrl) : null);
}
