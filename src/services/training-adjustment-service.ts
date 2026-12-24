import { exerciseById, exercises } from '@/data';
import { exerciseCatalog, isCustomExerciseItem } from '@/services/custom-exercise-service';
import { isExerciseFacilityAvailability, type ExerciseFacilityAvailability } from '@/services/exercise-facility-service';
import type { PlanEditorInput } from '@/services/plan-editor-service';
import { isRecommendationCandidate, rankExercises, recommendationNotice } from '@/services/recommendation-service';
import { createTemplatePreview, getTemplateCandidates, type PlanTemplate, type TemplateGoal } from '@/services/template-service';
import { isSplitCount, validatePrescription } from '@/services/training-cycle-service';
import { fitSessionSets, sessionSeconds, type ShortStrategy } from '@/services/training-time-service';
import { workoutAdditionEligibility, workoutConditionsProfile, workoutReplacementEligibility } from '@/services/workout-exercise-eligibility';
import { createWorkoutTargetSnapshot } from '@/services/workout-goal-service';
import type { WorkoutLogHistory } from '@/services/workout-log-revision-service';
import { isPlanSupersets } from '@/services/workout-superset-service';
import { workoutTargetReference, type WorkoutTargetBasis, type WorkoutTargetReference, type WorkoutTargetRule } from '@/services/workout-target-service';
import type { CustomExercise, NormalizedExercise } from '@/types/exercise';
import type { UserProfile } from '@/types/profile';
import type { ExercisePrescription, PlanSuperset, SplitCount, TrainingPlan, WorkoutConditions, WorkoutLog } from '@/types/training';
import { equipmentLabel } from '@/utils/labels';

const MAX_MINUTES = 240;
const MODEL_CANDIDATES_PER_ROW = 5;
const MODEL_RESPONSE_LIMIT = 24_000;
const TIME_OMISSION = '按本次可用时间省略。';

export interface TrainingAdjustmentRow {
  readonly slotId: string;
  readonly sourceRowId?: string;
  readonly originalExerciseId?: string;
  readonly exerciseId: string;
  readonly prescription: Readonly<ExercisePrescription>;
  readonly originalSets: number;
  readonly locked: boolean;
  readonly alternatives: readonly NormalizedExercise[];
  readonly notice?: string;
  readonly replacementReason?: string;
  readonly reference?: WorkoutTargetReference;
}

interface OmittedRow {
  readonly slotId: string;
  readonly sourceRowId?: string;
  readonly originalExerciseId?: string;
  readonly label: string;
  readonly reason: string;
  readonly originalSets: number;
}

interface AdjustmentSession {
  readonly name: string;
  readonly isDeload?: boolean;
  readonly rows: readonly TrainingAdjustmentRow[];
  readonly omittedRows: readonly OmittedRow[];
  readonly missingCount: number;
  readonly estimatedSeconds: number;
  readonly originalSeconds: number;
  readonly originalSets: number;
}

export interface TrainingAdjustmentPreview extends WorkoutConditions {
  readonly kind: 'session' | 'template';
  readonly name: string;
  readonly basePlan: TrainingPlan | null;
  readonly baseProfile: UserProfile;
  readonly splitCount: SplitCount | null;
  readonly minutes: number;
  readonly strategy: ShortStrategy;
  readonly goal: UserProfile['goal'];
  readonly sessions: readonly AdjustmentSession[];
  readonly assumptions: readonly string[];
  readonly warnings: readonly string[];
  readonly canApply: boolean;
}

export interface TrainingAdjustmentSuggestion {
  readonly slotId: string;
  readonly sessionIndex: number;
  readonly sessionName: string;
  readonly rowIndex: number;
  readonly originalExerciseId?: string;
  readonly before: TrainingAdjustmentRow;
  readonly after: TrainingAdjustmentRow;
}

type ChoiceResult = { status: 'ready'; preview: TrainingAdjustmentPreview } | { status: 'blocked'; message: string };

interface TrainingAdjustmentInput {
  scope: TrainingAdjustmentPreview['kind'];
  profile: UserProfile;
  minutes: number;
  strategy?: ShortStrategy;
  equipment: readonly string[];
  location?: UserProfile['location'];
  facilities?: ExerciseFacilityAvailability;
  venue?: object;
  lockedRowIds?: readonly string[];
  lockedChoices?: Readonly<Record<string, string>>;
  preferredChoices?: Readonly<Record<string, string>>;
  originalChoices?: Readonly<Record<string, string>>;
  customExercises?: readonly CustomExercise[];
  templateGoal?: TemplateGoal;
  plan?: TrainingPlan;
  template?: PlanTemplate;
  logs?: readonly WorkoutLog[];
  byLog?: WorkoutLogHistory['byLog'];
  ruleFor?: (basis: WorkoutTargetBasis) => WorkoutTargetRule | undefined;
}

