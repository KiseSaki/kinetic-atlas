import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import type { MediaCacheKind } from '@/services/media-resolver';
import { isPersonalMediaBuild, personalMedia } from '@/services/personal-media';
import { findWorkoutPlan, workoutSessionForPlan } from '@/services/workout-entry-service';
import { useUserStore } from '@/stores/user-store';

const emptyExercises = [] as const;
const ignoreSubscription = () => () => undefined;
const noAssetRevision = () => null;

export function usePersonalMediaSnapshot() {
  useEffect(() => { void personalMedia.refresh(); }, []);
  return useSyncExternalStore(personalMedia.subscribe, personalMedia.getSnapshot, personalMedia.getSnapshot);
}

export function useNextMediaExercises() {
  const exercises = useUserStore(({ plans, activePlanId }) => {
    const plan = findWorkoutPlan(plans, activePlanId);
    return plan ? workoutSessionForPlan(plan)?.exercises ?? emptyExercises : emptyExercises;
  });
  return useMemo(() => exercises.map(({ exerciseId }) => exerciseId), [exercises]);
}

export function useAutomaticPersonalMedia(ready: boolean) {
  const { ready: mediaReady, canUpdate, autoNext, wifiOnly } = usePersonalMediaSnapshot();
  const nextExercises = useNextMediaExercises();
  useEffect(() => {
    if (!ready || !mediaReady || !canUpdate || !autoNext || !nextExercises.length) return;
    const checkActive = (state: typeof AppState.currentState) => {
      if (state === 'active') void personalMedia.checkNextAutomatically(nextExercises);
    };
    const subscription = AppState.addEventListener('change', checkActive);
    checkActive(AppState.currentState);
    return () => subscription.remove();
  }, [ready, mediaReady, canUpdate, autoNext, wifiOnly, nextExercises]);
}

export function usePersonalMediaSource(exerciseId: string | undefined, kind: MediaCacheKind) {
  const enabled = isPersonalMediaBuild && exerciseId !== undefined;
  const revision = useSyncExternalStore(
    enabled ? personalMedia.subscribe : ignoreSubscription,
    enabled ? () => personalMedia.getAssetRevision(exerciseId, kind) : noAssetRevision,
    noAssetRevision,
  );
  const [asset, setAsset] = useState<{ exerciseId: string; kind: MediaCacheKind; revision: string; uri: string }>();

  useEffect(() => {
    if (exerciseId === undefined || revision === null) return;
    let active = true;
    void personalMedia.open(exerciseId, kind).then((cached) => {
      if (active) setAsset(cached ? { exerciseId, kind, revision, uri: cached.uri } : undefined);
    });
    return () => { active = false; };
  }, [exerciseId, kind, revision]);

  const uri = asset?.exerciseId === exerciseId && asset?.kind === kind && asset.revision === revision ? asset.uri : undefined;
  return {
    uri,
    reject: () => {
      if (exerciseId === undefined || uri === undefined) return;
      setAsset((current) => current?.uri === uri ? undefined : current);
      void personalMedia.discard(exerciseId, kind, uri);
    },
  };
}
