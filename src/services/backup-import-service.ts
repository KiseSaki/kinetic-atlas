import { mergeBodyWeightDeletions, retainBodyWeightRecords } from '@/services/body-weight-sync-service';
import { mergeChatSessionDeletions, retainChatSessions } from '@/services/chat-deletion-service';
import { findWorkoutPlan, workoutSessionForPlan } from '@/services/workout-entry-service';
import { comparableWorkoutLog, workoutEventKey } from '@/services/workout-log-identity';
import { resolveWorkoutLogHistory } from '@/services/workout-log-revision-service';
import { retainWorkoutCombinations } from '@/services/workout-combination-service';
import type { PersistedUserState } from '@/stores/user-persistence';
import type { WorkoutLog, WorkoutLogRevisionEntry } from '@/types/training';
import type { BackupFile } from './backup-service';

export type BackupImportMode = 'incremental' | 'overwrite';

export class BackupImportStaleError extends Error {
  constructor() {
    super('预览后本机数据已变化，请重新核对。');
  }
}

interface ImportCounts {
  added: number;
  identical: number;
  conflicts: number;
  filtered: number;
}

export interface BackupImportRow extends ImportCounts {
  label: string;
}

export interface BackupImportSummary extends ImportCounts {
  rows: BackupImportRow[];
  changed: boolean;
  chatRemovals: number;
  protectedDraftLogs: number;
  blockedExerciseUses: number;
  resumesPlan: string | null;
  ignoresDraft: boolean;
}

export interface BackupImportPreview {
  backup: BackupFile;
  summary: BackupImportSummary;
}

const emptyCounts = (): ImportCounts => ({ added: 0, identical: 0, conflicts: 0, filtered: 0 });

function content(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    return Object.fromEntries(Object.entries(item).sort(([left], [right]) => left.localeCompare(right)));
  });
}

const rowId = (entry: { id: string } | null | undefined) => entry?.id;

function groupBy<T>(entries: readonly T[], key: (entry: T) => string | undefined) {
  const groups = new Map<string, T[]>();
  for (const entry of entries) {
    const id = key(entry);
    if (typeof id !== 'string' || !id.trim()) continue;
    const group = groups.get(id);
    if (group) group.push(entry);
    else groups.set(id, [entry]);
  }
  return groups;
}

/** 文件或本机同一标识存在多个版本时，只有全部内容一致才算重复。 */
function mergeRows<T>(
  local: T[], incoming: T[], row: BackupImportRow, key: (entry: T) => string | undefined,
  options: {
    compare?: (entry: T) => string;
    filtered?: ReadonlySet<string>;
    blocked?: (entry: T) => boolean;
    onConflict?: (id: string) => void;
  } = {},
) {
  const compare = options.compare ?? content;
  const localById = groupBy(local, key);
  const incomingById = groupBy(incoming, key);
  const added: T[] = [];
  row.conflicts += incoming.length - [...incomingById.values()].reduce((length, group) => length + group.length, 0);
  for (const [id, entries] of incomingById) {
    if (options.filtered?.has(id)) {
      row.filtered += entries.length;
      continue;
    }
    const first = entries[0]!;
    const saved = localById.get(id) ?? [];
    const variants = [...entries.slice(1), ...saved];
    const firstContent = variants.length ? compare(first) : '';
    if ((!saved.length && options.blocked?.(first))
      || variants.some((entry) => firstContent !== compare(entry))) {
      options.onConflict?.(id);
      row.conflicts += entries.length;
      continue;
    }
    if (saved.length) row.identical += entries.length;
    else {
      added.push(first);
      row.added++;
      row.identical += entries.length - 1;
    }
  }
  return added.length ? [...local, ...added] : local;
}

