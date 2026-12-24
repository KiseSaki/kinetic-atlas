import { exerciseById, exercises, getExerciseSourceConflict } from '@/data';
import { exerciseCatalog, isCustomExerciseItem, type ExerciseCatalog } from '@/services/custom-exercise-service';
import { exercisePurpose } from '@/services/exercise-service';
import { previewPlanEdit, validatePlanEditor, type PlanEditPreview } from '@/services/plan-editor-service';
import { isRecommendationCandidate, rankExercises, recommendationNotice } from '@/services/recommendation-service';
import { DEFAULT_REST_TARGET_SECONDS, validatePrescription } from '@/services/training-cycle-service';
import { workoutReplacementEligibility } from '@/services/workout-exercise-eligibility';
import type { NormalizedExercise } from '@/types/exercise';
import type { UserProfile } from '@/types/profile';
import type { ExercisePrescription, PlanExercise, PlanSession, TrainingPlan, WorkoutDraft } from '@/types/training';
import { bodyPartLabels } from '@/utils/labels';

const CANDIDATE_LIMIT = 4;
const REQUEST_ROW_LIMIT = 56;
const REPLY_LENGTH_LIMIT = 20_000;
export const AI_PLAN_CHANGE_MARKER = '本机计划变更范围（JSON）';
export const AI_PLAN_CHANGE_PURPOSE_LIMIT = 240;
export const DEFAULT_AI_PLAN_CHANGE_PURPOSE = '在保留计划主练目标的前提下，优化组次与动作安排。';

type NumericPrescription = Omit<ExercisePrescription, 'note'>;
type ChangeOperation =
  | { kind: 'add'; session: string; exerciseId: string }
  | { kind: 'remove'; session: string; row: string }
  | { kind: 'replace'; session: string; row: string; exerciseId: string }
  | { kind: 'move'; session: string; row: string; toIndex: number }
  | { kind: 'prescription'; session: string; row: string; prescription: Partial<NumericPrescription> };
interface CheckedChange {
  id: string;
  reason: string;
  operation: ChangeOperation;
}

export interface AIPlanChangeIntent {
  readonly plan: TrainingPlan;
}

export interface AIPlanChangeProposal {
  readonly intent: AIPlanChangeIntent;
  readonly changes: readonly { id: string; sessionName: string; sessionNumber: number; title: string; details: string; reason: string }[];
}

function publicExercise(exercise: NormalizedExercise, profile: UserProfile) {
  const { id, chineseName, equipment, target, movementPatterns } = exercise;
  const notice = recommendationNotice(exercise, profile);
  return { id, name: chineseName, equipment, target, movementPatterns, ...(notice ? { notice } : {}) };
}

interface ModelRow {
  readonly key: string;
  readonly locked: boolean;
  readonly exercise?: ReturnType<typeof publicExercise>;
  readonly prescription: NumericPrescription;
  readonly replacements: readonly ReturnType<typeof publicExercise>[];
}
interface ModelSession {
  readonly key: string;
  readonly number: number;
  readonly editable: boolean;
  readonly rows: readonly ModelRow[];
  readonly additions: readonly ReturnType<typeof publicExercise>[];
}
interface PlanChangeSnapshot {
  profile: UserProfile;
  draft: WorkoutDraft | null;
  catalog: ExerciseCatalog;
  data: { targetPlan: string; baseVersion: string; splitCount: number; goal: UserProfile['goal']; purpose: string; sessions: readonly ModelSession[] };
}

const intents = new WeakMap<AIPlanChangeIntent, PlanChangeSnapshot>();
const proposals = new WeakMap<AIPlanChangeProposal, readonly CheckedChange[]>();
let requestSequence = 0;

const numericFields = ['sets', 'repMin', 'repMax', 'durationSeconds', 'restSeconds'] as const;

export function aiPlanChangeLockKey(sessionId: string, rowId: string) {
  return JSON.stringify([sessionId, rowId]);
}

function plainPrescription(values: ExercisePrescription): NumericPrescription {
  const result: NumericPrescription = { sets: values.sets };
  for (const key of numericFields) if (values[key] !== undefined) result[key] = values[key];
  return result;
}

