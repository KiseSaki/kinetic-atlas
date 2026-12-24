import type { WorkoutSetEffort } from '@/types/training';

type EffortUnit = WorkoutSetEffort['unit'];

const messages: Record<EffortUnit, string> = {
  rpe: 'RPE 须为 1–10，每次可相差 0.5。',
  rir: 'RIR 须为 0 或可精确保存的正整数。',
};

export function isWorkoutSetEffort(input: unknown): input is WorkoutSetEffort {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).length !== 2 || !Object.hasOwn(input, 'unit') || !Object.hasOwn(input, 'value')) return false;
  const { unit, value } = input as { unit: unknown; value: unknown };
  if (typeof value !== 'number') return false;
  if (unit === 'rpe') return value >= 1 && value <= 10 && Number.isInteger(value * 2);
  return unit === 'rir' && Number.isSafeInteger(value) && value >= 0;
}

export type WorkoutSetEffortInputResult =
  | { kind: 'value'; effort: WorkoutSetEffort }
  | { kind: 'empty' }
  | { kind: 'invalid'; message: string };

export function parseWorkoutSetEffort(raw: string, unit: EffortUnit): WorkoutSetEffortInputResult {
  const input = raw.normalize('NFKC').trim().replace(/[。,]/gu, '.');
  if (!input) return { kind: 'empty' };
  const syntax = unit === 'rpe' ? /^\d+(?:\.[05]0*)?$/u : /^\d+$/u;
  const effort = { unit, value: Number(input) };
  return syntax.test(input) && isWorkoutSetEffort(effort)
    ? { kind: 'value', effort } : { kind: 'invalid', message: messages[unit] };
}

export function sameWorkoutSetEffort(left?: WorkoutSetEffort, right?: WorkoutSetEffort): boolean {
  return left?.unit === right?.unit && left?.value === right?.value;
}

export function formatWorkoutSetEffort({ unit, value }: WorkoutSetEffort): string {
  return `${unit === 'rpe' ? 'RPE' : 'RIR'} ${value}`;
}