type LocalTargets = Pick<TrainingAdjustmentInput, 'logs' | 'ruleFor' | 'byLog'>;
type AdjustmentProvenance = LocalTargets & { customExercises: readonly CustomExercise[]; venue?: object };
type UnreferencedRow = Omit<TrainingAdjustmentRow, 'reference'>;
interface OriginalAdjustmentRow {
  readonly slotId: string;
  readonly sourceRowId?: string;
  readonly originalExerciseId?: string;
  readonly label: string;
  readonly prescription: Readonly<ExercisePrescription>;
}
const revisions = new WeakMap<TrainingAdjustmentPreview, AdjustmentProvenance>();
// 每个发送前版本只接受最后一次通过整包校验的建议，纯解释同样替换旧建议。
const latestSuggestions = new WeakMap<TrainingAdjustmentPreview, {
  proposed: TrainingAdjustmentPreview;
  changes: readonly TrainingAdjustmentSuggestion[];
}>();

/** 仅本机核验场地版本，手选和模型排序沿用最初的档案引用。 */
export function trainingAdjustmentVenue(preview: TrainingAdjustmentPreview): object | undefined {
  return revisions.get(preview)?.venue;
}

/** 只摘取本次恢复所需的字段，不携带场地标识、名称和偏好。 */
export function trainingAdjustmentConditions({ location, equipment, facilities }: TrainingAdjustmentPreview): WorkoutConditions {
  return Object.freeze({ location, equipment, facilities });
}

const equipmentCatalog = new Set(exercises.map(({ equipment }) => equipment));
const assumptions = Object.freeze([
  '预留 3 分钟准备，每个动作预留 30 秒换位。', '有时长按处方秒数，按次数的组以每次约 4 秒和目标上限估算。',
  '普通动作按处方休息，未设置按 90 秒。超级组使用轮休，现场等候会改变实际用时。',
]);

export function trainingAdjustmentSlotId(sessionIndex: number, exerciseIndex: number) {
  return `s${sessionIndex + 1}-r${exerciseIndex + 1}`;
}

function prescriptionFields({ sets, repMin, repMax, durationSeconds, restSeconds }: ExercisePrescription): ExercisePrescription {
  return {
    sets, ...(repMin === undefined ? {} : { repMin }), ...(repMax === undefined ? {} : { repMax }),
    ...(durationSeconds === undefined ? {} : { durationSeconds }), ...(restSeconds === undefined ? {} : { restSeconds }),
  };
}

/** 先完成整练的取舍，再以与开练相同的最终处方判断每一行。 */
function adjustedTargets(preview: TrainingAdjustmentPreview) {
  const plan = preview.basePlan;
  const session = plan?.sessions[plan.currentSessionIndex];
  const rows = preview.sessions[0]?.rows;
  if (!preview.canApply || !plan || !session || !rows) return;
  const targetSnapshot = createWorkoutTargetSnapshot(plan, session, rows);
  return (row: TrainingAdjustmentRow): WorkoutTargetBasis | undefined => row.sourceRowId ? {
    plan, planId: plan.id, planSessionId: session.id, planExerciseId: row.sourceRowId, exerciseId: row.exerciseId,
    prescription: row.prescription, targetSnapshot,
  } : undefined;
}

export function trainingAdjustmentTargetBasis(preview: TrainingAdjustmentPreview, row: TrainingAdjustmentRow) {
  if (trainingAdjustmentWorkout(preview)?.includes(row)) return adjustedTargets(preview)?.(row);
}

function makeSession(
  name: string, originalRows: readonly OriginalAdjustmentRow[], eligibleRows: readonly UnreferencedRow[],
  omitted: Map<string, string>, input: TrainingAdjustmentInput, warnings: string[], supersets: readonly PlanSuperset[] = [], isDeload = false,
): AdjustmentSession {
  const originalSeconds = sessionSeconds(originalRows.filter(({ prescription }) => validatePrescription(prescription).valid), supersets);
  const budget = input.minutes * 60;
  const sets = fitSessionSets(eligibleRows, budget, input.strategy ?? 'priority', supersets);
  const rows = eligibleRows.flatMap((row, index) => {
    const count = sets[index]!;
    if (!count) {
      omitted.set(row.slotId, TIME_OMISSION);
      return [];
    }
    return [{ ...row, prescription: { ...row.prescription, sets: count } }];
  });
  const estimatedSeconds = sessionSeconds(rows, supersets);
  if (eligibleRows.some(({ locked }) => locked) && estimatedSeconds > budget) {
    warnings.push('锁定动作或所在超级组超过本次可用时间，请延长时间或解除锁定。');
  }
  const omittedRows = originalRows.flatMap(({ prescription, ...row }) => {
    const reason = omitted.get(row.slotId);
    return reason ? [{ ...row, originalSets: prescription.sets, reason }] : [];
  });
  return {
    name, rows, ...(isDeload ? { isDeload } : {}), omittedRows, missingCount: omittedRows.length, estimatedSeconds, originalSeconds,
    originalSets: originalRows.reduce((sum, { prescription }) => sum + prescription.sets, 0),
  };
}

