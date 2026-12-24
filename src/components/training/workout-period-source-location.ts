import type { WorkoutLogRevisionView } from '@/services/workout-log-revision-service';
import type { WorkoutPeriodSource } from '@/services/workout-period-service';
import type { WorkoutExerciseResult, WorkoutLog } from '@/types/training';

type SourceLocation =
  | { status: 'unavailable'; reason: string }
  | { status: 'ready'; log: WorkoutLog; row?: WorkoutExerciseResult; position?: { exerciseNumber: number; setNumber?: number; setId?: string } };

/** 只用当前生效的同一版本定位。遇到可替换身份或重复项目，保留报告，不猜测去向。 */
export function locateWorkoutPeriodSource(source: WorkoutPeriodSource, view: WorkoutLogRevisionView | undefined): SourceLocation {
  const unavailable = (reason: string): SourceLocation => ({ status: 'unavailable', reason });
  if (source.canOpenLog === false || view?.duplicateLogId) return unavailable('记录标识重复，无法唯一定位');
  const log = view?.effective;
  if (!view || !log || log.id !== source.logId || view.headId !== source.headId || log.localDate !== source.localDate) {
    return unavailable('来源已变化，请返回复盘重新核对');
  }
  if (!source.exerciseInstanceId && !source.exerciseId && !source.setId) return { status: 'ready', log };

  const rows = log.exercises.filter((row) => (!source.exerciseInstanceId || source.exerciseInstanceId === row.exerciseInstanceId)
    && (!source.exerciseId || source.exerciseId === row.exerciseId)
    && (!source.setId || row.sets?.some(({ id }) => id === source.setId)));
  const row = rows[0];
  if (!row || rows.length !== 1) return unavailable(source.setId ? '无法唯一定位原训练组' : '无法唯一定位原动作');
  const exerciseNumber = log.exercises.indexOf(row) + 1;
  if (!source.setId) return { status: 'ready', log, row, position: { exerciseNumber } };

  const sets = row.sets?.filter(({ id }) => id === source.setId);
  if (sets?.length !== 1 || !row.sets) return unavailable('无法唯一定位原训练组');
  return { status: 'ready', log, row, position: { exerciseNumber, setNumber: row.sets.indexOf(sets[0]!) + 1, setId: source.setId } };
}