function additionPatterns(exercise: NormalizedExercise): readonly string[] {
  const { bodyPart, target, movementPatterns } = exercise;
  if (exercisePurpose(exercise) !== 'resistance') return [];
  // 上臂屈肘与伸肘分别核对，部位与器械相同仍不能混入候选。
  if (target === 'biceps') return movementPatterns.filter((pattern) => pattern === '屈肘');
  if (target === 'triceps') return movementPatterns.filter((pattern) => pattern === '伸肘');
  const legs = bodyPart === 'upper legs' || bodyPart === 'lower legs';
  return movementPatterns.filter((pattern) => pattern !== '其他' && (!legs || pattern !== '旋转'));
}

function additionTarget({ bodyPart, target }: NormalizedExercise) {
  return `${bodyPart}:${target}`;
}

function rankedAdditions(
  session: PlanSession, used: ReadonlySet<string>, eligible: NormalizedExercise[], profile: UserProfile, catalog: ExerciseCatalog,
) {
  const patternsByTarget = new Map<string, Set<string>>();
  for (const { exerciseId } of session.exercises) {
    const exercise = catalog.byId.get(exerciseId);
    if (!exercise || isCustomExerciseItem(exercise) || getExerciseSourceConflict(exerciseId)
      || exercise.bodyPart === 'unknown' || !Object.hasOwn(bodyPartLabels, exercise.bodyPart)
      || !exercise.target || exercise.target === 'unknown') continue;
    const key = additionTarget(exercise);
    const patterns = patternsByTarget.get(key) ?? new Set<string>();
    for (const pattern of additionPatterns(exercise)) patterns.add(pattern);
    if (patterns.size) patternsByTarget.set(key, patterns);
  }
  const matches = eligible.filter((exercise) => {
    const patterns = patternsByTarget.get(additionTarget(exercise));
    return patterns && !used.has(exercise.id) && additionPatterns(exercise).some((pattern) => patterns.has(pattern));
  });
  const ranked = rankExercises(matches, profile.goal, profile, matches.length).map(({ exercise }) => exercise);
  const bodyParts = new Set<string>();
  const representatives = new Set<NormalizedExercise>();
  for (const exercise of ranked) {
    if (bodyParts.has(exercise.bodyPart)) continue;
    representatives.add(exercise);
    bodyParts.add(exercise.bodyPart);
    if (representatives.size === CANDIDATE_LIMIT) break;
  }
  return [...representatives, ...ranked.filter((exercise) => !representatives.has(exercise))]
    .slice(0, CANDIDATE_LIMIT).map((exercise) => publicExercise(exercise, profile));
}

export function buildAIPlanChangeIntent(
  plan: TrainingPlan, profile: UserProfile, draft: WorkoutDraft | null, lockedRowIds: readonly string[], catalog = exerciseCatalog(),
  { purpose, sessionIds }: { purpose?: string; sessionIds?: readonly string[] } = {},
): AIPlanChangeIntent | null {
  if (plan.archivedAt || !plan.sessions[plan.currentSessionIndex] || validatePlanEditor(plan, catalog, plan)) return null;
  const requestedPurpose = purpose?.trim() || DEFAULT_AI_PLAN_CHANGE_PURPOSE;
  if (Array.from(requestedPurpose).length > AI_PLAN_CHANGE_PURPOSE_LIMIT) return null;
  const requestedSessions = plan.sessions.flatMap((session, index) =>
    !sessionIds || sessionIds.includes(session.id) ? [{ session, number: index + 1 }] : []);
  if (!requestedSessions.length || sessionIds && requestedSessions.length !== sessionIds.length
    || requestedSessions.reduce((count, { session }) => count + session.exercises.length, 0) > REQUEST_ROW_LIMIT) return null;
  const locked = new Set(lockedRowIds);
  const eligible = exercises.filter((exercise) => isRecommendationCandidate(exercise, profile));
  const sessions = requestedSessions.map(({ session, number }): ModelSession => {
    const key = `s${number}`;
    const editable = !(draft?.source === 'plan' && draft.planId === plan.id && draft.planSessionId === session.id);
    const used = new Set(session.exercises.map(({ exerciseId }) => exerciseId));
    const grouped = new Set(session.supersets?.flatMap(({ exerciseIds }) => exerciseIds));
    const additions = editable ? rankedAdditions(session, used, eligible, profile, catalog) : [];
    const rows = session.exercises.map((row, rowIndex): ModelRow => {
      const original = exerciseById.get(row.exerciseId);
      const lockedRow = !editable || !original || locked.has(aiPlanChangeLockKey(session.id, row.id)) || grouped.has(row.id);
      const replacements = lockedRow ? [] : rankExercises(eligible.filter((item) =>
        !used.has(item.id) && workoutReplacementEligibility({ originalExerciseId: row.exerciseId, candidateExerciseId: item.id, profile }, catalog).eligible),
      profile.goal, profile, CANDIDATE_LIMIT).map(({ exercise }) => publicExercise(exercise, profile));
      return {
        key: `${key}-r${rowIndex + 1}`, locked: lockedRow, prescription: plainPrescription(row.prescription), replacements,
        ...(original ? { exercise: publicExercise(original, profile) } : {}),
      };
    });
    return { key, number, rows, additions, editable };
  });
  const intent = Object.freeze({ plan });
  intents.set(intent, { profile, draft, catalog, data: {
    targetPlan: '当前计划', baseVersion: `v${++requestSequence}`, splitCount: plan.splitCount, goal: profile.goal, purpose: requestedPurpose, sessions,
  } });
  return intent;
}