function issuePreview(preview: TrainingAdjustmentPreview, provenance?: AdjustmentProvenance): TrainingAdjustmentPreview {
  const profile = workoutConditionsProfile(preview.baseProfile, preview);
  const targets = provenance?.logs && provenance.ruleFor ? adjustedTargets(preview) : undefined;
  const issued = Object.freeze({
    ...preview, equipment: Object.freeze([...preview.equipment]), warnings: Object.freeze([...preview.warnings]),
    sessions: Object.freeze(preview.sessions.map((session) => Object.freeze({
      ...session, omittedRows: Object.freeze(session.omittedRows.map((row) => Object.freeze(row))),
      rows: Object.freeze(session.rows.map(({ reference: _old, ...row }) => {
        const basis = targets?.(row);
        const rule = basis && provenance?.ruleFor?.(basis);
        const reference = basis && rule && provenance?.logs ? workoutTargetReference(provenance.logs, { ...basis, rule, byLog: provenance.byLog }) : null;
        const builtin = exerciseById.get(row.exerciseId);
        const notice = builtin ? recommendationNotice(builtin, profile, preview.facilities) : '自建动作的场地和动作模式需自行确认。';
        return Object.freeze({
          ...row, ...(reference ? { reference } : {}), ...(notice ? { notice } : {}),
          prescription: Object.freeze({ ...row.prescription }), alternatives: Object.freeze([...row.alternatives]),
        });
      })),
    }))),
  });
  // 模型给出的全选结果只作比较。用户选定后，才从发前版本生成可提交的预览。
  if (provenance) revisions.set(issued, provenance);
  return issued;
}

