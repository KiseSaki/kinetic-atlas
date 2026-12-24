import { getExerciseEnrichment, muscleTaxonomy } from '@/data';
import { figureRegions, type MuscleMapSide } from '@/data/muscle-figure';
import type { NormalizedExercise } from '@/types/exercise';

const normalize = (name: string) => name.normalize('NFKC').trim().toLowerCase();
const byId = new Map(muscleTaxonomy.map((muscle) => [muscle.id, muscle]));
const exactNames = new Map(muscleTaxonomy.flatMap((muscle) => [muscle.id, muscle.zh, muscle.en]
  .map((name) => [normalize(name), muscle.id] as const)));

// 原始库的宽泛主目标不区分肌束。给出体表代表区域，遇到明确肌束名称时优先使用精确匹配。
const targetSurfaces = new Map(Object.entries({
  pectorals: 'pectoralis-major', delts: 'front-deltoid', abs: 'rectus-abdominis',
  'upper back': 'trapezius', glutes: 'glute-max', calves: 'gastrocnemius', abductors: 'glute-med',
}));
const surfaceIds = new Set([...figureRegions.front, ...figureRegions.back].map(({ id }) => id));
const pectoralRegions = ['upper-chest', 'mid-chest', 'lower-chest'];

export function resolveMuscleId(name: string): string | undefined {
  const key = normalize(name);
  const exact = exactNames.get(key) ?? targetSurfaces.get(key);
  if (exact) return exact;
  const matches = muscleTaxonomy.filter(({ aliases }) => aliases.includes(key));
  return matches.length === 1 ? matches[0]?.id : undefined;
}

export function muscleMapProjection(id: string) {
  const muscle = byId.get(id);
  if (!muscle) return undefined;
  const regions = id === 'pectoralis-major' ? pectoralRegions : surfaceIds.has(id) ? [id] : [];
  return { muscle, regions };
}

export function exerciseMuscleMap(exercise: NormalizedExercise) {
  const broadId = resolveMuscleId(exercise.target);
  const { targetMuscleRegions } = getExerciseEnrichment(exercise);
  const specificIds = targetMuscleRegions.flatMap((name) => {
    const id = exactNames.get(normalize(name));
    return id && byId.get(id)?.aliases.includes(exercise.target) ? [id] : [];
  });
  const primary = specificIds.length > 0 ? [...new Set(specificIds)] : broadId ? [broadId] : [];
  const first = primary[0] ? byId.get(primary[0]) : undefined;
  const secondary = [...new Set(exercise.secondaryMuscles.flatMap((name) => {
    const id = resolveMuscleId(name);
    return id ? [id] : [];
  }))];
  return { side: first?.side, primary, secondary };
}

export function visualMuscleRegions(ids: readonly string[], side: MuscleMapSide) {
  return new Set(ids.flatMap((id) => {
    const projection = muscleMapProjection(id);
    return projection?.muscle.side === side ? projection.regions : [];
  }));
}
