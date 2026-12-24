import { calendarOpeningDate, parseLocalDateKey, toLocalDateKey } from '@/services/calendar-service';
import { newestWorkoutLogs, readRecordedExercise, validateWorkoutSetForConfirmation, type RecordedVolumeGap } from '@/services/training-cycle-service';
import { isWorkoutSetEffort, sameWorkoutSetEffort } from '@/services/workout-set-effort';
import type { WorkoutExerciseResult, WorkoutLog, WorkoutLogChanges, WorkoutLogRevision, WorkoutLogRevisionEntry, WorkoutLogSetCorrection, WorkoutLogSummaryCorrection, WorkoutSetDraft, WorkoutSetSide } from '@/types/training';

export type WorkoutLogRevisionRequest =
  | { kind: 'edit'; logId: string; expectedHeadId: string | null; changes: WorkoutLogChanges }
  | { kind: 'undo'; logId: string; expectedHeadId: string }
  | { kind: 'resolve'; logId: string; expectedHeads: string[]; chooseRevisionId: string | null };

export type WorkoutLogRevisionIssue = 'invalid-shape' | 'duplicate-id' | 'missing-source' | 'missing-parent' | 'cycle' | 'invalid-patch' | 'invalid-resolution';

export interface WorkoutLogRevisionDiagnostic {
  revisionId: string;
  logId?: string;
  reason: WorkoutLogRevisionIssue;
}

export interface WorkoutLogRevisionBranch {
  revisionId: string;
  createdAt: string;
  log: WorkoutLog;
}

export interface WorkoutLogRevisionView {
  original: WorkoutLog;
  effective: WorkoutLog;
  duplicateLogId?: true;
  headId: string | null;
  head?: WorkoutLogRevision;
  parent?: WorkoutLog;
  branches: WorkoutLogRevisionBranch[];
  diagnostics: WorkoutLogRevisionDiagnostic[];
}

export interface WorkoutLogHistory {
  logs: WorkoutLog[];
  byLog: ReadonlyMap<string, WorkoutLogRevisionView>;
  diagnostics: WorkoutLogRevisionDiagnostic[];
}

export type WorkoutLogRevisionPreview =
  | { status: 'ready'; before: WorkoutLog; after: WorkoutLog; changes: WorkoutLogChanges }
  | { status: 'blocked'; message: string };

export type WorkoutLogRevisionSaveResult = { status: 'saved'; revisionId: string } | { status: 'blocked'; message: string };

const compareId = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;
// 生效列表按场次 ID 去重，重复来源只标识本次投影，不能影响原件或另一次查询。
const duplicateLogProjections = new WeakSet<WorkoutLog>();

function asObject(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function onlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

function optionalNumber(value: unknown): value is number | null | undefined {
  return value === undefined || value === null || typeof value === 'number' && Number.isFinite(value);
}

function validDay(value: unknown): value is string {
  return typeof value === 'string' && Boolean(calendarOpeningDate(value, ''));
}

function parseSummaryCorrection(value: unknown): WorkoutLogSummaryCorrection | undefined {
  const row = asObject(value);
  if (!row || !nonEmpty(row.exerciseKey) || !optionalNumber(row.weightKg) || !optionalNumber(row.reps)) return undefined;
  return { exerciseKey: row.exerciseKey, ...(row.weightKg === undefined ? {} : { weightKg: row.weightKg }), ...(row.reps === undefined ? {} : { reps: row.reps }) };
}

function parseSetCorrection(value: unknown): WorkoutLogSetCorrection | undefined {
  const row = asObject(value);
  const summary = parseSummaryCorrection(value);
  const effort = row?.effort;
  const side = row?.side;
  if (!row || !summary || !nonEmpty(row.setId) || !optionalNumber(row.durationSeconds)
    || (effort != null && !isWorkoutSetEffort(effort))
    || (side !== undefined && ((side !== 'left' && side !== 'right') || row.durationSeconds !== undefined || effort !== undefined))
    || !onlyKeys(row, ['exerciseKey', 'setId', 'side', 'weightKg', 'reps', 'durationSeconds', 'effort'])) return undefined;
  return { ...summary, setId: row.setId, ...(side === undefined ? {} : { side }),
    ...(row.durationSeconds === undefined ? {} : { durationSeconds: row.durationSeconds }),
    ...(effort === undefined ? {} : { effort: effort === null ? null : { unit: effort.unit, value: effort.value } }),
  };
}

function parseChanges(value: unknown): WorkoutLogChanges | undefined {
  const fields = asObject(value);
  if (!fields || !onlyKeys(fields, ['localDate', 'effectiveCompletedAt', 'sets', 'summaries']) || (fields.localDate !== undefined && !validDay(fields.localDate))) return undefined;
  const { effectiveCompletedAt } = fields;
  if (effectiveCompletedAt !== undefined && (!nonEmpty(effectiveCompletedAt) || !fields.localDate
    || effectiveCompletedAt.slice(0, 10) !== fields.localDate
    || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{3})?(?:Z|[+-]\d\d:[0-5]\d)$/.test(effectiveCompletedAt)
    || !Number.isFinite(Date.parse(effectiveCompletedAt)))) return undefined;
  const sets: WorkoutLogSetCorrection[] = [];
  const summaries: WorkoutLogSummaryCorrection[] = [];
  if (fields.sets !== undefined) {
    if (!Array.isArray(fields.sets)) return undefined;
    for (const row of fields.sets) {
      const set = parseSetCorrection(row);
      if (!set) return undefined;
      sets.push(set);
    }
    sets.sort((left, right) => compareId(left.exerciseKey, right.exerciseKey) || compareId(left.setId, right.setId)
      || compareId(left.side ?? '', right.side ?? ''));
  }
  if (fields.summaries !== undefined) {
    if (!Array.isArray(fields.summaries)) return undefined;
    for (const row of fields.summaries) {
      const raw = asObject(row);
      const summary = parseSummaryCorrection(row);
      if (!raw || !summary || !onlyKeys(raw, ['exerciseKey', 'weightKg', 'reps'])) return undefined;
      summaries.push(summary);
    }
    summaries.sort((left, right) => compareId(left.exerciseKey, right.exerciseKey));
  }
  return { ...(fields.localDate === undefined ? {} : { localDate: fields.localDate }), ...(effectiveCompletedAt === undefined ? {} : { effectiveCompletedAt }),
    ...(sets.length ? { sets } : {}), ...(summaries.length ? { summaries } : {}) };
}