function currentUnitAdjustment(input: TrainingAdjustmentInput, conditions: WorkoutConditions, warnings: string[]): AdjustmentSession[] {
  const profile = workoutConditionsProfile(input.profile, conditions);
  const plan = input.plan;
  const current = plan?.sessions[plan.currentSessionIndex];
  if (!plan || plan.archivedAt || !current || !isSplitCount(plan.splitCount) || plan.sessions.length !== plan.splitCount
    || plan.sessions.filter(({ id }) => id === current.id).length !== 1
    || new Set(current.exercises.map(({ id }) => id)).size !== current.exercises.length) {
    warnings.push('当前计划或下一练无法唯一确定，请重新选择计划。');
    return [];
  }
  const catalog = exerciseCatalog(input.customExercises);
  const supersets = current.supersets ?? [];
  if (!isPlanSupersets(supersets, current.exercises.map(({ id }) => id))) {
    warnings.push('原计划的超级组成员或轮休不完整，请修正计划后重新预览。');
    return [];
  }
  const available = exercises.filter((exercise) => isRecommendationCandidate(exercise, profile, conditions.facilities));
  const lockedOriginals = new Set(input.lockedRowIds ?? []);
  const source = current.exercises.map((row, index) => {
    const slot = trainingAdjustmentSlotId(0, index);
    const required = lockedOriginals.has(row.id) ? row.exerciseId : input.lockedChoices?.[slot];
    return {
      ...row, sourceRowId: row.id, slotId: slot, originalExerciseId: row.exerciseId, required,
      label: catalog.byId.get(row.exerciseId)?.chineseName ?? '未找到原动作',
    };
  });
  const slotsById = new Map(source.map((row) => [row.id, row.slotId]));
  if ([...lockedOriginals].some((id) => !slotsById.has(id))
    || Object.entries(input.lockedChoices ?? {}).some(([slot, id]) => !id || !source.some((row) => row.slotId === slot && row.required === id))) {
    warnings.push('有锁定项已不在当前训练单元或与原动作冲突，请重新选择。');
    return [];
  }
  const assigned = new Map<string, string>();
  const used = new Set<string>();
  const choices = new Map<string, readonly string[]>();
  const alternatives = new Map<string, readonly NormalizedExercise[]>();
  const replacementReasons = new Map<string, string>();
  const missing = new Map<string, string>();
  const excludedGroups = new Set<PlanSuperset>();
  const excludeIncompleteGroups = () => {
    for (const group of supersets) {
      if (excludedGroups.has(group)) continue;
      const slots = group.exerciseIds.map((id) => slotsById.get(id)!);
      if (!slots.some((slot) => missing.has(slot))) continue;
      excludedGroups.add(group);
      for (const slot of slots) {
        const reason = missing.get(slot) ?? '同一超级组有动作不符合本次条件。';
        missing.set(slot, `${reason}该超级组整组未安排。`);
      }
    }
  };
  for (const row of source) {
    if (!validatePrescription(row.prescription).valid) {
      missing.set(row.slotId, '原处方缺少合法的组次、次数或时长。');
      continue;
    }
    const original = catalog.selectableById.get(row.exerciseId);
    const availability = workoutAdditionEligibility({ candidateExerciseId: row.exerciseId, profile: input.profile, conditions }, catalog);
    if (!availability.eligible) replacementReasons.set(row.slotId, availability.reason);
    const availableOriginal = availability.eligible ? original : undefined;
    const eligible = row.required === row.exerciseId || (original && isCustomExerciseItem(original)) ? []
      : available.filter((candidate) => workoutReplacementEligibility({
        originalExerciseId: row.exerciseId, candidateExerciseId: candidate.id, profile: input.profile, conditions,
      }, catalog).eligible);
    const replacements = rankExercises(eligible, profile.goal, profile, eligible.length, conditions.facilities).map(({ exercise }) => exercise);
    const ids = [...(availableOriginal ? [availableOriginal.id] : []), ...replacements.map(({ id }) => id)];
    if (row.required && !ids.includes(row.required)) {
      const locked = row.required === row.exerciseId ? availability : workoutReplacementEligibility({
        originalExerciseId: row.exerciseId, candidateExerciseId: row.required, profile: input.profile, conditions,
      }, catalog);
      missing.set(row.slotId, locked.eligible ? '锁定的候选已不符合本次条件。' : locked.reason);
    } else if (!ids.length) {
      missing.set(row.slotId, `${availability.reason}没有符合本次条件的替代。`);
    }
    choices.set(row.slotId, ids);
    alternatives.set(row.slotId, [
      ...(availableOriginal && !isCustomExerciseItem(availableOriginal) ? [availableOriginal] : []), ...replacements,
    ]);
  }
  excludeIncompleteGroups();
  // 先保留锁定项及仍兼容的显式选择，再考虑原动作和替代。
  const assign = (slot: string, exerciseId: string) => {
    assigned.set(slot, exerciseId);
    used.add(exerciseId);
  };
  for (const { slotId: slot, required } of source) {
    if (!required || missing.has(slot)) continue;
    if (used.has(required)) missing.set(slot, '锁定动作在本练重复。');
    else assign(slot, required);
  }
  for (const { slotId: slot } of source) {
    if (missing.has(slot) || assigned.has(slot)) continue;
    const preferred = input.preferredChoices?.[slot];
    if (preferred && !used.has(preferred) && choices.get(slot)?.includes(preferred)) assign(slot, preferred);
  }
  for (const { exerciseId, slotId: slot } of source) {
    if (!missing.has(slot) && !assigned.has(slot) && !used.has(exerciseId) && choices.get(slot)?.includes(exerciseId)) {
      assign(slot, exerciseId);
    }
  }
  for (const { slotId: slot } of source) {
    if (missing.has(slot) || assigned.has(slot)) continue;
    const candidate = choices.get(slot)?.find((id) => !used.has(id));
    if (candidate) assign(slot, candidate);
    else missing.set(slot, '符合本次条件的替代已在本练其他位置使用。');
  }
  excludeIncompleteGroups();
  const rows = source.flatMap(({ id, exerciseId: originalExerciseId, slotId: slot, required, prescription }): UnreferencedRow[] => {
    const exerciseId = assigned.get(slot);
    if (!exerciseId || missing.has(slot)) return [];
    return [{
      slotId: slot, sourceRowId: id, originalExerciseId, exerciseId, originalSets: prescription.sets,
      ...(replacementReasons.has(slot) ? { replacementReason: replacementReasons.get(slot)! } : {}),
      prescription: prescriptionFields(prescription), alternatives: alternatives.get(slot) ?? [], locked: required !== undefined,
    }];
  });
  for (const { required, slotId, label } of source) {
    if (required && missing.has(slotId)) {
      const name = catalog.byId.get(required)?.chineseName ?? label;
      warnings.push(`「${name}」无法保留。${missing.get(slotId)}请调整本次条件或解除锁定。`);
    }
  }
  return [makeSession(current.name.trim() || `第 ${plan.currentSessionIndex + 1} 练`, source.map((row) => ({
    slotId: row.slotId, sourceRowId: row.sourceRowId, originalExerciseId: row.originalExerciseId, label: row.label, prescription: row.prescription,
  })), rows, missing, input, warnings, supersets, current.isDeload)];
}

