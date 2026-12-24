import { exerciseCatalog, isCustomExerciseItem } from '@/services/custom-exercise-service';
import { checkExerciseFacilities, exerciseFacilityLabels, type ExerciseFacilityAvailability } from '@/services/exercise-facility-service';
import { exercisePurpose } from '@/services/exercise-service';
import { emptyFilters, filterExercises } from '@/services/filter-service';
import { muscleVolumeTargets } from '@/services/muscle-volume-service';
import { isExerciseExcluded, isRecommendationCandidate, rankExercises, recommendationNotice } from '@/services/recommendation-service';
import type { CatalogExercise } from '@/types/exercise';
import type { UserProfile } from '@/types/profile';
import type { WorkoutConditions } from '@/types/training';
import { equipmentLabel, targetLabel } from '@/utils/labels';

interface WorkoutExerciseEligibilityInput {
  candidateExerciseId: string;
  profile: UserProfile;
  conditions?: WorkoutConditions;
}

export type WorkoutExercisePickerRequest = { profile: UserProfile; conditions?: WorkoutConditions } & (
  | { kind: 'add' }
  | { kind: 'replace'; originalExerciseId: string }
);

type Eligibility = { eligible: true; reason: string } | { eligible: false; reason: string };

/** 仅替换本次地点和可用器械，全局排除、动作回避和经验始终来自实时偏好。 */
export function workoutConditionsProfile(profile: UserProfile, conditions?: WorkoutConditions): UserProfile {
  return conditions ? { ...profile, location: conditions.location, availableEquipment: [...conditions.equipment] } : profile;
}

function checkAvailability(candidate: CatalogExercise, profile: UserProfile, facilities?: ExerciseFacilityAvailability): Eligibility | null {
  if (profile.excludedEquipment.includes(candidate.equipment)) {
    return { eligible: false, reason: `所需器械「${equipmentLabel(candidate.equipment)}」已排除。` };
  }
  if (candidate.movementPatterns.some((pattern) => profile.avoidedPatterns.includes(pattern))) {
    return { eligible: false, reason: '包含你设为回避的动作模式。' };
  }
  if (!profile.availableEquipment.includes(candidate.equipment)) {
    return { eligible: false, reason: `所需器械「${equipmentLabel(candidate.equipment)}」不在当前可用清单。` };
  }
  if (isCustomExerciseItem(candidate)) return null;
  if (!candidate.environment.includes(profile.location)) return { eligible: false, reason: '当前训练场地不适用。' };
  if (facilities?.unavailable?.length || profile.excludedEquipment.includes('leverage machine')) {
    const { required, missing } = checkExerciseFacilities(candidate, facilities);
    if (required.includes('leg-curl-machine') && profile.excludedEquipment.includes('leverage machine')) {
      return { eligible: false, reason: '原文要求腿弯举器械，该类器械已排除。' };
    }
    if (missing.length) return { eligible: false, reason: `本次缺少${missing.map((id) => exerciseFacilityLabels[id]).join('、')}。` };
  }
  return null;
}

/** 替换按本次实际动作核对主目标、训练类型和动作模式，再使用 B12 的场地器械资格。 */
export function workoutReplacementEligibility({ originalExerciseId, candidateExerciseId, profile: base, conditions, manual }: WorkoutExerciseEligibilityInput & {
  originalExerciseId: string;
  manual?: true;
}, catalog = exerciseCatalog()): Eligibility {
  const original = catalog.byId.get(originalExerciseId);
  const candidate = catalog.selectableById.get(candidateExerciseId);
  if (!original || !candidate) return { eligible: false, reason: '未找到原动作或候选动作。' };
  if (original.id === candidate.id) return { eligible: false, reason: '已经是本次训练的动作。' };
  const profile = workoutConditionsProfile(base, conditions);
  const facilities = conditions?.facilities;

  if (isCustomExerciseItem(original) || isCustomExerciseItem(candidate)) {
    if (!manual) return { eligible: false, reason: '请主动搜索并核对自定义替换动作。' };
    const originalMuscle = muscleVolumeTargets(original).primary;
    const candidateMuscle = muscleVolumeTargets(candidate).primary;
    const chestMuscles = ['upper-chest', 'mid-chest', 'lower-chest'];
    const broadChestMatch = (originalMuscle === 'pectoralis-major' && chestMuscles.includes(candidateMuscle ?? ''))
      || (candidateMuscle === 'pectoralis-major' && chestMuscles.includes(originalMuscle ?? ''));
    if (!originalMuscle || (originalMuscle !== candidateMuscle && !broadChestMatch)) {
      return { eligible: false, reason: '主要训练目标与原动作不同或无法核对。' };
    }
    if (candidate.exerciseType !== original.exerciseType
      || (!isCustomExerciseItem(original) && exercisePurpose(original) === 'mobility' && candidate.exerciseType !== 'mobility')
      || (!isCustomExerciseItem(candidate) && exercisePurpose(candidate) === 'mobility' && original.exerciseType !== 'mobility')) {
      return { eligible: false, reason: '训练类型与原动作不同。' };
    }
    return checkAvailability(candidate, profile, facilities) ?? { eligible: true, reason: [
      '主肌群和训练类型相符。自定义动作的场地及动作模式未核实，请自行确认。',
      !isCustomExerciseItem(candidate) && recommendationNotice(candidate, profile, facilities),
    ].filter(Boolean).join(' · ') };
  }

  const purpose = exercisePurpose(original);
  if (exercisePurpose(candidate) !== purpose || (purpose === 'resistance' && candidate.exerciseType !== original.exerciseType)) {
    return { eligible: false, reason: '训练类型与原动作不同。' };
  }
  if (candidate.target !== original.target) return { eligible: false, reason: '主要训练目标与原动作不同。' };

  const sharedPattern = original.movementPatterns.find((pattern) => pattern !== '其他' && candidate.movementPatterns.includes(pattern));
  if (!sharedPattern) return { eligible: false, reason: '没有可核对的一致动作模式。' };

  const unavailable = checkAvailability(candidate, profile, facilities);
  if (unavailable) return unavailable;
  const notice = recommendationNotice(candidate, profile, facilities);
  if (!manual && !isRecommendationCandidate(candidate, profile, facilities)) return { eligible: false, reason: notice || '当前条件下不适合作为自动替代。' };
  return { eligible: true, reason: [`同练${targetLabel(candidate.target)}`, sharedPattern, notice].filter(Boolean).join(' · ') };
}

