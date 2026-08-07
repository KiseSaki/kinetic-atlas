import type { NormalizedExercise } from '@/types/exercise';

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