function templateAdjustment(input: TrainingAdjustmentInput, profile: UserProfile, warnings: string[]): AdjustmentSession[] {
  const template = input.template;
  if (!template || !isSplitCount(template.splitCount) || template.sessions.length !== template.splitCount) {
    warnings.push('请选择完整的 3–7 练本地模板。');
    return [];
  }
  const pool = getTemplateCandidates(template, exercises, profile, profile.goal, input.facilities);
  const initial = createTemplatePreview(pool);
  const locks: Partial<Record<number, string>> = {};
  const slotKeys = new Set(pool.slots.map((slot) => trainingAdjustmentSlotId(slot.sessionIndex, slot.slotIndex)));
  if (Object.entries(input.lockedChoices ?? {}).some(([slot, id]) => !id || !slotKeys.has(slot))) {
    warnings.push('有锁定项已不在当前模板，请重新选择。');
    return [];
  }
  for (const slots of pool.sessions) {
    const used = new Set<string>();
    for (const slot of slots) {
      const locked = input.lockedChoices?.[trainingAdjustmentSlotId(slot.sessionIndex, slot.slotIndex)];
      if (!locked) continue;
      if (used.has(locked)) {
        warnings.push(`同一练不能重复锁定「${exerciseById.get(locked)?.chineseName ?? slot.preset.label}」，请先解除锁定。`);
        return [];
      }
      used.add(locked);
      locks[slot.index] = locked;
    }
  }
  const selection = pool.slots.map((slot) => input.preferredChoices?.[trainingAdjustmentSlotId(slot.sessionIndex, slot.slotIndex)] ?? initial.selection[slot.index] ?? null);
  const preview = Object.keys(locks).length || input.preferredChoices
    ? createTemplatePreview(pool, { ...initial, locks, selection }) : initial;
  for (const index of preview.conflicts) {
    const exercise = exerciseById.get(locks[index]!);
    const name = exercise?.chineseName ?? pool.slots[index]!.preset.label;
    const reason = exercise && recommendationNotice(exercise, profile, input.facilities);
    warnings.push(`「${name}」无法保留。${reason ? reason + '。' : ''}请调整本次条件或解除锁定。`);
  }
  return pool.sessions.map((slots, sessionIndex) => {
    const omitted = new Map<string, string>();
    const rows = slots.flatMap((slot): UnreferencedRow[] => {
      const key = trainingAdjustmentSlotId(sessionIndex, slot.slotIndex);
      const id = preview.selection[slot.index];
      if (!id || !validatePrescription(slot.preset.prescription).valid) {
        omitted.set(key, preview.result.excludedSlots.find((entry) => entry.sessionIndex === sessionIndex && entry.slotIndex === slot.slotIndex)?.reason
          ?? '原模板处方无法校验。');
        if (id && locks[slot.index]) warnings.push('锁定动作的原模板处方无法校验。');
        return [];
      }
      const original = input.originalChoices ? input.originalChoices[key] : initial.selection[slot.index];
      return [{
        slotId: key, exerciseId: id, locked: Boolean(locks[slot.index]), originalSets: slot.preset.prescription.sets,
        ...(original && exerciseById.has(original) ? { originalExerciseId: original } : {}),
        prescription: prescriptionFields(slot.preset.prescription),
        alternatives: slot.candidates.map(({ exercise }) => exercise),
      }];
    });
    const originals = slots.map((slot) => {
      const key = trainingAdjustmentSlotId(sessionIndex, slot.slotIndex);
      const id = preview.selection[slot.index] ?? locks[slot.index] ?? input.preferredChoices?.[key];
      return {
        slotId: key, label: slot.preset.label, prescription: slot.preset.prescription,
        ...(id && exerciseById.has(id) ? { originalExerciseId: id } : {}),
      };
    });
    return makeSession(template.sessions[sessionIndex]!.name.trim() || `第 ${sessionIndex + 1} 练`, originals, rows, omitted, input, warnings);
  });
}

/** 本地预览先独立生成。网络是否可用不影响方案资格。 */
export function buildTrainingAdjustment(input: TrainingAdjustmentInput): TrainingAdjustmentPreview {
  return buildAdjustment(input, false);
}

/** 原案只核对可执行性，不能替换原动作或缩减原组数。 */
export function buildOriginalTrainingAdjustment(input: Pick<TrainingAdjustmentInput,
  'profile' | 'equipment' | 'location' | 'facilities' | 'venue' | 'customExercises'> & {
    plan: TrainingPlan; availableMinutes?: number | undefined;
  }): TrainingAdjustmentPreview {
  const { plan, availableMinutes, ...conditions } = input;
  const session = plan.sessions[plan.currentSessionIndex];
  const rows = session?.exercises ?? [];
  const estimatedSeconds = sessionSeconds(rows.map(({ id, prescription }) => ({ sourceRowId: id, prescription })), session?.supersets);
  return buildAdjustment({ ...conditions, scope: 'session', plan,
    minutes: availableMinutes ?? Math.max(1, Math.ceil(estimatedSeconds / 60)), lockedRowIds: rows.map(({ id }) => id) }, availableMinutes === undefined);
}