function mergeLogs(local: PersistedUserState, incoming: WorkoutLog[], row: BackupImportRow) {
  const byId = groupBy(local.workoutLogs, rowId);
  const byEvent = groupBy(local.workoutLogs, workoutEventKey);
  const keptFileIds = new Set<string>();
  const added: WorkoutLog[] = [];
  let protectedDraftLogs = 0;
  for (const log of incoming) {
    const event = workoutEventKey(log);
    const sameId = byId.get(log.id) ?? [];
    const sameEvent = (event && byEvent.get(event)) || [];
    const candidates = [...new Set([...sameId, ...sameEvent])];
    if (local.activeWorkout && log.sourceDraftId === local.activeWorkout.id) {
      protectedDraftLogs++;
      row.conflicts++;
    } else if (candidates.length > 1 || (candidates[0] && comparableWorkoutLog(candidates[0]) !== comparableWorkoutLog(log))) {
      row.conflicts++;
    } else if (candidates[0]) {
      row.identical++;
      if (candidates[0].id === log.id) keptFileIds.add(log.id);
    } else {
      added.push(log);
      keptFileIds.add(log.id);
      row.added++;
    }
  }
  return { logs: added.length ? [...local.workoutLogs, ...added] : local.workoutLogs, keptFileIds, protectedDraftLogs };
}

function mergeRevisions(
  local: WorkoutLogRevisionEntry[], incoming: WorkoutLogRevisionEntry[], logs: ReturnType<typeof mergeLogs>, row: BackupImportRow,
) {
  const rejectedIds = new Set<string>();
  const reviewed = mergeRows(local, incoming, row, rowId, { onConflict: (id) => rejectedIds.add(id) });
  // 文件子修订不能在父修订冲突时改接到本机不同的父修订。
  const rejectedLogs = new Set([...local, ...incoming].filter(({ id }) => rejectedIds.has(id)).map(({ logId }) => logId));
  const candidateGroups = groupBy(reviewed.slice(local.length).filter((entry) => {
    if (!('kind' in entry) && logs.keptFileIds.has(entry.logId) && !rejectedLogs.has(entry.logId)) return true;
    row.conflicts++;
    row.added--;
    return false;
  }), (revision) => revision.logId);
  const localByLog = groupBy(local, (revision) => revision.logId);
  const added: WorkoutLogRevisionEntry[] = [];
  for (const log of logs.logs) {
    const candidates = candidateGroups.get(log.id);
    if (!candidates) continue;
    const saved = localByLog.get(log.id) ?? [];
    const before = resolveWorkoutLogHistory([log], saved);
    const review = resolveWorkoutLogHistory([log], [...saved, ...candidates]);
    const candidateIds = new Set(candidates.map(({ id }) => id));
    if ((before.byLog.get(log.id)?.branches.length ?? 0) > 1 || (review.byLog.get(log.id)?.branches.length ?? 0) > 1
      || review.diagnostics.some(({ revisionId }) => candidateIds.has(revisionId))
      || before.diagnostics.some((previous) => !review.diagnostics.some((next) =>
        next.revisionId === previous.revisionId && next.reason === previous.reason))) {
      row.conflicts += candidates.length;
      row.added -= candidates.length;
    } else added.push(...candidates);
  }
  return added.length ? [...local, ...added] : local;
}

