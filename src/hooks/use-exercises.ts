import { useQuery } from '@tanstack/react-query';
import { loadExercise, loadExercises } from '@/services/exercise-service';

export function useExercises() {
  return useQuery({
    queryKey: ['exercises'],
    queryFn: loadExercises,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export function useExercise(id: string) {
  return useQuery({
    queryKey: ['exercise', id],
    queryFn: () => loadExercise(id),
    staleTime: Number.POSITIVE_INFINITY,
  });
}
