import {
  countConfirmedWorkoutSets, latestWorkoutExerciseReferences, workoutLogForDraft, workoutSetReference, workoutSetSequence,
} from '@/services/training-cycle-service';
import { formatWorkoutSetSides, hasWorkoutSetSideInput } from '@/services/workout-set-sides';
import { resolveWorkoutLogHistory } from '@/services/workout-log-revision-service';
import type { BackupDisclosure } from '@/services/backup-service';
import type { PersistedUserState } from '@/stores/user-persistence';
import type { WorkoutDraft, WorkoutLog, WorkoutSetDraft } from '@/types/training';

export type SyncDraftChoice = 'separate' | 'local' | 'remote';

export interface SyncDraftSummary {
  id: string;
  name: string;
  startedAt: string;
  confirmedSets: number;
  resting: boolean;
  paused?: boolean;
  lastSet?: string;
  logId?: string;
  unrecorded?: boolean;
  bindingIssue?: string;
}

export interface SyncDraftReview {
  kind: 'remote-only' | 'different' | 'diverged' | 'settled' | 'binding' | 'upload';
  local: SyncDraftSummary | null;
  remote: SyncDraftSummary | null;
  choices: readonly SyncDraftChoice[];
  protectedWrite: boolean;
}

export type ResolveSyncDraft = (review: SyncDraftReview) => Promise<SyncDraftChoice | null>;

export interface SyncDraftOptions {
  resolveDraft?: ResolveSyncDraft;
  isCurrent?: (remote: PersistedUserState | undefined) => boolean;
  expectedRaw?: string | null;
  expectedVersion?: string | null;
  confirmMerge?: (review: {
    local: BackupDisclosure;
    remote: BackupDisclosure;
    merged: BackupDisclosure;
    filtered: { local: number; incoming: number };
    exportedAt: string;
    lastModified: string | null;
    version: string | null;
  }) => Promise<boolean>;
}

export class SyncDraftCancelledError extends Error {
  constructor() {
    super('已取消同步，两端数据均未更改。');
  }
}

// 导入的字段顺序可以不同。动作和组的排列、未确认输入及休息段都属于草稿内容。
function stableContent(value: unknown) {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)));
  });
}

function sameDraft(a: WorkoutDraft | null, b: WorkoutDraft | null) {
  return a === b || (!!a && !!b && a.id === b.id && stableContent(a) === stableContent(b));
}

function performance({ type, weightKg, reps, durationSeconds, effort, split }: WorkoutSetDraft) {
  return stableContent({ type, weightKg, reps, durationSeconds, effort, split });
}

/** 只核对草稿与同源原始日志。历史更正不能反过来让旧草稿变成一次新的训练。 */
function hasUnrecordedInput(draft: WorkoutDraft, log: WorkoutLog, state: PersistedUserState) {
  const pending = draft.exercises.filter((exercise) => exercise.sets.some((set) => !set.confirmedAt && !set.prefilledByCombination));
  const references = pending.length ? latestWorkoutExerciseReferences(
    resolveWorkoutLogHistory(state.workoutLogs, state.workoutLogRevisions).logs,
    pending.map(({ exerciseId }) => exerciseId), { before: draft.startedAt, excludeDraftId: draft.id },
  ) : undefined;
  return draft.exercises.some((exercise) => {
    const row = log.exercises.find((item) => item.exerciseInstanceId === exercise.exerciseInstanceId && item.exerciseId === exercise.exerciseId);
    if (exercise.note && exercise.note !== row?.note) return true;
    const legacy = exercise.legacyAggregate;
    if (legacy?.completed && (!row?.completed || legacy.actualSets !== row.actualSets
      || legacy.actualReps !== row.actualReps || legacy.actualWeightKg !== row.actualWeightKg)) return true;
    return exercise.sets.some((set, index) => {
      if (set.confirmedAt) {
        const recorded = row?.sets?.find(({ id }) => id === set.id);
        return !recorded || performance(set) !== performance(recorded);
      }
      if (set.effort || (set.split && hasWorkoutSetSideInput(set.split))) return true;
      if (set.prefilledByCombination || (set.weightKg === undefined && set.reps === undefined && set.durationSeconds === undefined)) return false;
      const sequence = workoutSetSequence({ draftId: draft.id, exerciseInstanceId: exercise.exerciseInstanceId }, set.id) ?? index;
      if (sequence >= (exercise.plannedSequenceLimit ?? exercise.plannedSetCount)) return true;
      const previous = workoutSetReference(references?.get(exercise.exerciseId), sequence, set.type)?.values;
      const target = exercise.prescriptionTargets;
      return set.weightKg !== previous?.weightKg || (set.type === 'timed'
        ? set.durationSeconds !== (previous?.durationSeconds ?? target?.durationSeconds)
        : set.reps !== (previous?.reps ?? target?.repMin));
    });
  });
}

function bindingIssue(draft: WorkoutDraft, merged: PersistedUserState) {
  if (draft.source !== 'plan') return undefined;
  const plan = merged.plans.find(({ id }) => id === draft.planId);
  if (!plan || plan.archivedAt) return '合并后原计划缺失或已归档，无法提交这份训练。';
  if (plan.cycleNumber !== draft.cycleNumber || plan.sessions[plan.currentSessionIndex]?.id !== draft.planSessionId
    || plan.sessions.length !== plan.splitCount) return '合并后计划的下一练、轮号或分化与草稿不一致，无法提交这份训练。';
  return undefined;
}

