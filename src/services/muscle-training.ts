import { getExerciseEnrichment, muscleTaxonomy, type MuscleTaxonomyItem } from '@/data';
import { exercisePurpose } from '@/services/exercise-service';
import { isExerciseAvailable, rankExercises } from '@/services/recommendation-service';
import type { NormalizedExercise, TrainingGoal } from '@/types/exercise';
import type { UserProfile } from '@/types/profile';
import { goalLabels } from '@/utils/labels';

const musclesById = new Map(muscleTaxonomy.map((muscle) => [muscle.id, muscle]));
const specificMuscles = new Set([
  'upper-chest', 'mid-chest', 'lower-chest', 'front-deltoid', 'side-deltoid', 'rear-deltoid',
  'trapezius', 'rhomboids', 'obliques', 'transverse-abdominis', 'glute-med', 'soleus',
]);

export function getMuscleTrainingScope(id: string, goal: string, profile: UserProfile) {
  const muscle = musclesById.get(id);
  if (!muscle) return null;
  const actualGoal = Object.hasOwn(goalLabels, goal) ? goal as TrainingGoal : profile.goal;
  return { muscle, goal: actualGoal };
}

function targetsMuscle(exercise: NormalizedExercise, muscle: MuscleTaxonomyItem) {
  const explicitNames = [muscle.id, muscle.zh, muscle.en.toLowerCase()];
  if (explicitNames.includes(exercise.target) || (muscle.id === 'trapezius' && exercise.target === 'traps')) return true;
  if (!muscle.aliases.includes(exercise.target)) return false;
  if (!specificMuscles.has(muscle.id)) return true;
  // 原始主目标常只到整个肌群。细分项要求增强资料写明该肌束。
  return getExerciseEnrichment(exercise).targetMuscleRegions.some((name) =>
    explicitNames.includes(name.normalize('NFKC').trim().toLowerCase()));
}

export function hasMuscleTrainingMaterial(items: readonly NormalizedExercise[], muscle: MuscleTaxonomyItem) {
  return items.some((exercise) => targetsMuscle(exercise, muscle));
}

function matchesGoal(exercise: NormalizedExercise, goal: TrainingGoal) {
  if (exercisePurpose(exercise) !== 'resistance') return false;
  if (goal === 'beginner') return exercise.isBeginnerFriendly;
  if (goal === 'bodyweight') return exercise.equipment === 'body weight';
  if (goal === 'dumbbell') return exercise.equipment === 'dumbbell';
  if (goal === 'home' || goal === 'gym') return exercise.environment.includes(goal);
  if (goal === 'isolation') return exercise.exerciseType === 'isolation';
  if (goal === 'unilateral') return exercise.laterality !== 'bilateral';
  return true;
}

export function availableMuscleExercises(
  items: readonly NormalizedExercise[], muscle: MuscleTaxonomyItem, goal: TrainingGoal, profile: UserProfile,
) {
  return items.filter((exercise) => isExerciseAvailable(exercise, profile)
    && targetsMuscle(exercise, muscle) && matchesGoal(exercise, goal));
}

export function rankAvailableMuscleExercises(
  items: readonly NormalizedExercise[], muscle: MuscleTaxonomyItem, goal: TrainingGoal, profile: UserProfile, limit: number,
) {
  return rankExercises(items.filter((exercise) => targetsMuscle(exercise, muscle) && matchesGoal(exercise, goal)), goal, profile, limit);
}
