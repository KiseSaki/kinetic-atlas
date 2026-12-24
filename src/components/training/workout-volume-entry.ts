import type { WorkoutVolumeTarget } from '@/services/workout-log-revision-service';

type Param = string | readonly string[];
type VolumeRoute = { id: Param; exerciseKey?: Param; setId?: Param; field?: Param; side?: Param };

/** 普通明细不携带定位参数。残缺、重复或未知的参数不可退回首组或默认侧。 */
export function workoutVolumeEntry({ id, exerciseKey, setId, field, side }: VolumeRoute): WorkoutVolumeTarget | null | undefined {
  if ([exerciseKey, setId, field, side].every((value) => value === undefined)) return undefined;
  if (typeof id !== 'string' || !id.trim() || typeof exerciseKey !== 'string' || !exerciseKey.trim()
    || typeof setId !== 'string' || !setId.trim() || (field !== 'weightKg' && field !== 'reps')
    || (side !== undefined && side !== 'left' && side !== 'right')) return null;
  return { logId: id, exerciseKey, setId, field, ...(side ? { side } : {}) };
}
