import { describe, expect, it } from 'vitest';
import { resolveWorkoutLogHistory } from '@/services/workout-log-revision-service';
import { latestWorkoutOutcome, workoutOutcomeHighlights, workoutPersonalRecordKey } from '@/services/workout-outcome-service';
import { summarizeWorkoutLogWithVolumeCoverage } from '@/services/training-cycle-service';
import { workoutSummary } from '@/services/workout-summary-service';
import type { FreeWorkoutLog, ManualWorkoutLog } from '@/types/training';

function freeLog(id: string, localDate: string, weightKg: number): FreeWorkoutLog {
  const time = `${localDate}T12:30:00.000Z`;
  return {
    id, source: 'free', sourceDraftId: `draft-${id}`, localDate, startedAt: `${localDate}T12:00:00.000Z`, completedAt: time,
    exercises: [{
      exerciseId: '0025', exerciseInstanceId: 'press', chineseNameSnapshot: '杠铃卧推', englishNameSnapshot: 'barbell bench press',
      source: { kind: 'temporary' }, completed: true, setModel: 'confirmed',
      sets: [{ id: 'group', type: 'working', weightKg, reps: 8, confirmedAt: time }],
    }],
  };
}

describe('首页训练成果', () => {
  it('空历史没有成果，第一次自由训练的基线不会当成新纪录', () => {
    expect(latestWorkoutOutcome([])).toBeUndefined();
    const first = freeLog('first', '2024-06-03', 60);
    const logs = [first];
    expect(latestWorkoutOutcome(logs)).toMatchObject({ log: first, firstExerciseName: '杠铃卧推', effectiveSets: 1, volumeKg: 480 });
    expect(workoutOutcomeHighlights(logs).highlights.some(({ record }) => record.kind === 'record')).toBe(false);
  });

  it('旧记录缺组数与明确为零分开，混合时只累计已知计时组，整场时长及休息不算成绩', () => {
    const log = freeLog('timer', '2024-06-03', 60);
    log.restSeconds = 90;
    const row = log.exercises[0]!;
    const legacy = { exerciseId: 'old', englishNameSnapshot: 'Old', chineseNameSnapshot: '旧动作', completed: true };
    log.exercises = [legacy];
    expect(latestWorkoutOutcome([log])).toMatchObject({ groupCountsKnown: false, hasKnownGroupCount: false, timedSeconds: 0 });
    expect(latestWorkoutOutcome([{ ...log, exercises: [{ ...legacy, actualSets: 0 }] }])).toMatchObject({
      effectiveSets: 0, groupCountsKnown: true, hasKnownGroupCount: true,
    });
    log.exercises.push({ ...row, sets: [
      { id: 'timer', type: 'timed', durationSeconds: 45, confirmedAt: log.completedAt },
      { id: 'unconfirmed', type: 'timed', durationSeconds: 150 },
      { id: 'warm', type: 'warmup', reps: 10, weightKg: 20, confirmedAt: log.completedAt },
    ] });
    expect(summarizeWorkoutLogWithVolumeCoverage(log)).toMatchObject({
      totalSets: 0, groupCountsKnown: false, hasKnownGroupCount: true, timedSeconds: 45, totalVolumeKg: null, volumeComplete: false,
    });
    expect(latestWorkoutOutcome([log])).toMatchObject({ effectiveSets: 0, groupCountsKnown: false, hasKnownGroupCount: true, timedSeconds: 45 });
  });

  it('补录按训练日排序，历史更正后摘要与精确纪录一起重新投影', () => {
    const free = freeLog('free', '2024-06-04', 60);
    const manual: ManualWorkoutLog = {
      id: 'manual-older', source: 'manual', entryId: 'older', localDate: '2024-06-03', recordedAt: '2024-06-20T06:00:00Z',
      exercises: [{
        ...free.exercises[0]!, setModel: 'manual', sets: [{ id: 'manual-set', type: 'working', weightKg: 50, reps: 8 }],
      }],
    };
    const initial = resolveWorkoutLogHistory([manual, free], []).logs;
    expect(latestWorkoutOutcome(initial)?.log.id).toBe(free.id);
    expect(workoutOutcomeHighlights(initial).highlights[0]?.session.logId).toBe(free.id);

    const edited = resolveWorkoutLogHistory([manual, free], [{
      id: 'correction', logId: manual.id, createdAt: '2024-06-21T00:00:00Z', parentId: null,
      changes: { localDate: '2024-06-05', sets: [{ exerciseKey: 'instance:press', setId: 'manual-set', weightKg: 62.5 }] },
    }]).logs;
    expect(latestWorkoutOutcome(edited)).toMatchObject({ log: { id: manual.id, localDate: '2024-06-05' }, volumeKg: 500 });
    const highlights = workoutOutcomeHighlights(edited).highlights;
    expect(highlights[0]).toMatchObject({ session: { logId: manual.id }, record: { kind: 'record', metric: 'weight', value: 62.5 } });
    const anchor = workoutPersonalRecordKey(highlights[0]!.session.logId, highlights[0]!.record);
    expect(workoutSummary(edited, manual.id)?.records.filter((record) => workoutPersonalRecordKey(manual.id, record) === anchor)).toEqual([highlights[0]!.record]);
    expect(workoutPersonalRecordKey(highlights[1]!.session.logId, highlights[1]!.record)).not.toBe(anchor);
    expect(workoutOutcomeHighlights(edited).highlights).toBe(highlights);
  });
});