function buildAdjustment(input: TrainingAdjustmentInput, originalEstimate: boolean): TrainingAdjustmentPreview {
  const { scope, profile, minutes } = input;
  const strategy = input.strategy ?? 'priority';
  const goal = scope === 'template' ? input.templateGoal ?? profile.goal : profile.goal;
  const equipment = [...new Set(input.equipment)].filter((item) =>
    (equipmentCatalog.has(item) || input.customExercises?.some((exercise) => !exercise.archivedAt && exercise.equipment === item))
      && !profile.excludedEquipment.includes(item));
  const warnings: string[] = [];
  const location = input.location ?? profile.location;
  if (!['home', 'gym', 'outdoor'].includes(location)) warnings.push('请重新选择本次训练地点。');
  const facts = input.facilities ?? {};
  const validFacilities = isExerciseFacilityAvailability(facts);
  if (!validFacilities) warnings.push('设施状态重复、冲突或无法识别，请重新核对。');
  const facilities = Object.freeze({
    ...(validFacilities && facts.available ? { available: Object.freeze([...facts.available]) } : {}),
    ...(validFacilities && facts.unavailable ? { unavailable: Object.freeze([...facts.unavailable]) } : {}),
  });
  const conditions = { location, equipment, facilities };
  const excluded = profile.excludedEquipment.filter((item) => input.equipment.includes(item));
  const validMinutes = Number.isSafeInteger(minutes) && minutes >= 1 && (originalEstimate || minutes <= MAX_MINUTES);
  if (!validMinutes) warnings.push(`请填写 1–${MAX_MINUTES} 的整数分钟。`);
  if (strategy !== 'priority' && strategy !== 'balanced' && strategy !== 'coverage') warnings.push('请重新选择时间不够时的训练取舍。');
  if (!equipment.length && !excluded.length) warnings.push('请选择至少一种本次可用的器械，徒手训练可选「自重」。');
  const basePlan = scope === 'session' ? input.plan ?? null : null;
  const sessions = warnings.length ? [] : scope === 'session'
    ? currentUnitAdjustment(input, conditions, warnings)
    : templateAdjustment(input, { ...workoutConditionsProfile(profile, conditions), goal }, warnings);
  const blocked = warnings.length !== 0;
  if (excluded.length) warnings.push(`已按长期偏好排除${excluded.map(equipmentLabel).join('、')}。`);
  const fits = sessions.every(({ estimatedSeconds }) => estimatedSeconds <= minutes * 60);
  const completeUnits = sessions.length > 0 && sessions.every(({ rows }) => rows.length > 0);
  if (sessions.length && !completeUnits) warnings.push('有训练单元未能安排任何合格动作，请调整条件。');
  if (!completeUnits && strategy === 'priority' && sessions.some(({ rows, omittedRows }) =>
    !rows.length && omittedRows.some(({ reason }) => reason === TIME_OMISSION))) {
    warnings.push('时间不足以保留完整主项，可选择减组策略或增加可用时间。');
  }
  if (sessions.some(({ missingCount }) => missingCount)) warnings.push('请核对下列未纳入的动作。');
  const assignedIds = new Set(sessions.flatMap(({ rows }) => rows.map(({ exerciseId }) => exerciseId)));
  const usedCustomExercises = input.customExercises?.filter(({ id }) => assignedIds.has(id)) ?? [];
  return issuePreview({
    kind: scope, name: basePlan?.name ?? input.template?.name ?? '本地训练方案',
    basePlan, baseProfile: profile, splitCount: basePlan?.splitCount ?? input.template?.splitCount ?? null,
    minutes, strategy, goal, ...conditions, sessions, assumptions, warnings: [...new Set(warnings)], canApply: !blocked && fits && completeUnits,
  }, { customExercises: usedCustomExercises, ...(input.venue ? { venue: input.venue } : {}),
    ...(input.logs ? { logs: input.logs } : {}), ...(input.ruleFor ? { ruleFor: input.ruleFor } : {}), ...(input.byLog ? { byLog: input.byLog } : {}) });
}

/** 仅接受领域签发的预览，并以本机最新来源验证保存条件。 */
export function readTrainingAdjustmentPreview(
  preview: TrainingAdjustmentPreview, profile: UserProfile, plans: readonly TrainingPlan[], activePlanId: string | null,
  customExercises: readonly CustomExercise[] = [],
): boolean {
  const provenance = revisions.get(preview);
  if (!provenance || !preview.canApply || preview.baseProfile !== profile
    || !provenance.customExercises.every((exercise) => customExercises.includes(exercise))) return false;
  const plan = preview.basePlan;
  if (preview.kind === 'session' && (!plan || plan.id !== activePlanId || plan.archivedAt
    || plans.filter(({ id }) => id === plan.id).length !== 1 || !plans.includes(plan))) return false;

  const catalog = exerciseCatalog(customExercises);
  const conditions = trainingAdjustmentConditions(preview);
  const effectiveProfile = workoutConditionsProfile(profile, conditions);
  return preview.sessions.every(({ rows }) => rows.every(({ exerciseId, originalExerciseId }) => {
    if (preview.kind === 'template') {
      const candidate = exerciseById.get(exerciseId);
      return !!candidate && isRecommendationCandidate(candidate, effectiveProfile, conditions.facilities);
    }
    const candidate = { candidateExerciseId: exerciseId, profile, conditions };
    return originalExerciseId === exerciseId
      ? workoutAdditionEligibility(candidate, catalog).eligible
      : !!originalExerciseId && workoutReplacementEligibility({ ...candidate, originalExerciseId }, catalog).eligible;
  }));
}

