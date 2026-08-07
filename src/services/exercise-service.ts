import { exerciseById, exercises } from '@/data';
import type { NormalizedExercise } from '@/types/exercise';

export async function loadExercises(): Promise<NormalizedExercise[]> {
  return exercises;
}

export async function loadExercise(id: string): Promise<NormalizedExercise> {
  const exercise = exerciseById.get(id);
  if (!exercise) throw new Error('未找到该动作');
  return exercise;
}