/** 增量只把核对后的条目追加到本机，保留现有训练进度和设备设置。 */
export function planBackupIncrement(local: PersistedUserState, incoming: PersistedUserState) {
  const rows: BackupImportRow[] = [];
  function addRow(label: string) {
    const next = { label, ...emptyCounts() };
    rows.push(next);
    return next;
  }

  // 文件删除标识不能误删本机训练组合或体重；聊天沿用会话删除的隐私约定。
  const localWeightIds = new Set(local.bodyWeightRecords.map(({ id }) => id));
  const localCombinationIds = new Set(local.workoutCombinations.map(({ id }) => id));
  const bodyWeightDeletions = mergeRows(local.bodyWeightDeletions ?? [], incoming.bodyWeightDeletions ?? [],
    addRow('体重删除记录'), (id) => id, { blocked: (id) => localWeightIds.has(id) });
  const workoutCombinationDeletions = mergeRows(local.workoutCombinationDeletions, incoming.workoutCombinationDeletions,
    addRow('组合删除记录'), rowId, { blocked: ({ id }) => localCombinationIds.has(id) });
  const chatSessionDeletions = mergeChatSessionDeletions(local.chatSessionDeletions, incoming.chatSessionDeletions);
  const liveChats = retainChatSessions(local.chatSessions, chatSessionDeletions);
  const chatRemovals = local.chatSessions.length - liveChats.length;
  const chatDeletionRow = addRow('会话删除记录');
  chatDeletionRow.added = chatSessionDeletions.length - (local.chatSessionDeletions?.length ?? 0);
  chatDeletionRow.identical = (incoming.chatSessionDeletions?.length ?? 0) - chatDeletionRow.added;

  const conflictedExercises = new Set<string>();
  const customExercises = mergeRows(local.customExercises, incoming.customExercises, addRow('自定义动作'), rowId, {
    compare: (exercise) => content({ ...exercise, note: undefined }),
    onConflict: (id) => conflictedExercises.add(id),
  });
  let blockedExerciseUses = 0;
  function hasConflictedExercise(exercises: readonly { exerciseId: string }[]) {
    if (!exercises.some(({ exerciseId }) => conflictedExercises.has(exerciseId))) return false;
    blockedExerciseUses++;
    return true;
  }
  const draftPlanId = local.activeWorkout?.source === 'plan' ? local.activeWorkout.planId : undefined;
  const plans = mergeRows(local.plans, incoming.plans, addRow('训练计划'), rowId, {
    blocked: (plan) => hasConflictedExercise(plan.sessions.flatMap(({ exercises }) => exercises))
      || plan.id === local.activePlanId || plan.id === draftPlanId,
  });
  const filePlan = !local.plans.length && !local.activePlanId && !local.activeWorkout
    ? findWorkoutPlan(plans, incoming.activePlanId) : undefined;
  const resumed = filePlan && typeof filePlan.name === 'string' && workoutSessionForPlan(filePlan) ? filePlan : undefined;
  const logs = mergeLogs(local, incoming.workoutLogs, addRow('训练记录'));
  const workoutLogRevisions = mergeRevisions(local.workoutLogRevisions, incoming.workoutLogRevisions, logs, addRow('记录更正'));
  const data: PersistedUserState = {
    ...local,
    plans,
    activePlanId: resumed?.id ?? local.activePlanId,
    workoutLogs: logs.logs,
    workoutLogRevisions,
    workoutSkips: mergeRows(local.workoutSkips, incoming.workoutSkips, addRow('跳过记录'), rowId),
    customExercises,
    workoutCombinationDeletions,
    workoutCombinations: mergeRows(retainWorkoutCombinations(local.workoutCombinations, workoutCombinationDeletions),
      incoming.workoutCombinations, addRow('训练组合'), rowId, {
        filtered: new Set(workoutCombinationDeletions.map(({ id }) => id)),
        blocked: ({ exercises }) => hasConflictedExercise(exercises),
      }),
    bodyWeightDeletions: mergeBodyWeightDeletions(bodyWeightDeletions),
    bodyWeightRecords: mergeRows(retainBodyWeightRecords(local.bodyWeightRecords, bodyWeightDeletions),
      incoming.bodyWeightRecords, addRow('体重记录'), rowId, { filtered: new Set(bodyWeightDeletions) }),
    chatSessionDeletions,
    chatSessions: mergeRows(liveChats, incoming.chatSessions, addRow('聊天会话'), rowId, { filtered: new Set(chatSessionDeletions) }),
    favorites: mergeRows(local.favorites, incoming.favorites, addRow('收藏'), (id) => id),
    achievements: mergeRows(local.achievements, incoming.achievements, addRow('训练成就'), rowId),
  };
  const totals = rows.reduce((total, row) => ({
    added: total.added + row.added,
    identical: total.identical + row.identical,
    conflicts: total.conflicts + row.conflicts,
    filtered: total.filtered + row.filtered,
  }), emptyCounts());
  const summary: BackupImportSummary = {
    ...totals,
    rows: rows.filter((row) => row.added || row.identical || row.conflicts || row.filtered),
    changed: totals.added > 0 || chatRemovals > 0,
    chatRemovals,
    protectedDraftLogs: logs.protectedDraftLogs,
    blockedExerciseUses,
    resumesPlan: resumed?.name ?? null,
    ignoresDraft: !!incoming.activeWorkout,
  };
  return { data, summary };
}
