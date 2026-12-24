import { parseWorkoutNumberInput, type WorkoutNumberField } from '@/services/workout-number-input';
import type { WorkoutDraftExercise, WorkoutSetType } from '@/types/training';

export type WorkoutInputText = Partial<Record<WorkoutNumberField, string>>;
type InputNumbers = Partial<Record<WorkoutNumberField, number>>;

export const workoutInputFields = {
  repetitions: ['weightKg', 'reps'],
  timed: ['durationSeconds'],
} as const satisfies Record<string, readonly WorkoutNumberField[]>;

export const editableTargetNumber = new Intl.NumberFormat('en-US', { useGrouping: false, maximumSignificantDigits: 17 });

/** 沿用时仅改写来源实际记录的格子，未记录的重量不能抹掉正在编辑的原文。 */
export function workoutReuseText(text: WorkoutInputText, values: InputNumbers): WorkoutInputText {
  const next = { ...text };
  if (values.weightKg !== undefined) next.weightKg = editableTargetNumber.format(values.weightKg);
  if (values.reps !== undefined) next.reps = String(values.reps);
  if (values.durationSeconds !== undefined) next.durationSeconds = String(values.durationSeconds);
  return next;
}

/** 折叠与展开共用同一份原文。确认时禁止把未完成的小数或已清空的格子回退成草稿旧值。 */
export function readWorkoutInput(type: WorkoutSetType, values: InputNumbers, text: WorkoutInputText, split = false) {
  const fields = workoutInputFields[type === 'timed' ? 'timed' : 'repetitions'];
  const patch: Partial<Record<WorkoutNumberField, number | null>> = {};
  const errors: WorkoutInputText = {};
  for (const field of fields) {
    const raw = text[field];
    const parsed = raw === undefined ? undefined : parseWorkoutNumberInput(raw, field);
    if (parsed?.kind === 'invalid') {
      errors[field] = parsed.reason;
      continue;
    }
    const value = parsed === undefined ? values[field] : parsed.kind === 'value' ? parsed.value : undefined;
    if (field !== 'weightKg' && (value === undefined || value <= 0 || !Number.isSafeInteger(value))) {
      errors[field] = field === 'durationSeconds' ? '请填写正整数秒。' : split ? '请填写该侧实际完成的正整数次数。' : '请填写正整数次数。';
      continue;
    }
    if (parsed !== undefined) patch[field] = value ?? null;
  }
  return { patch, errors, firstInvalid: fields.find((field) => errors[field] !== undefined) };
}

export function workoutPendingText(type: WorkoutSetType, values: InputNumbers, text: WorkoutInputText = {}) {
  const value = (field: WorkoutNumberField) => text[field]?.trim() ?? values[field]?.toString() ?? '';
  if (type === 'timed') return value('durationSeconds') && `${value('durationSeconds')} 秒`;
  const weight = value('weightKg');
  const reps = value('reps');
  return [weight && `${weight} kg`, reps && `${reps} 次`].filter(Boolean).join(' × ');
}

/** 只给原处方位置显示目标，后来加的组不继承目标。 */
export function workoutSetTarget(type: WorkoutSetType, exercise: WorkoutDraftExercise | undefined, sequence: number) {
  if (!exercise?.prescriptionTargets || sequence >= (exercise.plannedSequenceLimit ?? exercise.plannedSetCount)) return '';
  const { durationSeconds, repMin, repMax } = exercise.prescriptionTargets;
  if (type === 'timed' && durationSeconds !== undefined) return `目标 ${durationSeconds} 秒`;
  if (type !== 'working' || repMin === undefined || repMax === undefined) return '';
  return `目标 ${repMin === repMax ? repMin : `${repMin}–${repMax}`} 次`;
}
