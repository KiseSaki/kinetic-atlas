import { exerciseCatalog } from '@/services/custom-exercise-service';
import { countConfirmedWorkoutSets, type WorkoutDraftEditResult } from '@/services/training-cycle-service';
import { freeWorkoutAdditionEligibility, workoutAdditionEligibility } from '@/services/workout-exercise-eligibility';
import type { CustomExercise } from '@/types/exercise';
import type { UserProfile } from '@/types/profile';
import type { PlanSession, TrainingPlan, WorkoutDraft, WorkoutStartOptions, WorkoutStartResult } from '@/types/training';

interface WorkoutEntryData {
  plans: readonly TrainingPlan[];
  activePlanId: string | null;
  activeWorkout: WorkoutDraft | null;
  pendingWorkoutSave: { draft: WorkoutDraft } | null;
}

type PlanChoiceReason = 'empty' | 'archived' | 'unselected' | 'unavailable';

export type WorkoutEntry =
  | { kind: 'restoring'; label: string }
  | { kind: 'resume'; label: string; draft: WorkoutDraft; pendingSave: boolean; plan: TrainingPlan | undefined; session: PlanSession | undefined }
  | { kind: 'start'; label: string; plan: TrainingPlan; session: PlanSession }
  | { kind: 'start-free'; label: string; reason: PlanChoiceReason; title: string; message: string };

const freeWorkoutCopy = {
  empty: '挑选动作，开始记录今天的训练。',
  archived: '可以先记录今天的训练，也可以恢复已有计划。',
  unselected: '可以直接记录训练，或启用一份计划开始下一练。',
  unavailable: '可以先记录今天的训练，也可以选择另一份计划。',
} satisfies Record<PlanChoiceReason, string>;

export function workoutDraftForEntry(data: Pick<WorkoutEntryData, 'activeWorkout' | 'pendingWorkoutSave'>): WorkoutDraft | null {
  return data.pendingWorkoutSave?.draft ?? data.activeWorkout;
}

export function findWorkoutPlan(plans: readonly TrainingPlan[], planId?: string | null): TrainingPlan | undefined {
  return plans.find((plan) => plan.id === planId && !plan.archivedAt);
}

export function workoutSessionForPlan(plan: TrainingPlan): PlanSession | undefined {
  if (!Number.isInteger(plan.currentSessionIndex)) return undefined;
  const session = plan.sessions[plan.currentSessionIndex];
  return session?.exercises.length ? session : undefined;
}

export function resolveWorkoutEntry(data: WorkoutEntryData, ready: boolean): WorkoutEntry {
  if (!ready) return { kind: 'restoring', label: '正在恢复训练数据' };

  const draft = workoutDraftForEntry(data);
  if (draft) {
    const pendingSave = data.pendingWorkoutSave !== null;
    const plan = draft.source === 'plan' ? data.plans.find(({ id }) => id === draft.planId) : undefined;
    const session = draft.source === 'plan' ? plan?.sessions.find(({ id }) => id === draft.planSessionId) : undefined;
    return { kind: 'resume', label: pendingSave ? '继续保存打卡' : draft.pausedAt ? '查看已暂停的训练' : draft.source === 'free' ? '继续自由训练' : '继续训练',
      draft, pendingSave, plan, session };
  }

  const plan = findWorkoutPlan(data.plans, data.activePlanId);
  const session = plan && workoutSessionForPlan(plan);
  if (plan && session) return { kind: 'start', label: '开始训练', plan, session };

  const reason = data.plans.length === 0 ? 'empty'
    : data.plans.every(({ archivedAt }) => Boolean(archivedAt)) ? 'archived'
    : data.activePlanId === null ? 'unselected' : 'unavailable';
  return { kind: 'start-free', label: '开始自由训练', reason, title: '自由训练', message: freeWorkoutCopy[reason] };
}

type ExplicitWorkoutStart = 'free' | { planId: string };
export type WorkoutEntryRequest = 'primary' | ExplicitWorkoutStart;
export type WorkoutEntryDialogState = { status: 'conflict'; draft: WorkoutDraft; request: ExplicitWorkoutStart };
type EntryResult = WorkoutEntryDialogState | { status: 'opened' | 'busy' } | { status: 'blocked'; message: string };