export function aiPlanChangeRequestData(intent: AIPlanChangeIntent) {
  const data = intents.get(intent)?.data;
  if (!data) return null;
  const json = JSON.stringify(data);
  // 按实际发送的 JSON 生成一份只读预览，不暴露回复校验使用的内部候选。
  const { sessions: units } = JSON.parse(json, (_key, value: unknown) =>
    value && typeof value === 'object' ? Object.freeze(value) : value) as PlanChangeSnapshot['data'];
  return {
    json, purpose: data.purpose, units, sessions: data.sessions.length,
    lockedRows: data.sessions.flatMap(({ rows }) => rows).filter(({ locked }) => locked).length,
  };
}

export function isAIPlanChangeCurrent(intent: AIPlanChangeIntent, plans: readonly TrainingPlan[], profile: UserProfile, draft: WorkoutDraft | null) {
  const snapshot = intents.get(intent);
  return !!snapshot && draft === snapshot.draft && profile === snapshot.profile && !intent.plan.archivedAt
    && plans.filter(({ id }) => id === intent.plan.id).length === 1 && plans.includes(intent.plan);
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function only(value: Record<string, unknown>, keys: readonly string[]) {
  return Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function numericPatch(value: unknown, source: NumericPrescription): Partial<NumericPrescription> | null {
  if (!record(value) || !Object.keys(value).length) return null;
  const result: Partial<NumericPrescription> = {};
  for (const [key, number] of Object.entries(value)) {
    if (!numericFields.includes(key as typeof numericFields[number]) || typeof number !== 'number' || !Number.isSafeInteger(number)
      || number < (key === 'restSeconds' ? 0 : 1) || (key === 'sets' && number > 20)
      || (key === 'durationSeconds' && source.durationSeconds === undefined)
      || ((key === 'repMin' || key === 'repMax') && source.durationSeconds !== undefined)) return null;
    result[key as keyof NumericPrescription] = number;
  }
  return validatePrescription({ ...source, ...result }).valid ? result : null;
}

function parseOperation(value: Record<string, unknown>, session: ModelSession): ChangeOperation | null {
  const { kind, row, exerciseId, toIndex } = value;
  if (kind === 'add' && only(value, ['kind', 'session', 'exerciseId', 'reason']) && typeof exerciseId === 'string'
    && session.additions.some(({ id }) => id === exerciseId)) return { kind, session: session.key, exerciseId };
  if (typeof row !== 'string') return null;
  const source = session.rows.find(({ key }) => key === row);
  if (!source || source.locked) return null;
  const common = ['kind', 'session', 'row', 'reason'];
  if (kind === 'remove' && only(value, common)) return { kind, session: session.key, row };
  if (kind === 'replace' && only(value, [...common, 'exerciseId']) && typeof exerciseId === 'string'
    && source.replacements.some(({ id }) => id === exerciseId)) return { kind, session: session.key, row, exerciseId };
  if (kind === 'move' && only(value, [...common, 'toIndex']) && typeof toIndex === 'number'
    && Number.isInteger(toIndex) && toIndex >= 0 && toIndex < session.rows.length && session.rows[toIndex] !== source) return { kind, session: session.key, row, toIndex };
  if (kind !== 'prescription' || !only(value, [...common, 'prescription'])) return null;
  const prescription = numericPatch(value.prescription, source.prescription);
  return prescription ? { kind, session: session.key, row, prescription } : null;
}

export function formatAIPlanPrescription(prescription: ExercisePrescription) {
  const { durationSeconds, repMin, repMax } = prescription;
  const count = repMin !== undefined && repMax !== undefined && repMin !== repMax ? `${repMin}–${repMax}` : repMin ?? repMax;
  const target = durationSeconds !== undefined ? `${durationSeconds} 秒` : count !== undefined ? `${count} 次` : '';
  const rest = prescription.restSeconds === undefined ? `默认休息 ${DEFAULT_REST_TARGET_SECONDS} 秒`
    : prescription.restSeconds === 0 ? '无组间休息' : `休息 ${prescription.restSeconds} 秒`;
  return `${prescription.sets} 组${target ? ` × ${target}` : ''}，${rest}`;
}

function actionName(id: string) {
  return exerciseById.get(id)?.chineseName ?? '自定义动作';
}

function describeChange(change: CheckedChange, plan: TrainingPlan, snapshot: PlanChangeSnapshot) {
  const { operation, reason, id } = change;
  const scope = snapshot.data.sessions.find(({ key }) => key === operation.session)!;
  const session = plan.sessions[scope.number - 1]!;
  const sessionName = session.name.trim() || `第 ${scope.number} 练`;
  const common = { id, sessionName, sessionNumber: scope.number, reason };
  const candidate = 'exerciseId' in operation ? exerciseById.get(operation.exerciseId) : undefined;
  const notice = candidate ? recommendationNotice(candidate, snapshot.profile) : '';
  const limitation = notice ? ` · ${notice}` : '';
  if (operation.kind === 'add') return {
    ...common, title: '添加动作', details: `${actionName(operation.exerciseId)} · ${formatAIPlanPrescription({ sets: 3, repMin: 8, repMax: 12 })}${limitation}`,
  };
  const index = scope.rows.findIndex(({ key }) => key === operation.row);
  const current = session.exercises[index]!;
  const name = actionName(current.exerciseId);
  if (operation.kind === 'remove') return { ...common, title: '移除动作', details: `${name} · ${formatAIPlanPrescription(current.prescription)}` };
  if (operation.kind === 'replace') return {
    ...common, title: '替换动作', details: `${name} → ${actionName(operation.exerciseId)} · ${formatAIPlanPrescription(current.prescription)}${limitation}`,
  };
  if (operation.kind === 'move') return { ...common, title: '调整顺序', details: `${name} · 第 ${index + 1} 项 → 第 ${operation.toIndex + 1} 项` };
  return {
    ...common, title: '调整组次', details: `${name} · ${formatAIPlanPrescription(current.prescription)} → ${formatAIPlanPrescription({ ...current.prescription, ...operation.prescription })}`,
  };
}

function derivePlan(intent: AIPlanChangeIntent, snapshot: PlanChangeSnapshot, changes: readonly CheckedChange[], catalog: ExerciseCatalog):
  { status: 'ready'; preview: PlanEditPreview } | { status: 'blocked'; message: string } {
  const sessions: PlanSession[] = [];
  for (const [index, session] of intent.plan.sessions.entries()) {
    const scope = snapshot.data.sessions.find(({ number }) => number === index + 1);
    if (!scope) { sessions.push(session); continue; }
    const operations = changes.filter(({ operation }) => operation.session === scope.key);
    if (!operations.length) { sessions.push(session); continue; }
    const exercises = [...session.exercises];
    for (const { operation, id } of operations) {
      if (operation.kind === 'add') {
        let rowId = `assistant-${scope.key}-${id}`;
        while (exercises.some((row) => row.id === rowId)) rowId += '-next';
        const row: PlanExercise = { id: rowId, exerciseId: operation.exerciseId, order: exercises.length, prescription: { sets: 3, repMin: 8, repMax: 12 } };
        exercises.push(row);
        continue;
      }
      const sourceIndex = scope.rows.findIndex(({ key }) => key === operation.row);
      const original = session.exercises[sourceIndex]!;
      const at = exercises.findIndex(({ id: rowId }) => rowId === original.id);
      if (at < 0) return { status: 'blocked', message: '选中的变更操作存在冲突。' };
      const existing = exercises[at]!;
      if (operation.kind === 'remove') exercises.splice(at, 1);
      else if (operation.kind === 'replace') exercises[at] = { ...existing, exerciseId: operation.exerciseId };
      else if (operation.kind === 'move') {
        if (operation.toIndex >= exercises.length) return { status: 'blocked', message: '调整后的位置无效，请取消一个相冲突的变更。' };
        exercises.splice(at, 1);
        exercises.splice(operation.toIndex, 0, existing);
      } else exercises[at] = { ...existing, prescription: { ...existing.prescription, ...operation.prescription } };
    }
    if (scope.rows.some(({ locked }, position) => locked && exercises[position] !== session.exercises[position])) {
      return { status: 'blocked', message: '该变更会移动已锁定动作，请重新选择。' };
    }
    sessions.push({ ...session, exercises });
  }
  const result = previewPlanEdit(intent.plan, { name: intent.plan.name, splitCount: intent.plan.splitCount, sessions }, snapshot.draft, catalog);
  return result.status === 'ready' && result.preview.affectedDraft ? { status: 'blocked', message: '选中变更会影响进行中的训练，无法应用这一版本。' } : result;
}

/** 模型只能返回已发送的计划别名、版本、同单元操作和理由。整个回包先过完整计划校验。 */
export function validateAIPlanChangeReply(intent: AIPlanChangeIntent, text: string): AIPlanChangeProposal | null {
  const snapshot = intents.get(intent);
  if (!snapshot || text.length > REPLY_LENGTH_LIMIT) return null;
  let value: unknown;
  try { value = JSON.parse(text); } catch { return null; }
  if (!record(value) || !only(value, ['targetPlan', 'baseVersion', 'changes']) || value.targetPlan !== snapshot.data.targetPlan
    || value.baseVersion !== snapshot.data.baseVersion || !Array.isArray(value.changes) || value.changes.length > 24) return null;
  const operations: CheckedChange[] = [];
  const used = new Set<string>();
  for (const [index, change] of value.changes.entries()) {
    if (!record(change) || typeof change.reason !== 'string' || !change.reason.trim() || change.reason.length > 280) return null;
    const session = snapshot.data.sessions.find(({ key, editable }) => editable && key === change.session);
    if (!session) return null;
    const operation = parseOperation(change, session);
    if (!operation) return null;
    const key = 'row' in operation ? operation.row : `${operation.session}:${operation.exerciseId}`;
    if (used.has(key)) return null;
    used.add(key);
    operations.push({ id: `c${index + 1}`, reason: change.reason.trim(), operation });
  }
  if (derivePlan(intent, snapshot, operations, snapshot.catalog).status === 'blocked') return null;
  const proposal = Object.freeze({
    intent, changes: Object.freeze(operations.map((change) => Object.freeze(describeChange(change, intent.plan, snapshot)))),
  });
  proposals.set(proposal, operations);
  return proposal;
}

export function reviewAIPlanChanges(
  proposal: AIPlanChangeProposal, selectedIds: readonly string[], catalog: ExerciseCatalog = exerciseCatalog(),
) {
  const changes = proposals.get(proposal);
  const snapshot = intents.get(proposal.intent);
  const ids = new Set(selectedIds);
  if (!snapshot || !changes || !ids.size || ids.size !== selectedIds.length || [...ids].some((id) => !changes.some((change) => change.id === id))) {
    return { status: 'blocked' as const, message: '请选择需要应用的有效变更。' };
  }
  return derivePlan(proposal.intent, snapshot, changes.filter(({ id }) => ids.has(id)), catalog);
}
