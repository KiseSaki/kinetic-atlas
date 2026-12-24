import { exerciseCatalog } from '@/services/custom-exercise-service';
import { canPickPlanExercise } from '@/services/exercise-picker-service';
import { validatePlanInputIssue, type PlanEditorIssue, type PlanEditorNumberField } from '@/services/training-cycle-service';
import { samePlanSupersets } from '@/services/workout-superset-service';
import type { ExercisePrescription, PlanExercise, PlanSession, SplitCount, TrainingPlan, WorkoutDraft } from '@/types/training';
import type { UserProfile } from '@/types/profile';

export type { PlanEditorIssue, PlanEditorNumberField } from '@/services/training-cycle-service';

export interface PlanEditorInput {
  name: string;
  splitCount: SplitCount;
  sessions: PlanSession[];
}

export function createBlankPlanEditorInput(splitCount: SplitCount): PlanEditorInput {
  return {
    name: '',
    splitCount,
    sessions: Array.from({ length: splitCount }, (_, order) => ({
      id: `new-session-${order}`, order, name: `第 ${order + 1} 练`, exercises: [],
    })),
  };
}

export interface PlanEditPreview {
  base: TrainingPlan;
  plan: TrainingPlan;
  changes: {
    renamed: boolean;
    addedSessions: string[];
    removedSessions: string[];
    changedSessions: string[];
    orderChanged: boolean;
    nextSessionChanged: boolean;
  };
  affectedDraft?: WorkoutDraft;
}

export type PlanEditPreviewResult = { status: 'ready'; preview: PlanEditPreview } | { status: 'blocked'; message: string; issue?: PlanEditorIssue };
export type PlanEditSaveResult = { status: 'saved' | 'unchanged'; plan: TrainingPlan } | { status: 'blocked'; message: string };

type PlanEditorNumberResult = { kind: 'value'; value: number } | { kind: 'empty' } | { kind: 'invalid'; reason: string };

export function parsePlanEditorNumber(field: PlanEditorNumberField, text: string): PlanEditorNumberResult {
  const normalized = text.normalize('NFKC').trim();
  if (normalized === '' && field !== 'sets') return { kind: 'empty' };
  const value = Number(normalized);
  const minimum = field === 'restSeconds' ? 0 : 1;
  if (!/^\d+$/.test(normalized) || !Number.isSafeInteger(value) || value < minimum || (field === 'sets' && value > 20)) {
    const reason = field === 'sets' ? '组数需为 1–20 的整数' : field === 'restSeconds' ? '休息需为非负整数秒'
      : field === 'durationSeconds' ? '时长需为正整数秒' : '次数需为正整数';
    return { kind: 'invalid', reason };
  }
  return { kind: 'value', value };
}

export function validatePlanEditor(input: PlanEditorInput, catalog = exerciseCatalog(), base?: Pick<TrainingPlan, 'sessions'>): PlanEditorIssue | null {
  return validatePlanInputIssue(input, (id, sessionId, rowId) => catalog.selectableById.has(id)
    || (catalog.byId.has(id) && !!base?.sessions.find((session) => session.id === sessionId)
      ?.exercises.some((exercise) => exercise.id === rowId && exercise.exerciseId === id)));
}

/** 数组顺序即编辑顺序，重新编号时保留原单元和动作行身份。 */
export function normalizePlanEditorSessions(sessions: readonly PlanSession[]): PlanSession[] {
  return sessions.map((session, index) => {
    const exercises = session.exercises.map((exercise, order) => exercise.order === order ? exercise : { ...exercise, order });
    return session.order === index && exercises.every((exercise, order) => exercise === session.exercises[order])
      ? session : { ...session, order: index, exercises };
  });
}

