import { exerciseCatalog } from '@/services/custom-exercise-service';
import { useUserStore } from '@/stores/user-store';

export function useExerciseCatalog() {
  return exerciseCatalog(useUserStore((state) => state.customExercises));
}

export function useCatalogExercise(id: string | undefined) {
  const { byId } = useExerciseCatalog();
  return id === undefined ? undefined : byId.get(id);
}