function parseRevision(raw: Record<string, unknown>): WorkoutLogRevision | undefined {
  const { id, logId, parentId, createdAt, resolves, undoes } = raw;
  if (!nonEmpty(id) || !nonEmpty(logId) || (parentId !== null && !nonEmpty(parentId))
    || !nonEmpty(createdAt) || !Number.isFinite(Date.parse(createdAt)) || (undoes !== undefined && !nonEmpty(undoes))
    || !onlyKeys(raw, ['id', 'logId', 'parentId', 'createdAt', 'changes', 'resolves', 'undoes'])) return undefined;
  const changes = parseChanges(raw.changes);
  if (!changes || (resolves !== undefined && (!Array.isArray(resolves) || !resolves.every(nonEmpty)))) return undefined;
  return { id, logId, parentId, createdAt: new Date(createdAt).toISOString(), changes,
    ...(resolves === undefined ? {} : { resolves: [...resolves].sort() }), ...(undoes === undefined ? {} : { undoes }) };
}

/** 读取修订时只保留允许字段。结构异常保留隔离诊断，无需丢弃正常训练数据。 */
export function parseWorkoutLogRevisions(value: unknown): WorkoutLogRevisionEntry[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('训练记录修订列表格式无效。');
  const parsedEntries = value.map((entry, index): WorkoutLogRevisionEntry => {
    const raw = asObject(entry);
    const parsed = raw && parseRevision(raw);
    if (parsed) return parsed;
    return {
      kind: 'quarantined', reason: raw?.kind === 'quarantined' && raw.reason === 'invalid-patch' ? 'invalid-patch' : 'invalid-shape',
      id: nonEmpty(raw?.id) ? raw.id : `quarantined-${index}`,
      ...(nonEmpty(raw?.logId) ? { logId: raw.logId } : {}),
    };
  });
  return [...new Map(parsedEntries.map((entry) => [JSON.stringify(entry), entry])).values()];
}

/** 同 ID 同内容去重，不覆盖具有相同 ID 的不同版本。 */
export function mergeWorkoutLogRevisions(...collections: readonly (readonly WorkoutLogRevisionEntry[])[]): WorkoutLogRevisionEntry[] {
  const entries = new Map<string, WorkoutLogRevisionEntry>();
  for (const collection of collections) {
    for (const entry of parseWorkoutLogRevisions(collection)) entries.set(JSON.stringify(entry), entry);
  }
  return [...entries.entries()].sort(([left], [right]) => compareId(left, right)).map(([, entry]) => entry);
}

interface EditableRow {
  exerciseKey: string;
  exercise: WorkoutExerciseResult;
  sets: { setId: string; set: WorkoutSetDraft }[];
  canEditSummary: boolean;
}

function logExerciseKey(exercise: WorkoutExerciseResult): string | undefined {
  if (nonEmpty(exercise.exerciseInstanceId)) return `instance:${exercise.exerciseInstanceId}`;
  return nonEmpty(exercise.planExerciseId) ? `plan:${exercise.planExerciseId}` : undefined;
}