export function makePlanEditorExercise(session: PlanSession, exerciseId: string, catalog = exerciseCatalog()): PlanExercise {
  const type = catalog.selectableById.get(exerciseId)?.exerciseType;
  const prescription = type === 'cardio' || type === 'mobility' ? { sets: 3, durationSeconds: 30 } : { sets: 3, repMin: 8, repMax: 12 };
  const baseId = `px-${session.id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const ids = new Set(session.exercises.map(({ id }) => id));
  let id = baseId;
  for (let suffix = 1; ids.has(id); suffix += 1) id = `${baseId}-${suffix}`;
  return { id, exerciseId, order: session.exercises.length, prescription };
}

/** 多选确认后按用户顺序添加；已有动作和同批重复不新增，也不改其处方。 */
export function appendPlanEditorExercises(
  session: PlanSession, exerciseIds: readonly string[], catalog = exerciseCatalog(), profile?: UserProfile,
): { status: 'ready'; session: PlanSession } | { status: 'blocked'; message: string } {
  const existing = new Set(session.exercises.map(({ exerciseId }) => exerciseId));
  const additions = [...new Set(exerciseIds)].filter((id) => !existing.has(id));
  for (const id of additions) {
    const exercise = catalog.selectableById.get(id);
    if (!exercise) return { status: 'blocked', message: '有动作已归档或不可选，请重新选择。' };
    if (profile && !canPickPlanExercise(exercise, profile)) return { status: 'blocked', message: `「${exercise.chineseName}」命中你设定的排除项，请重新选择。` };
  }
  if (!additions.length) return { status: 'ready', session };
  const added = { ...session, exercises: [...session.exercises] };
  for (const id of additions) added.exercises.push(makePlanEditorExercise(added, id, catalog));
  return { status: 'ready', session: added };
}

export function planSections(plans: readonly TrainingPlan[], activePlanId: string | null) {
  const active = plans.find(({ id, archivedAt }) => id === activePlanId && !archivedAt) ?? null;
  return { active, other: plans.filter((plan) => !plan.archivedAt && plan !== active), archived: plans.filter(({ archivedAt }) => !!archivedAt) };
}

function samePrescription(left: ExercisePrescription, right: ExercisePrescription): boolean {
  return left.sets === right.sets && left.repMin === right.repMin && left.repMax === right.repMax
    && left.durationSeconds === right.durationSeconds && left.restSeconds === right.restSeconds && left.note === right.note;
}

function sameExercises(left: PlanSession, right: PlanSession): boolean {
  return samePlanSupersets(left.supersets, right.supersets) && left.exercises.length === right.exercises.length && left.exercises.every((exercise, index) => {
    const next = right.exercises[index];
    return next !== undefined && exercise.id === next.id && exercise.exerciseId === next.exerciseId && exercise.order === next.order
      && samePrescription(exercise.prescription, next.prescription);
  });
}

/** 改名等只影响后续显示；在途单元的动作、处方和循环绑定变化需明确处理草稿。 */
export function planEditAffectsDraft(base: TrainingPlan, next: TrainingPlan, draft: WorkoutDraft | null | undefined): boolean {
  if (draft?.source !== 'plan' || draft.planId !== base.id) return false;
  const original = base.sessions.find(({ id }) => id === draft.planSessionId);
  const edited = next.sessions.find(({ id }) => id === draft.planSessionId);
  return base.splitCount !== next.splitCount || base.currentSessionIndex !== next.currentSessionIndex || base.cycleNumber !== next.cycleNumber
    || base.sessions[base.currentSessionIndex]?.id !== next.sessions[next.currentSessionIndex]?.id
    || (original ? !edited || Boolean(original.isDeload) !== Boolean(edited.isDeload) || !sameExercises(original, edited) : edited !== undefined);
}

export function hasPlanEditChanges({ renamed, addedSessions, removedSessions, changedSessions, orderChanged, nextSessionChanged }: PlanEditPreview['changes']): boolean {
  return renamed || addedSessions.length > 0 || removedSessions.length > 0 || changedSessions.length > 0 || orderChanged || nextSessionChanged;
}

export function previewPlanEdit(base: TrainingPlan, input: PlanEditorInput, draft?: WorkoutDraft | null, catalog = exerciseCatalog()): PlanEditPreviewResult {
  const issue = validatePlanEditor(input, catalog, base);
  if (issue) return { status: 'blocked', message: issue.message, issue };
  const sessions = normalizePlanEditorSessions(input.sessions).map((session, index) => {
    const name = session.name.trim() || `第 ${index + 1} 练`;
    return name === session.name ? session : { ...session, name };
  });
  const nextId = base.sessions[base.currentSessionIndex]?.id;
  const sameNextIndex = sessions.findIndex(({ id }) => id === nextId);
  const currentSessionIndex = sameNextIndex < 0 ? Math.max(0, Math.min(base.currentSessionIndex, sessions.length - 1)) : sameNextIndex;
  const plan = { ...base, name: input.name.trim(), splitCount: input.splitCount, sessions, currentSessionIndex };
  const prior = new Map(base.sessions.map((session) => [session.id, session]));
  const edited = new Map(sessions.map((session) => [session.id, session]));
  const changedSessions = sessions.filter((session) => {
    const old = prior.get(session.id);
    return old && (old.name !== session.name || Boolean(old.isDeload) !== Boolean(session.isDeload) || !sameExercises(old, session));
  }).map(({ id }) => id);
  return {
    status: 'ready', preview: {
      base, plan,
      changes: {
        renamed: plan.name !== base.name,
        addedSessions: sessions.filter(({ id }) => !prior.has(id)).map(({ id }) => id),
        removedSessions: base.sessions.filter(({ id }) => !edited.has(id)).map(({ id }) => id),
        changedSessions,
        orderChanged: sessions.some(({ id }, index) => prior.has(id) && (base.sessions[index]?.id !== id || prior.get(id)?.order !== index)),
        nextSessionChanged: currentSessionIndex !== base.currentSessionIndex || sessions[currentSessionIndex]?.id !== nextId,
      },
      ...(draft && planEditAffectsDraft(base, plan, draft) ? { affectedDraft: draft } : {}),
    },
  };
}