/** 临时添加独立于原动作，仍遵守用户的场地、可用器械及回避偏好。 */
export function workoutAdditionEligibility({ candidateExerciseId, profile: base, conditions }: WorkoutExerciseEligibilityInput, catalog = exerciseCatalog()): Eligibility {
  const candidate = catalog.selectableById.get(candidateExerciseId);
  if (!candidate) return { eligible: false, reason: '未找到候选动作。' };
  const profile = workoutConditionsProfile(base, conditions);
  const unavailable = checkAvailability(candidate, profile, conditions?.facilities);
  if (unavailable) return unavailable;
  if (isCustomExerciseItem(candidate)) return { eligible: true, reason: `主要训练${candidate.muscleName}。场地及动作模式未核实，请自行确认。` };
  return { eligible: true, reason: [
    `主要训练${targetLabel(candidate.target)}`, recommendationNotice(candidate, profile, conditions?.facilities),
  ].filter(Boolean).join(' · ') };
}

/** 自由训练记录本次实际动作，仍遵守已设定的器械排除和动作回避。 */
export function freeWorkoutAdditionEligibility({ candidateExerciseId, profile }: WorkoutExerciseEligibilityInput, catalog = exerciseCatalog()): Eligibility {
  const candidate = catalog.selectableById.get(candidateExerciseId);
  if (!candidate) return { eligible: false, reason: '动作已归档或不可选，请重新选择。' };
  if (isExerciseExcluded(candidate, profile)) {
    return { eligible: false, reason: `「${candidate.chineseName}」命中已设定的器械排除或动作回避。` };
  }
  return { eligible: true, reason: checkAvailability(candidate, profile) ? '仅本次 · 超出器械或场地偏好' : '' };
}

export function findWorkoutExerciseCandidates(
  request: WorkoutExercisePickerRequest | { kind: 'free-add'; profile: UserProfile }, query: string, catalog = exerciseCatalog(),
) {
  const candidates: { exercise: CatalogExercise; reason: string }[] = [];
  let blockedMatch: { exercise: CatalogExercise; reason: string } | undefined;
  const manual = Boolean(query.trim());
  const conditions = request.kind === 'free-add' ? undefined : request.conditions;
  for (const exercise of filterExercises(catalog.selectable, query, emptyFilters)) {
    if (request.kind === 'replace' && !manual && isCustomExerciseItem(exercise)) continue;
    const params = { candidateExerciseId: exercise.id, profile: request.profile, ...(conditions ? { conditions } : {}) };
    const result = request.kind === 'replace'
      ? workoutReplacementEligibility({ ...params, originalExerciseId: request.originalExerciseId, ...(manual ? { manual: true } : {}) }, catalog)
      : request.kind === 'free-add' ? freeWorkoutAdditionEligibility(params, catalog) : workoutAdditionEligibility(params, catalog);
    if (result.eligible) candidates.push({ exercise, reason: result.reason });
    else blockedMatch ??= { exercise, reason: result.reason };
  }
  if (request.kind !== 'replace' || manual) return { candidates, blockedMatch };
  const builtIns = candidates.flatMap(({ exercise }) => isCustomExerciseItem(exercise) ? [] : [exercise]);
  const reasons = new Map(candidates.map(({ exercise, reason }) => [exercise.id, reason]));
  const profile = workoutConditionsProfile(request.profile, conditions);
  return { candidates: rankExercises(builtIns, profile.goal, profile, builtIns.length, conditions?.facilities)
    .map(({ exercise }) => ({ exercise, reason: reasons.get(exercise.id)! })), blockedMatch };
}
