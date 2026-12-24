import { exerciseFacilityLabels, type ExerciseFacility } from '@/services/exercise-facility-service';
import type { WorkoutConditions } from '@/types/training';
import { equipmentLabel } from '@/utils/labels';

export const locationLabels = { gym: '健身房', home: '居家', outdoor: '户外' };
export const facilityKeys = Object.keys(exerciseFacilityLabels) as ExerciseFacility[];
export const facilityLabels = { available: '有', unavailable: '没有', unknown: '未确认' };

export function facilityState({ facilities }: WorkoutConditions, key: ExerciseFacility) {
  if (facilities.available?.includes(key)) return 'available';
  if (facilities.unavailable?.includes(key)) return 'unavailable';
  return 'unknown';
}

export function conditionSummary({ location, equipment, facilities }: WorkoutConditions) {
  const gear = equipment.length > 2 ? `${equipment.length} 种器械` : equipment.map(equipmentLabel).join('、') || '未选器械';
  const missing = facilities.unavailable ?? [];
  const present = facilities.available ?? [];
  const detail = missing.length ? `无${exerciseFacilityLabels[missing[0]!]}${missing.length > 1 ? `等 ${missing.length} 项` : ''}`
    : present.length ? `有${exerciseFacilityLabels[present[0]!]}${present.length > 1 ? `等 ${present.length} 项` : ''}` : '设施未确认';
  return [locationLabels[location], gear, detail].join(' · ');
}

export function conditionChanges(previous: WorkoutConditions, next: WorkoutConditions, today = false) {
  const changes: string[] = [];
  if (previous.location !== next.location) changes.push(`${locationLabels[previous.location]} → ${locationLabels[next.location]}`);
  const removed = previous.equipment.filter((value) => !next.equipment.includes(value));
  const added = next.equipment.filter((value) => !previous.equipment.includes(value));
  if (removed.length) changes.push(`${today ? '今天无' : '移除'}${removed.map(equipmentLabel).join('、')}`);
  if (added.length) changes.push(`新增${added.map(equipmentLabel).join('、')}`);
  for (const facility of facilityKeys) {
    const from = facilityState(previous, facility);
    const to = facilityState(next, facility);
    if (from === to) continue;
    const name = exerciseFacilityLabels[facility];
    changes.push(today && to !== 'unknown' ? `今天${to === 'available' ? '有' : '无'}${name}`
      : `${name} ${facilityLabels[from]} → ${facilityLabels[to]}`);
  }
  return changes;
}

export function trainingMinutes(input: string) {
  const text = input.trim();
  const value = Number(text);
  return /^\d+$/.test(text) && value >= 1 && value <= 240 ? value : undefined;
}