/** 统一按原动作和原组的唯一身份核对，缺项仍保留无法编辑的实做证据。 */
function recordedLogRows(log: WorkoutLog, collectGaps = false) {
  const byKey = new Map<string, WorkoutExerciseResult | null>();
  for (const exercise of log.exercises) {
    const key = logExerciseKey(exercise);
    if (key) byKey.set(key, byKey.has(key) ? null : exercise);
  }
  return log.exercises.flatMap((exercise, index) => {
    const gaps = new Map<WorkoutSetDraft, Omit<RecordedVolumeGap, 'set'>[]>();
    const recorded = readRecordedExercise(exercise, collectGaps ? ({ set, ...gap }) => {
      const list = gaps.get(set) ?? [];
      list.push(gap);
      gaps.set(set, list);
    } : undefined);
    if (!recorded) return [];
    const exerciseKey = logExerciseKey(exercise);
    let editable: EditableRow | undefined;
    if (exerciseKey && byKey.get(exerciseKey) === exercise) {
      const counts = new Map<string, number>();
      for (const set of exercise.sets ?? []) counts.set(set.id, (counts.get(set.id) ?? 0) + 1);
      editable = {
        exerciseKey, exercise, canEditSummary: recorded.sets.length === 0 && exercise.setModel !== 'confirmed',
        sets: recorded.sets.flatMap((set) => counts.get(set.id) === 1 && nonEmpty(set.id) ? [{ setId: set.id, set }] : []),
      };
    }
    return [{ exercise, exerciseNumber: index + 1, editable, gaps, legacy: !recorded.sets.length }];
  });
}

export function workoutLogEditableRows(log: WorkoutLog): EditableRow[] {
  return recordedLogRows(log).flatMap(({ editable }) => editable ? [editable] : []);
}

export interface WorkoutVolumeTarget {
  logId: string;
  exerciseKey: string;
  setId: string;
  field: RecordedVolumeGap['field'];
  side?: WorkoutSetSide;
}

export interface WorkoutVolumeGap {
  key: string;
  logId: string;
  canOpenLog?: false;
  localDate: string;
  sessionLabel: string;
  exerciseName: string;
  exerciseNumber: number;
  kind: 'field' | 'legacy';
  setNumber?: number;
  field?: RecordedVolumeGap['field'];
  side?: WorkoutSetSide;
  reps?: number;
  weightKg?: number;
  target?: WorkoutVolumeTarget;
  reason?: string;
}

export interface WorkoutVolumeGaps {
  items: WorkoutVolumeGap[];
  fieldCount: number;
  groupCount: number;
  legacyCount: number;
}

export function workoutSessionLabel(log: WorkoutLog, sameDay: readonly WorkoutLog[]) {
  const title = log.source === 'manual' ? '补录训练' : log.source === 'free' ? '自由训练'
    : log.sessionNameSnapshot.trim() || '第 ' + (log.sessionOrderSnapshot + 1) + ' 练';
  const labels = [title];
  const timed = sameDay.filter((item) => item.source !== 'manual' && Number.isFinite(Date.parse(item.completedAt)));
  const timedIndex = timed.indexOf(log);
  if (log.source !== 'manual' && timedIndex >= 0) {
    const completed = new Date(log.completedAt);
    const time = [completed.getHours(), completed.getMinutes()].map((value) => String(value).padStart(2, '0')).join(':');
    labels.push('完成 ' + time);
    // 查询按完成时刻倒排。编号按全日已知时刻正排，补齐缺项或稍后新增一场都不改变先前场次。
    if (timed.length > 1) labels.push('当日第 ' + (timed.length - timedIndex) + ' 场');
  } else {
    if (log.source !== 'manual') labels.push('时刻未记录');
    const untimed = sameDay.slice(timed.length).filter((item) => item.source === log.source);
    if (untimed.length > 1) labels.push('编号 ' + (untimed.indexOf(log) + 1));
  }
  return labels.join(' · ');
}

