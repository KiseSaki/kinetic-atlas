import { workoutLogEditableRows } from '@/services/workout-log-revision-service';
import type { WorkoutExerciseResult, WorkoutLog, WorkoutLogRevisionEntry, WorkoutSetDraft } from '@/types/training';

interface LogEntry {
  log: WorkoutLog;
  side: '远端' | '本地';
}

function repeatedSetIds(sets: readonly WorkoutSetDraft[] = []) {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { id } of sets) {
    if (seen.has(id)) repeated.add(id);
    seen.add(id);
  }
  return repeated;
}

/** 按原行和原组位置修复旧标识，同一份记录在不同端得到相同结果。 */
export function repairLegacyWorkoutLogSetIds(logs: readonly WorkoutLog[], revisions: readonly WorkoutLogRevisionEntry[]) {
  const newTargets = new Set<string>();
  const workoutLogs = logs.map((log) => {
    if (log.source === 'manual') return log;
    const repeated = new Map<WorkoutExerciseResult, Set<string>>();
    for (const exercise of log.exercises) {
      if (exercise.setModel !== undefined) continue;
      const ids = repeatedSetIds(exercise.sets);
      if (ids.size) repeated.set(exercise, ids);
    }
    if (!repeated.size) return log;

    const reserved = new Set(log.exercises.flatMap(({ sets }) => sets?.map(({ id }) => id) ?? []));
    const generated = new Set<string>();
    const exercises = log.exercises.map((exercise, rowIndex) => {
      const ids = repeated.get(exercise);
      if (!ids) return exercise;
      const sets = exercise.sets!.map((set, setIndex) => {
        if (!ids.has(set.id)) return set;
        // 每个重名组都换标识，原先无法定位的旧修订仍无法命中旧标识。
        const base = `legacy-set:${rowIndex + 1}:${setIndex + 1}:${set.id}`;
        let id = base;
        let suffix = 0;
        while (reserved.has(id)) id = `${base}:${++suffix}`;
        reserved.add(id);
        generated.add(id);
        return { ...set, id };
      });
      return { ...exercise, sets };
    });
    const repaired = { ...log, exercises };
    if (revisions.length) {
      for (const { exerciseKey, sets } of workoutLogEditableRows(repaired)) {
        for (const { setId } of sets) {
          if (generated.has(setId)) newTargets.add(JSON.stringify([log.id, exerciseKey, setId]));
        }
      }
    }
    return repaired;
  });

  // 修订只和同一来源的原件配对，以免隔离另一端在修复后合法保存的更正。
  const workoutLogRevisions = revisions.map((revision): WorkoutLogRevisionEntry => {
    if ('kind' in revision || !revision.changes.sets?.some(({ exerciseKey, setId }) =>
      newTargets.has(JSON.stringify([revision.logId, exerciseKey, setId])))) return revision;
    return { kind: 'quarantined', reason: 'invalid-patch', id: revision.id, logId: revision.logId };
  });
  return { workoutLogs, workoutLogRevisions };
}

export function comparableWorkoutLog(log: WorkoutLog): string {
  return JSON.stringify({ ...log, id: '' }, (_key, value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)));
  });
}

function describeEntry({ log, side }: LogEntry) {
  if (log.source === 'manual') return `${side}「补录训练」${log.localDate}（录入 ${log.recordedAt}）`;
  return `${side}「${log.source === 'plan' ? log.sessionNameSnapshot : '自由训练'}」${log.completedAt}`;
}

export function workoutEventKey(log: WorkoutLog): string | undefined {
  if (log.source === 'manual') return `manual:${log.entryId}`;
  return log.sourceDraftId ? `draft:${log.sourceDraftId}` : undefined;
}

/** 保留原始历史的身份，避免相同来源重复计入或在去重时断开修订引用。 */
export function mergeOriginalWorkoutLogs(
  remote: readonly WorkoutLog[], local: readonly WorkoutLog[], revisions: readonly WorkoutLogRevisionEntry[],
): WorkoutLog[] {
  const referencedLogIds = new Set(revisions.flatMap((entry) => 'kind' in entry ? [] : [entry.logId]));
  const byId = new Map<string, LogEntry>();
  const byEvent = new Map<string, LogEntry>();
  const incoming = remote.map((log): LogEntry => ({ log, side: '远端' }));
  const saved = local.map((log): LogEntry => ({ log, side: '本地' }));
  for (const entry of [...incoming, ...saved]) {
    const { log } = entry;
    const previous = byId.get(log.id);
    if (previous && comparableWorkoutLog(previous.log) !== comparableWorkoutLog(log)) {
      throw new Error(`同一日志 ID 对应不同原始记录（${describeEntry(previous)}、${describeEntry(entry)}）。请核对两份备份。`);
    }
    byId.set(log.id, entry);
    const eventKey = workoutEventKey(log);
    if (!eventKey) continue;
    const fromEvent = byEvent.get(eventKey);
    if (fromEvent && fromEvent.log.id !== log.id) {
      const eventName = log.source === 'manual' ? '补录事件' : '训练草稿';
      if (comparableWorkoutLog(fromEvent.log) !== comparableWorkoutLog(log)) {
        throw new Error(`同一${eventName}对应不同打卡记录（${describeEntry(fromEvent)}、${describeEntry(entry)}）。请先选择保留策略。`);
      }
      if (referencedLogIds.has(fromEvent.log.id)) {
        if (referencedLogIds.has(log.id)) {
          throw new Error(`同一${eventName}对应两个已被更正引用的日志 ID，无法自动合并。请核对两份备份。`);
        }
        continue;
      }
      if (entry.side === '远端' && !referencedLogIds.has(log.id)) continue;
    }
    byEvent.set(eventKey, entry);
  }
  return [...byId.values()].map(({ log }) => log).filter((log) => {
    const eventKey = workoutEventKey(log);
    return !eventKey || byEvent.get(eventKey)?.log.id === log.id;
  });
}