export function trainingAdjustmentWorkout(preview: TrainingAdjustmentPreview): readonly TrainingAdjustmentRow[] | null {
  return revisions.has(preview) && preview.canApply && preview.kind === 'session' ? preview.sessions[0]?.rows ?? null : null;
}

export function trainingAdjustmentPlanInput(preview: TrainingAdjustmentPreview, name: string): PlanEditorInput | null {
  if (!revisions.has(preview) || !preview.canApply || preview.kind !== 'template' || !preview.splitCount || !name.trim()) return null;
  return {
    name: name.trim(), splitCount: preview.splitCount,
    sessions: preview.sessions.map((session, order) => ({
      id: `adjusted-unit-${order + 1}`, order, name: session.name,
      exercises: session.rows.map((row, index) => ({
        id: `adjusted-row-${row.slotId}`, exerciseId: row.exerciseId, order: index, prescription: { ...row.prescription },
      })),
    })),
  };
}

function changeChoices(preview: TrainingAdjustmentPreview, choices: ReadonlyMap<string, string>, comparisonOnly = false): ChoiceResult {
  const provenance = revisions.get(preview);
  if (!provenance || !preview.canApply) return { status: 'blocked', message: '方案已变化，请重新预览。' };
  let changed = false;
  const sessions: AdjustmentSession[] = [];
  for (const session of preview.sessions) {
    const rows: TrainingAdjustmentRow[] = [];
    const used = new Set<string>();
    for (const row of session.rows) {
      const exerciseId = choices.get(row.slotId) ?? row.exerciseId;
      if (used.has(exerciseId)) {
        const name = exerciseById.get(exerciseId)?.chineseName ?? '同一动作';
        return { status: 'blocked', message: `「${session.name}」重复安排了「${name}」。请调整勾选，互换动作需同时选择两项。` };
      }
      used.add(exerciseId);
      if (row.exerciseId === exerciseId) rows.push(row);
      else {
        if (row.locked || !row.alternatives.some(({ id }) => id === exerciseId)) {
          return { status: 'blocked', message: '该动作已锁定或候选已变化，请重新核对。' };
        }
        changed = true;
        rows.push({
          slotId: row.slotId, ...(row.sourceRowId === undefined ? {} : { sourceRowId: row.sourceRowId }),
          ...(row.originalExerciseId === undefined ? {} : { originalExerciseId: row.originalExerciseId }),
          ...(row.replacementReason ? { replacementReason: row.replacementReason } : {}),
          exerciseId, prescription: row.prescription, originalSets: row.originalSets, alternatives: row.alternatives, locked: row.locked,
        });
      }
    }
    sessions.push({ ...session, rows });
  }
  return { status: 'ready', preview: changed ? issuePreview({ ...preview, sessions }, comparisonOnly ? undefined : provenance) : preview };
}

export function chooseTrainingAdjustmentExercise(preview: TrainingAdjustmentPreview, slot: string, exerciseId: string): TrainingAdjustmentPreview {
  if (!preview.sessions.some(({ rows }) => rows.some(({ slotId }) => slotId === slot))) return preview;
  const result = changeChoices(preview, new Map([[slot, exerciseId]]));
  return result.status === 'ready' ? result.preview : preview;
}

/** 仅显示发前手选和本次首选之间的变化，按本机练次和动作顺序排列。 */
export function trainingAdjustmentSuggestions(base: TrainingAdjustmentPreview, proposed: TrainingAdjustmentPreview) {
  const pair = latestSuggestions.get(base);
  return pair && pair.proposed === proposed ? pair.changes : null;
}

/** 从同一手选版本一次性重算所有选中位置，允许中途勾选互换动作的一半。 */
export function selectTrainingAdjustmentSuggestions(
  base: TrainingAdjustmentPreview, proposed: TrainingAdjustmentPreview, selectedSlotIds: readonly string[],
): ChoiceResult {
  const changes = trainingAdjustmentSuggestions(base, proposed);
  if (!changes) return { status: 'blocked', message: '方案或建议已变化，请重新预览。' };
  if (!selectedSlotIds.length) return { status: 'ready', preview: base };
  const selected = new Set(selectedSlotIds);
  const choices = new Map<string, string>();
  const profile = workoutConditionsProfile(base.baseProfile, base);
  for (const { slotId, after } of changes) {
    if (!selected.has(slotId)) continue;
    const candidate = exerciseById.get(after.exerciseId);
    if (!candidate || !isRecommendationCandidate(candidate, profile, base.facilities)) {
      return { status: 'blocked', message: '建议已不符合本次条件，请重新预览。' };
    }
    choices.set(slotId, after.exerciseId);
  }
  if (choices.size !== selectedSlotIds.length) return { status: 'blocked', message: '勾选项重复或不属于这次建议，请重新核对。' };
  return changeChoices(base, choices);
}