/** 仅查询所选范围。完整生效日志用于同日场次消歧，不带入范围外的缺项。 */
export function workoutVolumeGaps(
  logs: readonly WorkoutLog[], allLogs: readonly WorkoutLog[] = logs,
  filter?: { exerciseId?: string; field?: RecordedVolumeGap['field'] },
): WorkoutVolumeGaps {
  const result: WorkoutVolumeGaps = { items: [], fieldCount: 0, groupCount: 0, legacyCount: 0 };
  if (!logs.length) return result;
  const selected = new Set(logs);
  const days = new Map(logs.map(({ localDate }) => [localDate, [] as WorkoutLog[]]));
  const byId = new Map<string, WorkoutLog | null>();
  const candidates: WorkoutLog[] = [];
  for (const log of new Set([...allLogs, ...logs])) {
    byId.set(log.id, byId.has(log.id) ? null : log);
    if (days.has(log.localDate)) candidates.push(log);
  }
  const ordered = newestWorkoutLogs(candidates);
  for (const log of ordered) days.get(log.localDate)!.push(log);
  const fields = new Set<string>();
  const groups = new Set<string>();
  for (const log of ordered) {
    if (!selected.has(log)) continue;
    const { id: logId, localDate } = log;
    const sameDay = days.get(localDate)!;
    const sessionLabel = workoutSessionLabel(log, sameDay);
    const uniqueLog = nonEmpty(logId) && byId.get(logId) === log && !duplicateLogProjections.has(log);
    for (const { exercise, exerciseNumber, editable, gaps, legacy } of recordedLogRows(log, true)) {
      if (filter?.exerciseId !== undefined && exercise.exerciseId !== filter.exerciseId) continue;
      if (!legacy && !gaps.size) continue;
      const exerciseName = exercise.chineseNameSnapshot?.trim() || exercise.englishNameSnapshot?.trim() || exercise.exerciseId;
      const base = { logId, localDate, sessionLabel, exerciseNumber, exerciseName, ...(!uniqueLog ? { canOpenLog: false as const } : {}) };
      // 数组位置只供展示，不能作为更正定位凭据。
      const displayKey = [logId, localDate, uniqueLog ? null : sameDay.indexOf(log), exerciseNumber];
      if (legacy) {
        result.items.push({ ...base, kind: 'legacy', key: JSON.stringify(displayKey), reason: '旧记录没有逐组数据' });
        result.legacyCount++;
        continue;
      }
      const editableSets = new Set(editable?.sets.map(({ set }) => set));
      for (const [index, set] of (exercise.sets ?? []).entries()) {
        const missing = gaps.get(set);
        if (!missing) continue;
        const setNumber = index + 1;
        const locator = uniqueLog && editable && editableSets.has(set) ? { logId, exerciseKey: editable.exerciseKey, setId: set.id } : undefined;
        const group = locator ? [logId, locator.exerciseKey, locator.setId] : [...displayKey, setNumber];
        for (const gap of missing) {
          if (filter?.field && gap.field !== filter.field) continue;
          const key = JSON.stringify([...group, gap.side, gap.field]);
          if (fields.has(key)) continue;
          fields.add(key);
          groups.add(JSON.stringify(group));
          const target = locator ? { ...locator, field: gap.field, ...(gap.side ? { side: gap.side } : {}) } : undefined;
          result.items.push({
            ...base, ...gap, key, kind: 'field', setNumber,
            ...(target ? { target } : { reason: '记录标识缺失或重复，无法唯一定位更正。' }),
          });
        }
      }
    }
  }
  return { ...result, fieldCount: fields.size, groupCount: groups.size };
}

/** 从当前生效记录重新核实定位，冲突及写盘中的数据不能直接进入编辑。 */
export function resolveWorkoutVolumeTarget(
  view: WorkoutLogRevisionView | undefined, target: WorkoutVolumeTarget, pending = false, allLogs?: readonly WorkoutLog[],
) {
  const blocked = (message: string) => ({ status: 'blocked', message } as const);
  if (pending) return blocked('训练记录正在保存，请完成保存后再核对。');
  if (!view || view.effective.id !== target.logId) return blocked('原训练记录已不存在或无法读取。');
  if (view.duplicateLogId) return blocked('训练记录标识重复，无法唯一定位更正。');
  if (view.branches.length > 1) return blocked('请先比较并解决这条记录的修订冲突。');
  const gap = workoutVolumeGaps([view.effective], allLogs).items.find((item) => item.target && item.target.exerciseKey === target.exerciseKey
    && item.target.setId === target.setId && item.target.field === target.field && item.target.side === target.side);
  if (gap?.target) return { status: 'ready', gap, target: gap.target, expectedHeadId: view.headId } as const;
  const row = workoutLogEditableRows(view.effective).find(({ exerciseKey }) => exerciseKey === target.exerciseKey);
  const set = row?.sets.find(({ setId }) => setId === target.setId)?.set;
  const input = target.side ? set?.split?.[target.side] : !set?.split ? set : undefined;
  if (set && (set.type === 'working' || set.type === 'drop') && (target.field === 'weightKg' || target.field === 'reps')
    && (!target.side || set.split?.[target.side]?.confirmed) && input?.[target.field] !== undefined) {
    return blocked('这一项已有记录，无需重复填写。');
  }
  return blocked('原动作、组或侧别已无法唯一定位，请查看当前记录。');
}

function positiveOrClear(value: number | null | undefined) {
  return value == null || Number.isSafeInteger(value) && value > 0;
}

function weightOrClear(value: number | null | undefined) {
  return value == null || Number.isFinite(value) && value >= 0;
}

function correctedSide(set: WorkoutSetDraft, side: WorkoutSetSide, { weightKg, reps }: WorkoutLogSetCorrection): WorkoutSetDraft | undefined {
  const split = set.split;
  const previous = split?.[side];
  if (!split || !previous?.confirmed || (weightKg === undefined && reps === undefined)
    || reps === null || !positiveOrClear(reps) || !weightOrClear(weightKg)) return undefined;
  const next = { ...previous };
  if (weightKg === null) delete next.weightKg;
  else if (weightKg !== undefined) next.weightKg = weightKg;
  if (reps !== undefined) next.reps = reps;
  if (next.reps === previous.reps && next.weightKg === previous.weightKg) return set;
  return { ...set, split: { ...split, [side]: next } };
}