function lastConfirmedSet(draft: WorkoutDraft) {
  let latest = -Infinity;
  let description: string | undefined;
  for (const exercise of draft.exercises) {
    for (const set of exercise.sets) {
      if (!set.confirmedAt || Date.parse(set.confirmedAt) < latest) continue;
      latest = Date.parse(set.confirmedAt);
      const values = formatWorkoutSetSides(set) ?? (set.type === 'timed' ? `${set.durationSeconds} 秒`
        : [set.weightKg === undefined ? '' : `${set.weightKg} kg`, set.reps === undefined ? '' : `${set.reps} 次`].filter(Boolean).join(' × '));
      description = [exercise.chineseNameSnapshot, values].filter(Boolean).join(' · ');
    }
  }
  return description;
}

export function describeSyncDraftSide(state: PersistedUserState, merged = state): SyncDraftSummary | null {
  const draft = state.activeWorkout;
  if (!draft) return null;
  const log = workoutLogForDraft(merged.workoutLogs, draft.id);
  const issue = log ? undefined : bindingIssue(draft, merged);
  const lastSet = lastConfirmedSet(draft);
  const name = draft.source === 'free' ? '自由训练'
    : draft.planSnapshot?.sessionName || state.plans.find(({ id }) => id === draft.planId)?.sessions.find(({ id }) => id === draft.planSessionId)?.name || '计划训练';
  return {
    id: draft.id, name, startedAt: draft.startedAt, confirmedSets: countConfirmedWorkoutSets(draft.exercises), resting: !!draft.rest,
    ...(draft.pausedAt ? { paused: true } : {}),
    ...(lastSet ? { lastSet } : {}), ...(issue ? { bindingIssue: issue } : {}),
    ...(log ? { logId: log.id, unrecorded: hasUnrecordedInput(draft, log, state) } : {}),
  };
}

export function uploadDraftReview(
  state: PersistedUserState, remote: PersistedUserState | undefined, protectedWrite: boolean,
): SyncDraftReview | null {
  const id = state.activeWorkout?.id;
  if (id && (workoutLogForDraft(state.workoutLogs, id) || (remote && workoutLogForDraft(remote.workoutLogs, id)))) {
    throw new Error('本机草稿已打卡，请先合并并核对原记录。');
  }
  if (!remote?.activeWorkout || sameDraft(state.activeWorkout, remote.activeWorkout)) return null;
  return {
    local: describeSyncDraftSide(state), remote: describeSyncDraftSide(remote), kind: 'upload',
    protectedWrite, choices: protectedWrite ? ['local'] : [],
  };
}

export function syncDraftReview(
  localState: PersistedUserState, remoteState: PersistedUserState, merged: PersistedUserState, protectedWrite: boolean,
): SyncDraftReview | null {
  const local = describeSyncDraftSide(localState, merged);
  const remote = describeSyncDraftSide(remoteState, merged);
  const same = sameDraft(localState.activeWorkout, remoteState.activeWorkout);
  const sides = { local, remote, protectedWrite };
  if (local?.bindingIssue || remote?.bindingIssue) return { ...sides, kind: 'binding', choices: [] };
  if (local?.logId || remote?.logId) {
    return { ...sides, kind: 'settled', choices: remote?.logId && !protectedWrite ? [] : ['separate'] };
  }
  if (!remote || same) return null;
  return {
    ...sides, kind: !local ? 'remote-only' : local.id === remote.id ? 'diverged' : 'different',
    choices: local && protectedWrite ? ['separate', 'remote', 'local'] : ['separate', 'remote'],
  };
}

export function assertSyncCurrent(options: SyncDraftOptions, remote?: PersistedUserState) {
  if (options.isCurrent && !options.isCurrent(remote)) throw new Error('本机训练草稿或关联记录已变化，或聊天、身体记录有改动。请重新检查后再同步。');
}

/** 无交互时异稿各自保留，已结算稿不传到另一端。 */
export async function decideSyncDraft(
  review: SyncDraftReview, state: PersistedUserState, remote: PersistedUserState, options: SyncDraftOptions,
) {
  if (!options.resolveDraft) {
    if (review.kind === 'upload') throw new Error('远端仍有训练草稿，请先核对并确认覆盖。');
    if ((review.local?.unrecorded || review.remote?.unrecorded) && !sameDraft(state.activeWorkout, remote.activeWorkout)) {
      throw new Error('已打卡的草稿还有未记入日志的输入，请先导出备份核对。');
    }
    if ((review.local?.bindingIssue && state.activeWorkout && !bindingIssue(state.activeWorkout, state))
      || (review.remote?.bindingIssue && remote.activeWorkout && !bindingIssue(remote.activeWorkout, remote))) {
      throw new Error('合并将使训练草稿无法按原计划打卡，请先核对并备份。');
    }
    // 旧备份本就缺少原计划时仍可备份唯一的本机原稿，不补造计划，也不替换远端已有草稿。
    if (!review.remote && !review.local?.logId) return { local: state.activeWorkout, remote: state.activeWorkout };
    return { local: state.activeWorkout, remote: remote.activeWorkout };
  }
  assertSyncCurrent(options, remote);
  const choices = [...review.choices];
  const choice = await options.resolveDraft(review);
  if (choice === null) throw new SyncDraftCancelledError();
  if (!choices.includes(choice)) throw new Error('无法安全覆盖训练草稿，请重新检查并备份。');
  if (choice === 'local') return { local: state.activeWorkout, remote: state.activeWorkout };
  if (choice === 'remote') return { local: remote.activeWorkout, remote: remote.activeWorkout };
  return {
    local: review.local?.logId ? null : state.activeWorkout,
    remote: review.remote?.logId ? null : remote.activeWorkout,
  };
}