export function trainingAdjustmentModelInput(preview: TrainingAdjustmentPreview) {
  if (!revisions.has(preview) || !preview.canApply) return null;
  const profile = workoutConditionsProfile(preview.baseProfile, preview);
  const describe = (exercise: NormalizedExercise) => {
    const { id, chineseName, equipment, target, movementPatterns } = exercise;
    const notice = recommendationNotice(exercise, profile, preview.facilities);
    return { id, name: chineseName, equipment, target, movementPatterns, ...(notice ? { notice } : {}) };
  };
  // 仅给模型公开动作的位置。自建动作不发送占位、处方、名称或 ID。
  const sessions = preview.sessions.map(({ rows }) => {
    const lockedIds = new Set(rows.filter(({ locked }) => locked).map(({ exerciseId }) => exerciseId));
    return rows.flatMap((row) => {
      const selected = exerciseById.get(row.exerciseId);
      if (!selected) return [];
      const alternatives = row.locked ? [] : row.alternatives.filter(({ id }) => id !== row.exerciseId && !lockedIds.has(id));
      const selectable = isRecommendationCandidate(selected, profile, preview.facilities);
      const candidates = [...(selectable ? [selected] : []), ...alternatives.filter((exercise) => isRecommendationCandidate(exercise, profile, preview.facilities))];
      return [{
        slotId: row.slotId, locked: row.locked, selectedId: row.exerciseId,
        prescription: row.prescription,
        ...(selectable ? {} : { retained: describe(selected) }),
        candidates: candidates.slice(0, MODEL_CANDIDATES_PER_ROW).map(describe),
      }];
    });
  });
  if (!sessions.some((rows) => rows.length)) return null;
  return {
    kind: preview.kind, minutes: preview.minutes, equipment: preview.equipment.filter((item) => equipmentCatalog.has(item)),
    splitCount: preview.splitCount, goal: preview.goal, sessions,
  };
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** 模型只能排序已有候选。任何越权字段、非精确 ID 或重复选择会使整次建议失效。 */
export function validateTrainingAdjustmentReply(preview: TrainingAdjustmentPreview, text: string): {
  preview: TrainingAdjustmentPreview;
  explanation: string;
} | null {
  const permitted = trainingAdjustmentModelInput(preview);
  if (!permitted || text.length > MODEL_RESPONSE_LIMIT) return null;
  let input: unknown;
  try { input = JSON.parse(text); } catch { return null; }
  if (!record(input) || Object.keys(input).length !== 2 || typeof input.explanation !== 'string'
    || input.explanation.length > 1200 || !Array.isArray(input.slots)) return null;
  const allowedSlots = new Map(permitted.sessions.flat().map((row) => [row.slotId, row]));
  if (input.slots.length > allowedSlots.size) return null;
  const choices = new Map<string, string>();
  for (const item of input.slots) {
    if (!record(item) || Object.keys(item).length !== 2 || typeof item.slotId !== 'string' || choices.has(item.slotId)
      || !Array.isArray(item.exerciseIds) || !item.exerciseIds.length || item.exerciseIds.length > MODEL_CANDIDATES_PER_ROW) return null;
    const slot = allowedSlots.get(item.slotId);
    if (!slot || new Set(item.exerciseIds).size !== item.exerciseIds.length
      || item.exerciseIds.some((id) => typeof id !== 'string' || !slot.candidates.some((candidate) => candidate.id === id))) return null;
    choices.set(item.slotId, item.exerciseIds[0]);
  }
  const result = changeChoices(preview, choices, true);
  if (result.status === 'blocked') return null;
  const proposed = result.preview;
  const changes: TrainingAdjustmentSuggestion[] = [];
  for (const [sessionIndex, session] of preview.sessions.entries()) {
    const bySlot = new Map(proposed.sessions[sessionIndex]!.rows.map((row) => [row.slotId, row]));
    for (const [rowIndex, before] of session.rows.entries()) {
      const after = bySlot.get(before.slotId)!;
      if (before.exerciseId === after.exerciseId) continue;
      changes.push(Object.freeze({
        slotId: before.slotId, sessionIndex, sessionName: session.name, rowIndex, before, after,
        ...(before.originalExerciseId ? { originalExerciseId: before.originalExerciseId } : {}),
      }));
    }
  }
  latestSuggestions.set(preview, { proposed, changes: Object.freeze(changes) });
  return { preview: proposed, explanation: input.explanation.trim() };
}