function correctedSet(set: WorkoutSetDraft, change: WorkoutLogSetCorrection, strict: boolean): WorkoutSetDraft | undefined {
  const { weightKg, reps, durationSeconds, effort, side } = change;
  if (side !== undefined) return correctedSide(set, side, change);
  if ((weightKg === undefined && reps === undefined && durationSeconds === undefined && effort === undefined)
    || (set.split && (weightKg !== undefined || reps !== undefined || durationSeconds !== undefined))
    || (set.type === 'timed' ? weightKg !== undefined || reps !== undefined : durationSeconds !== undefined)
    || !weightOrClear(weightKg) || !positiveOrClear(reps) || !positiveOrClear(durationSeconds)) return undefined;
  const result = { ...set };
  if (weightKg === null) delete result.weightKg;
  else if (weightKg !== undefined) result.weightKg = weightKg;
  if (reps === null) delete result.reps;
  else if (reps !== undefined) result.reps = reps;
  if (durationSeconds === null) delete result.durationSeconds;
  else if (durationSeconds !== undefined) result.durationSeconds = durationSeconds;
  if (effort === null) delete result.effort;
  else if (effort !== undefined) result.effort = effort;
  return strict && !set.split && validateWorkoutSetForConfirmation(result) ? undefined : result;
}

function localCorrectionTime(original: Exclude<WorkoutLog, { source: 'manual' }>, selected: string): string | undefined {
  const before = new Date(original.completedAt);
  if (!Number.isFinite(before.getTime())) return undefined;
  const { year, month, day } = parseLocalDateKey(selected);
  const after = new Date(before.getTime());
  after.setFullYear(year, month - 1, day);
  if (toLocalDateKey(after) !== selected) return undefined;
  const offsetMinutes = -after.getTimezoneOffset();
  const pad = (value: number) => String(value).padStart(2, '0');
  const offset = `${offsetMinutes < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(offsetMinutes) / 60))}:${pad(Math.abs(offsetMinutes) % 60)}`;
  return `${selected}T${pad(after.getHours())}:${pad(after.getMinutes())}:${pad(after.getSeconds())}.${String(after.getMilliseconds()).padStart(3, '0')}${offset}`;
}

function applyWorkoutLogChanges(original: WorkoutLog, log: WorkoutLog, changes: WorkoutLogChanges): WorkoutLog | undefined {
  if (log.source === 'manual' && changes.effectiveCompletedAt !== undefined) return undefined;
  const editable = new Map(workoutLogEditableRows(log).map((row) => [row.exerciseKey, row]));
  const replacements = new Map<WorkoutExerciseResult, WorkoutExerciseResult>();
  const seenTargets = new Set<string>();
  for (const change of changes.sets ?? []) {
    const row = editable.get(change.exerciseKey);
    const originalSet = row?.sets.find(({ setId }) => setId === change.setId)?.set;
    const key = JSON.stringify([change.exerciseKey, change.setId, change.side]);
    if (!row || !originalSet || seenTargets.has(key)) return undefined;
    seenTargets.add(key);
    const previous = replacements.get(row.exercise) ?? row.exercise;
    const set = previous.sets?.find(({ id }) => id === change.setId) ?? originalSet;
    const patched = correctedSet(set, change, row.exercise.setModel === 'manual' || (row.exercise.setModel === 'confirmed' && !set.confirmedFromLegacy));
    if (!patched) return undefined;
    if (patched.weightKg === set.weightKg && patched.reps === set.reps && patched.durationSeconds === set.durationSeconds
      && patched.split === set.split && sameWorkoutSetEffort(patched.effort, set.effort)) continue;
    replacements.set(row.exercise, { ...previous, sets: previous.sets!.map((item) => item.id === change.setId ? patched : item) });
  }
  for (const change of changes.summaries ?? []) {
    const row = editable.get(change.exerciseKey);
    const key = JSON.stringify([change.exerciseKey]);
    if (!row?.canEditSummary || seenTargets.has(key) || (change.weightKg === undefined && change.reps === undefined)
      || !weightOrClear(change.weightKg) || !positiveOrClear(change.reps)) return undefined;
    seenTargets.add(key);
    const patched = { ...row.exercise };
    if (change.weightKg === null) delete patched.actualWeightKg;
    else if (change.weightKg !== undefined) patched.actualWeightKg = change.weightKg;
    if (change.reps === null) delete patched.actualReps;
    else if (change.reps !== undefined) patched.actualReps = change.reps;
    if (patched.actualWeightKg === row.exercise.actualWeightKg && patched.actualReps === row.exercise.actualReps) continue;
    replacements.set(row.exercise, patched);
  }

  let effective = replacements.size ? { ...log, exercises: log.exercises.map((exercise) => replacements.get(exercise) ?? exercise) } : log;
  if (changes.localDate && changes.localDate !== log.localDate) {
    if (effective.source === 'manual') {
      effective = { ...effective, localDate: changes.localDate };
    } else if (original.source === 'manual') {
      return undefined;
    } else if (changes.localDate === original.localDate) {
      effective = { ...effective, localDate: original.localDate, startedAt: original.startedAt, completedAt: original.completedAt };
    } else {
      const completedAt = changes.effectiveCompletedAt;
      if (!completedAt) return undefined;
      const duration = Date.parse(original.completedAt) - Date.parse(original.startedAt);
      const startedAt = new Date(Date.parse(completedAt) - duration);
      if (!Number.isFinite(startedAt.getTime()) || duration < 0) return undefined;
      // 使用写入时保存的当地偏移，同一更正在不同设备上具有相同发生时刻与原训练时长。
      effective = { ...effective, localDate: changes.localDate, startedAt: startedAt.toISOString(), completedAt };
    }
  }
  return effective;
}