export function createWorkoutEntryLauncher(read: () => {
  data: WorkoutEntryData;
  ready: boolean;
  startWorkout: (planId?: string, options?: WorkoutStartOptions) => WorkoutStartResult;
  startFreeWorkout: (options?: WorkoutStartOptions) => WorkoutStartResult;
}, afterNavigationFrame: (release: () => void) => void) {
  let launching = false;
  return (navigate: (path: '/workout/active') => void, request: WorkoutEntryRequest = 'primary', discardDraft?: WorkoutDraft): EntryResult => {
    if (launching) return { status: 'busy' };
    launching = true;
    let queued = false;
    try {
      const { data, ready, startWorkout, startFreeWorkout } = read();
      const entry = resolveWorkoutEntry(data, ready);
      if (entry.kind === 'restoring') return { status: 'blocked', message: '训练数据仍在恢复，请稍后再试。' };
      if (discardDraft && entry.kind !== 'resume') return { status: 'blocked', message: '原草稿已变化，请重新选择训练方式。' };
      const targetPlan = typeof request === 'object' ? findWorkoutPlan(data.plans, request.planId) : undefined;
      if (typeof request === 'object' && !(entry.kind === 'resume' && entry.pendingSave) && (!targetPlan || !workoutSessionForPlan(targetPlan))) {
        return { status: 'blocked', message: '所选计划没有可用的下一练，请重新选择。' };
      }
      if (entry.kind === 'resume') {
        const switchSource = request === 'free' && entry.draft.source === 'plan'
          || typeof request === 'object' && (entry.draft.source === 'free' || entry.draft.planId !== request.planId);
        if (!entry.pendingSave && switchSource && (request === 'free' || typeof request === 'object')) {
          if (entry.draft !== discardDraft) return { status: 'conflict', draft: entry.draft, request };
          const result = request === 'free' ? startFreeWorkout({ discardDraft }) : startWorkout(request.planId, { discardDraft });
          if (result.status === 'blocked') return result;
        } else {
          const result = startWorkout();
          if (result.status === 'blocked') return result;
        }
      } else {
        const result = typeof request === 'object' ? startWorkout(request.planId)
          : request === 'free' || entry.kind === 'start-free' ? startFreeWorkout() : startWorkout(entry.plan.id);
        if (result.status === 'blocked') return result;
      }
      navigate('/workout/active');
      afterNavigationFrame(() => { launching = false; });
      queued = true;
      return { status: 'opened' };
    } catch {
      return { status: 'blocked', message: '暂时无法打开训练入口，请重试。' };
    } finally {
      if (!queued) launching = false;
    }
  };
}

interface ExerciseSelection {
  profile: UserProfile;
  customExercises: readonly CustomExercise[];
}

interface ExerciseEntryData extends WorkoutEntryData, ExerciseSelection {
  pendingWorkoutPauseSaveId: string | null;
}

export interface WorkoutTeachingOrigin {
  workout?: string | undefined;
  instance?: string | undefined;
}

interface ExerciseWorkoutEntry {
  kind: 'start-free' | 'add' | 'locate' | 'resume' | 'blocked' | 'restoring';
  label: string;
  note: string;
  choices: { exerciseInstanceId: string; order: number; confirmedSets: number }[];
  preferredInstanceId: string | undefined;
}

/** 动作详情只能继续已有草稿或新开自由训练，不替换草稿，也不推进已有计划。 */
export function resolveExerciseWorkoutEntry(
  data: ExerciseEntryData, ready: boolean, exerciseId?: string, origin?: WorkoutTeachingOrigin,
): ExerciseWorkoutEntry {
  const entry = resolveWorkoutEntry(data, ready);
  const action = (kind: ExerciseWorkoutEntry['kind'], label: string, note = ''): ExerciseWorkoutEntry =>
    ({ kind, label, note, choices: [], preferredInstanceId: undefined });
  if (entry.kind === 'restoring') return action('restoring', entry.label, '训练数据仍在恢复，请稍后再试。');
  if (entry.kind === 'resume' && entry.pendingSave) return action('resume', entry.label, '请先保存上次打卡。');
  const draft = workoutDraftForEntry(data);
  if (!exerciseId) return draft ? action('resume', entry.label, '已有训练草稿，请先继续本次训练。') : action('start-free', '马上记一组');
  const choices = draft?.exercises.flatMap((row, index) => row.exerciseId === exerciseId
    ? [{ exerciseInstanceId: row.exerciseInstanceId, order: index + 1, confirmedSets: countConfirmedWorkoutSets([row]) }] : []) ?? [];
  const paused = draft && (draft.pausedAt || draft.id === data.pendingWorkoutPauseSaveId);
  if (choices.length) {
    const preferred = origin?.workout === draft?.id && choices.some((choice) => choice.exerciseInstanceId === origin?.instance)
      ? origin?.instance : choices.length === 1 ? choices[0]?.exerciseInstanceId : undefined;
    return {
      kind: 'locate', label: '回到本次动作', choices, preferredInstanceId: preferred,
      note: paused ? '当前只能查看。继续训练并保存计时状态后才能填写。' : '',
    };
  }
  if (paused) return action('resume', draft.pausedAt ? '查看已暂停的训练' : '继续保存计时', '请先恢复训练并保存计时状态，再加入动作。');
  const catalog = exerciseCatalog(data.customExercises);
  if (!catalog.selectableById.has(exerciseId)) {
    return action('blocked', '暂时不能记录', catalog.byId.has(exerciseId) ? '动作已归档，仍可查看历史。' : '未找到动作，请重新选择。');
  }
  const eligible = draft?.source === 'plan' ? workoutAdditionEligibility : freeWorkoutAdditionEligibility;
  const result = eligible({ candidateExerciseId: exerciseId, profile: data.profile, ...(draft?.conditions ? { conditions: draft.conditions } : {}) }, catalog);
  if (!result.eligible) return action('blocked', '暂时不能记录', result.reason);
  if (draft) return action('add', '加入本次训练', result.reason);
  const note = [data.plans.length ? '自由训练，不推进计划' : '', result.reason].filter(Boolean).join(' · ');
  return action('start-free', '用这个动作记一组', note);
}

