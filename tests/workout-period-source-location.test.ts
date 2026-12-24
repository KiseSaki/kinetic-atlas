import { describe, expect, it } from 'vitest';
import { locateWorkoutPeriodSource } from '@/components/training/workout-period-source-location';
import { resolveWorkoutLogHistory } from '@/services/workout-log-revision-service';
import type { WorkoutPeriodSource } from '@/services/workout-period-service';
import { makePartialWorkoutLog } from './fixtures/correctness-baseline';

const original = makePartialWorkoutLog();
const row = original.exercises[0]!;
const first = { ...row, exerciseInstanceId: 'first' };
const second = { ...row, exerciseInstanceId: 'second', sets: row.sets!.map((set) => ({ ...set, id: `second-${set.id}` })) };
const log = { ...original, exercises: [first, second] };
const source: WorkoutPeriodSource = { logId: log.id, localDate: log.localDate, headId: null };
const resolved = resolveWorkoutLogHistory([log], []);
const view = resolved.byLog.get(log.id)!;

describe('周月复盘到原场次、动作和训练组的来源定位', () => {
  it('同日两场靠场次标识区分，同名动作和训练组按原位置定位', () => {
    const later = { ...log, id: 'same-date-later' };
    const history = resolveWorkoutLogHistory([log, later], []);
    expect(locateWorkoutPeriodSource(source, history.byLog.get(later.id)).status).toBe('unavailable');
    expect(locateWorkoutPeriodSource({ ...source, logId: later.id }, history.byLog.get(later.id))).toMatchObject({ status: 'ready', log: { id: later.id } });
    expect(locateWorkoutPeriodSource({ ...source, exerciseId: row.exerciseId }, view).status).toBe('unavailable');
    expect(locateWorkoutPeriodSource({ ...source, exerciseId: row.exerciseId, exerciseInstanceId: second.exerciseInstanceId }, view))
      .toMatchObject({ status: 'ready', position: { exerciseNumber: 2 } });
    const setId = second.sets[1]!.id;
    expect(locateWorkoutPeriodSource({ ...source, exerciseId: row.exerciseId, setId }, view))
      .toMatchObject({ status: 'ready', position: { exerciseNumber: 2, setNumber: 2, setId } });
  });

  it('来源版本、日期、重复标识或待定位的组有变化时拒绝旧定位', () => {
    expect(locateWorkoutPeriodSource(source, { ...view, headId: 'new-correction' }).status).toBe('unavailable');
    expect(locateWorkoutPeriodSource(source, { ...view, effective: { ...log, localDate: '2026-08-06' } }).status).toBe('unavailable');
    expect(locateWorkoutPeriodSource(source, { ...view, duplicateLogId: true }).status).toBe('unavailable');
    expect(locateWorkoutPeriodSource({ ...source, exerciseInstanceId: first.exerciseInstanceId, setId: second.sets[1]!.id }, view).status).toBe('unavailable');
    const [firstSet, ...rest] = second.sets;
    expect(locateWorkoutPeriodSource({ ...source, setId: firstSet!.id }, { ...view, effective: {
      ...log, exercises: [first, { ...second, sets: [firstSet!, firstSet!, ...rest] }],
    } }).status).toBe('unavailable');
  });
});