interface EffectiveRevision {
  revision: WorkoutLogRevision;
  log: WorkoutLog;
  parent: WorkoutLog;
}

function revisionDependencies(revision: WorkoutLogRevision): string[] {
  return [...new Set([...(revision.parentId === null ? [] : [revision.parentId]), ...(revision.resolves ?? [])])];
}

function effectiveLineage(id: string, nodes: ReadonlyMap<string, EffectiveRevision>): string[] {
  const lineage: string[] = [];
  let current: string | null = id;
  while (current !== null) {
    lineage.push(current);
    current = nodes.get(current)?.revision.parentId ?? null;
  }
  return lineage;
}

function commonRevision(ids: readonly string[], nodes: ReadonlyMap<string, EffectiveRevision>): string | null {
  const [first, ...rest] = ids;
  if (first === undefined) return null;
  const otherLineages = rest.map((id) => new Set(effectiveLineage(id, nodes)));
  return effectiveLineage(first, nodes).find((id) => otherLineages.every((ancestors) => ancestors.has(id))) ?? null;
}

function conflictsAreIndependent(ids: readonly string[], nodes: ReadonlyMap<string, EffectiveRevision>): boolean {
  const heads = new Set(ids);
  if (ids.length < 2 || heads.size !== ids.length) return false;
  for (const id of heads) {
    const root = nodes.get(id);
    if (!root) return false;
    const pending = revisionDependencies(root.revision);
    const visited = new Set<string>();
    while (pending.length) {
      const next = pending.pop()!;
      if (heads.has(next)) return false;
      if (visited.has(next)) continue;
      visited.add(next);
      const ancestor = nodes.get(next);
      if (ancestor) pending.push(...revisionDependencies(ancestor.revision));
    }
  }
  return true;
}

function inverseChanges(original: WorkoutLog, parent: WorkoutLog, revision: WorkoutLogRevision): WorkoutLogChanges | undefined {
  if (revision.resolves) return undefined;
  const rows = new Map(workoutLogEditableRows(parent).map((row) => [row.exerciseKey, row]));
  const sets: WorkoutLogSetCorrection[] = [];
  const summaries: WorkoutLogSummaryCorrection[] = [];
  for (const change of revision.changes.sets ?? []) {
    const set = rows.get(change.exerciseKey)?.sets.find((row) => row.setId === change.setId)?.set;
    if (!set) return undefined;
    if (change.side) {
      const side = set.split?.[change.side];
      if (!side?.confirmed) return undefined;
      sets.push({ exerciseKey: change.exerciseKey, setId: change.setId, side: change.side,
        ...(change.weightKg === undefined ? {} : { weightKg: side.weightKg ?? null }),
        ...(change.reps === undefined ? {} : { reps: side.reps ?? null }),
      });
      continue;
    }
    sets.push({ exerciseKey: change.exerciseKey, setId: change.setId,
      ...(change.weightKg === undefined ? {} : { weightKg: set.weightKg ?? null }),
      ...(change.reps === undefined ? {} : { reps: set.reps ?? null }),
      ...(change.durationSeconds === undefined ? {} : { durationSeconds: set.durationSeconds ?? null }),
      ...(change.effort === undefined ? {} : { effort: set.effort ?? null }),
    });
  }
  for (const change of revision.changes.summaries ?? []) {
    const exercise = rows.get(change.exerciseKey)?.exercise;
    if (!exercise) return undefined;
    summaries.push({ exerciseKey: change.exerciseKey,
      ...(change.weightKg === undefined ? {} : { weightKg: exercise.actualWeightKg ?? null }),
      ...(change.reps === undefined ? {} : { reps: exercise.actualReps ?? null }),
    });
  }
  return parseChanges({ ...(revision.changes.localDate ? {
    localDate: parent.localDate, ...(parent.source !== 'manual' && parent.localDate !== original.localDate ? { effectiveCompletedAt: parent.completedAt } : {}),
  } : {}), sets, summaries });
}