export type ExerciseEntryRequest =
  | { exerciseId: string; instance?: string; origin?: WorkoutTeachingOrigin }
  | { initialIds: readonly string[] };

export interface WorkoutEntryTarget {
  draftId: string;
  instance?: string;
}

type ExerciseEntryCommands = ExerciseEntryData & {
  startFreeWorkoutWithExercises(ids: readonly string[], selection: ExerciseSelection & { completeOnboarding?: boolean }): Promise<WorkoutStartResult>;
  addWorkoutEntryExercise(draft: WorkoutDraft, exerciseId: string, selection: ExerciseSelection): Promise<WorkoutDraftEditResult>;
};

/** 打开选择器时仅保留判定依据。提交时重读当前目录、偏好及同一份草稿，成功落盘后才导航。 */
export function createExerciseWorkoutLauncher(
  read: () => { data: ExerciseEntryCommands; ready: boolean },
  afterNavigationFrame: (release: () => void) => void,
) {
  let busy = false;
  return async (expected: ExerciseEntryData, request: ExerciseEntryRequest, navigate: (target: WorkoutEntryTarget) => void): Promise<string | undefined> => {
    if (busy) return '正在打开训练，请稍候。';
    const { data, ready } = read();
    const onboarding = 'initialIds' in request;
    const ids = onboarding ? request.initialIds : [request.exerciseId];
    const first = ids[0];
    if (!first) return '请先选择要记录的动作。';
    const entry = resolveExerciseWorkoutEntry(data, ready, first, onboarding ? undefined : request.origin);
    if (entry.kind === 'restoring') return entry.note;
    const draft = workoutDraftForEntry(data);
    if (draft !== workoutDraftForEntry(expected) || (onboarding && draft)) return '当前训练草稿已变化，请重新选择。';
    if (entry.kind === 'blocked') return entry.note;
    if (!onboarding && request.instance && entry.kind !== 'locate') return '本次动作已变化，请重新选择。';
    if (entry.kind !== 'locate' && entry.kind !== 'resume') {
      if (expected.profile !== data.profile) return '训练偏好已变化，请重新选择。';
      if (expected.customExercises !== data.customExercises) return '动作资料已变化或已归档，请重新选择。';
    }
    busy = true;
    let opened = false;
    try {
      const selection = { profile: data.profile, customExercises: data.customExercises };
      let target: WorkoutEntryTarget;
      if (draft && entry.kind === 'resume') target = { draftId: draft.id };
      else if (draft && entry.kind === 'locate') {
        const instance = (!onboarding && request.instance) || entry.preferredInstanceId;
        if (!instance || !entry.choices.some((choice) => choice.exerciseInstanceId === instance)) return '请选择本次训练中的对应动作。';
        target = { draftId: draft.id, instance };
      } else if (draft) {
        const added = await data.addWorkoutEntryExercise(draft, first, selection);
        if (added.status === 'blocked') return added.message;
        const row = added.draft.exercises[draft.exercises.length];
        if (!row || row.exerciseId !== first) return '本次动作已变化，请重新核对。';
        target = { draftId: draft.id, instance: row.exerciseInstanceId };
      } else {
        const started = await data.startFreeWorkoutWithExercises(ids, { ...selection, ...(onboarding ? { completeOnboarding: true } : {}) });
        if (started.status === 'blocked') return started.message;
        const current = read().data.activeWorkout;
        const row = current?.exercises[0];
        if (started.status !== 'started' || current?.id !== started.draftId || !row || row.exerciseId !== first) return '训练草稿已变化，请重新查看。';
        target = { draftId: started.draftId, instance: row.exerciseInstanceId };
      }
      navigate(target);
      afterNavigationFrame(() => { busy = false; });
      opened = true;
    } catch {
      return '暂时无法打开训练，请核对草稿后重试。';
    } finally {
      if (!opened) busy = false;
    }
  };
}

/** 外部定位只改变查看位置。当前组、休息和超级组轮次仍由训练草稿计算。 */
export function workoutEntryPosition(
  draft: WorkoutDraft | null, draftId: string | undefined, instance: string | undefined, readOnly: boolean,
) {
  if (!draft || draft.id !== draftId || !instance) return;
  const row = draft.exercises.find((exercise) => exercise.exerciseInstanceId === instance);
  if (!row) return;
  const paused = readOnly || !!draft.pausedAt;
  const set = paused || row.finish ? undefined : row.sets.find(({ confirmedAt }) => confirmedAt === undefined);
  return {
    instance, anchor: paused ? 'paused-' + instance : set?.id ?? instance,
    field: !set ? undefined : set.type === 'timed' ? 'durationSeconds' as const : 'weightKg' as const,
  };
}
