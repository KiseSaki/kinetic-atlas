import type { CatalogExercise } from '@/types/exercise';
import { targetLabel } from '@/utils/labels';

export function exerciseTargetLabel(exercise: CatalogExercise) {
  return 'source' in exercise && exercise.source === 'custom'
    ? exercise.muscleName
    : targetLabel(exercise.target);
}