function resolveWorkoutLog(original: WorkoutLog, revisions: readonly WorkoutLogRevision[], diagnostics: WorkoutLogRevisionDiagnostic[]): WorkoutLogRevisionView {
  const byId = new Map(revisions.map((revision) => [revision.id, revision]));
  const nodes = new Map<string, EffectiveRevision>();
  const dependents = new Map<string, string[]>();
  const remaining = new Map<string, number>();
  const queue: string[] = [];
  const consumed = new Set<string>();
  for (const revision of revisions) {
    const dependencies = revisionDependencies(revision).filter((id) => byId.has(id));
    remaining.set(revision.id, dependencies.length);
    if (!dependencies.length) queue.push(revision.id);
    for (const id of dependencies) {
      const children = dependents.get(id) ?? [];
      children.push(revision.id);
      dependents.set(id, children);
    }
  }

  const diagnose = (revisionId: string, reason: WorkoutLogRevisionIssue) => diagnostics.push({ revisionId, logId: original.id, reason });
  for (const id of queue) {
    const revision = byId.get(id)!;
    const dependencies = revisionDependencies(revision);
    const parent = revision.parentId === null ? undefined : nodes.get(revision.parentId);
    const parentLog = parent?.log ?? original;
    if (dependencies.some((dependency) => !nodes.has(dependency))) {
      diagnose(id, 'missing-parent');
    } else if (revision.resolves) {
      const chosen = revision.parentId;
      if (Object.keys(revision.changes).length || revision.undoes || !conflictsAreIndependent(revision.resolves, nodes)
        || (!(chosen !== null && revision.resolves.includes(chosen)) && chosen !== commonRevision(revision.resolves, nodes))) {
        diagnose(id, 'invalid-resolution');
      } else {
        nodes.set(id, { revision, log: parentLog, parent: parentLog });
      }
    } else {
      const inverse = parent && revision.undoes && revision.undoes === parent.revision.id ? inverseChanges(original, parent.parent, parent.revision) : undefined;
      const validUndo = revision.undoes === undefined || (inverse && JSON.stringify(inverse) === JSON.stringify(revision.changes));
      const revised = validUndo ? applyWorkoutLogChanges(original, parentLog, revision.changes) : undefined;
      if (!revised || revised === parentLog) diagnose(id, 'invalid-patch');
      else nodes.set(id, { revision, log: revised, parent: parentLog });
    }
    if (nodes.has(id)) for (const dependency of dependencies) consumed.add(dependency);
    remaining.delete(id);
    for (const child of dependents.get(id) ?? []) {
      const count = (remaining.get(child) ?? 0) - 1;
      remaining.set(child, count);
      if (count === 0) queue.push(child);
    }
  }
  for (const id of remaining.keys()) diagnose(id, 'cycle');

  const heads = [...nodes.keys()].filter((id) => !consumed.has(id)).sort(compareId);
  const headId = heads.length === 1 ? heads[0]! : commonRevision(heads, nodes);
  const node = headId !== null ? nodes.get(headId) : undefined;
  const branches = heads.map((revisionId) => {
    const branch = nodes.get(revisionId)!;
    return { revisionId, createdAt: branch.revision.createdAt, log: branch.log };
  });
  return { original, effective: node?.log ?? original, headId, branches, diagnostics, ...(node ? { head: node.revision, parent: node.parent } : {}) };
}

/** 生效历史只读投影。分叉共享共同基线，原始和修订始终完整保留。 */
export function resolveWorkoutLogHistory(logs: readonly WorkoutLog[], revisions: readonly WorkoutLogRevisionEntry[], pendingLogId?: string): WorkoutLogHistory {
  const originals = new Map<string, WorkoutLog>();
  const duplicateIds = new Set<string>();
  for (const log of logs) {
    if (log.id === pendingLogId) continue;
    if (!originals.has(log.id)) originals.set(log.id, log);
    else if (originals.get(log.id) !== log) duplicateIds.add(log.id);
  }
  const entries = mergeWorkoutLogRevisions(revisions);
  const variants = new Map<string, number>();
  for (const entry of entries) variants.set(entry.id, (variants.get(entry.id) ?? 0) + 1);
  const diagnostics: WorkoutLogRevisionDiagnostic[] = [];
  const byLogDiagnostic = new Map<string, WorkoutLogRevisionDiagnostic[]>();
  const byLogRevisions = new Map<string, WorkoutLogRevision[]>();
  for (const entry of entries) {
    const reason = variants.get(entry.id)! > 1 ? 'duplicate-id' : 'kind' in entry ? entry.reason
      : !originals.has(entry.logId) ? 'missing-source' : undefined;
    if (reason) {
      const issue: WorkoutLogRevisionDiagnostic = { revisionId: entry.id, reason, ...(entry.logId === undefined ? {} : { logId: entry.logId }) };
      if (entry.logId !== undefined && originals.has(entry.logId)) {
        const bucket = byLogDiagnostic.get(entry.logId) ?? [];
        bucket.push(issue);
        byLogDiagnostic.set(entry.logId, bucket);
      } else diagnostics.push(issue);
    } else if (!('kind' in entry)) {
      const bucket = byLogRevisions.get(entry.logId) ?? [];
      bucket.push(entry);
      byLogRevisions.set(entry.logId, bucket);
    }
  }
  const byLog = new Map<string, WorkoutLogRevisionView>();
  const effective: WorkoutLog[] = [];
  let changed = originals.size !== logs.length;
  for (const original of originals.values()) {
    const view = resolveWorkoutLog(original, byLogRevisions.get(original.id) ?? [], byLogDiagnostic.get(original.id) ?? []);
    if (duplicateIds.has(original.id)) {
      view.duplicateLogId = true;
      view.effective = { ...view.effective };
      duplicateLogProjections.add(view.effective);
    }
    byLog.set(original.id, view);
    diagnostics.push(...view.diagnostics);
    effective.push(view.effective);
    if (view.effective !== original) changed = true;
  }
  return { byLog, logs: changed ? effective : logs.slice(), diagnostics };
}

