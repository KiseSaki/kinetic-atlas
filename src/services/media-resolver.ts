import { Platform } from 'react-native';
import {
  resolveAssetUrl as resolveAssetUrlWithBase,
  resolveGifUrl as resolveGifUrlWithBase,
  resolveImageUrl as resolveImageUrlWithBase,
} from './asset-url';
import type { NormalizedExercise } from '@/types/exercise';

function getDefaultBaseUrl(): string {
  if (Platform.OS === 'android') return 'http://10.0.2.2:4173/dataset';
  return 'http://localhost:4173/dataset';
}

export function resolveAssetUrl(assetPath: string, baseUrl = process.env.EXPO_PUBLIC_EXERCISE_ASSET_BASE_URL): string {
  return resolveAssetUrlWithBase(assetPath, baseUrl || getDefaultBaseUrl());
}

export function resolveImageUrl(exercise: NormalizedExercise, baseUrl?: string): string {
  return resolveImageUrlWithBase(exercise, baseUrl || process.env.EXPO_PUBLIC_EXERCISE_ASSET_BASE_URL || getDefaultBaseUrl());
}

export function resolveGifUrl(exercise: NormalizedExercise, baseUrl?: string): string {
  return resolveGifUrlWithBase(exercise, baseUrl || process.env.EXPO_PUBLIC_EXERCISE_ASSET_BASE_URL || getDefaultBaseUrl());
}