/** 只限制用户新选的日期，旧修订重放和撤销必须沿用当时保存的证据。 */
export function workoutLogRevisionDateError(day: string, currentDay: string): string | undefined {
  if (!validDay(day)) return '请输入有效的本地日期，格式为 YYYY-MM-DD。';
  if (day !== currentDay && day > toLocalDateKey(new Date())) return '训练日期不能晚于今天。';
  return undefined;
}

export function previewWorkoutLogRevision(view: WorkoutLogRevisionView | undefined, request: WorkoutLogRevisionRequest): WorkoutLogRevisionPreview {
  const blocked = (message: string) => ({ status: 'blocked', message } as const);
  if (view?.original.id !== request.logId) return blocked('原训练记录不可读取。');
  if (view.duplicateLogId) return blocked('训练记录标识重复，无法唯一定位更正。');
  const before = view.effective;
  if (request.kind === 'resolve') {
    const actualHeads = view.branches.map(({ revisionId }) => revisionId).sort(compareId);
    const expectedHeads = [...request.expectedHeads].sort(compareId);
    if (actualHeads.length < 2 || JSON.stringify(actualHeads) !== JSON.stringify(expectedHeads)) return blocked('冲突分支已变化，请重新检查。');
    const after = request.chooseRevisionId === view.headId ? before : view.branches.find(({ revisionId }) => revisionId === request.chooseRevisionId)?.log;
    return after ? { status: 'ready', before, after, changes: {} } : blocked('所选分支已不可用。');
  }
  if (view.branches.length > 1) return blocked('请先解决这条记录的修订冲突。');
  if (request.expectedHeadId !== view.headId) return blocked('记录已变化，请重新查看。');
  if (request.kind === 'edit' && request.changes?.localDate !== undefined) {
    const error = workoutLogRevisionDateError(request.changes.localDate, before.localDate);
    if (error) return blocked(error);
  }
  let changes = request.kind === 'edit' ? parseChanges(request.changes) : view.head && view.parent ? inverseChanges(view.original, view.parent, view.head) : undefined;
  if (request.kind === 'edit' && changes?.localDate) {
    delete changes.effectiveCompletedAt;
    if (changes.localDate === before.localDate) delete changes.localDate;
    else if (view.original.source !== 'manual' && changes.localDate !== view.original.localDate) {
      const effectiveCompletedAt = localCorrectionTime(view.original, changes.localDate);
      if (!effectiveCompletedAt) return blocked('无法在所选日期保留本次训练的完成时刻。');
      changes = { ...changes, effectiveCompletedAt };
    }
  }
  const after = changes && applyWorkoutLogChanges(view.original, before, changes);
  return changes && after && after !== before ? { status: 'ready', before, after, changes } : blocked('没有可保存的有效更正。');
}

export function prepareWorkoutLogRevision(
  view: WorkoutLogRevisionView | undefined, request: WorkoutLogRevisionRequest, id: string, createdAt: string,
): { status: 'ready'; revision: WorkoutLogRevision } | { status: 'blocked'; message: string } {
  const preview = previewWorkoutLogRevision(view, request);
  if (preview.status === 'blocked') return preview;
  const parentId = request.kind === 'resolve' ? request.chooseRevisionId : request.expectedHeadId;
  return {
    status: 'ready', revision: { id, logId: request.logId, parentId, createdAt, changes: preview.changes,
      ...(request.kind === 'resolve' ? { resolves: [...request.expectedHeads].sort(compareId) } : {}),
      ...(request.kind === 'undo' ? { undoes: request.expectedHeadId } : {}),
    },
  };
}
