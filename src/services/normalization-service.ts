import type { NormalizedExercise } from '@/types/exercise';

export interface RawExerciseInput {
  id?: unknown;
  name?: unknown;
  category?: unknown;
  body_part?: unknown;
  equipment?: unknown;
  target?: unknown;
  muscle_group?: unknown;
  secondary_muscles?: unknown;
  instructions?: unknown;
  instruction_steps?: unknown;
  image?: unknown;
  gif_url?: unknown;
  attribution?: unknown;
  media_id?: unknown;
  created_at?: unknown;
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function localized(value: unknown, language: 'en' | 'zh'): string {
  if (!value || typeof value !== 'object') return '';
  return text((value as Record<string, unknown>)[language]);
}

function localizedSteps(value: unknown, language: 'en' | 'zh'): string[] {
  if (!value || typeof value !== 'object') return [];
  return stringArray((value as Record<string, unknown>)[language]);
}

export function normalizeRawRecord(raw: RawExerciseInput): NormalizedExercise {
  const id = text(raw.id, 'unknown');
  const name = text(raw.name, `Exercise ${id}`);
  const category = text(raw.category, 'unknown');
  const bodyPart = text(raw.body_part, category);
  const equipment = text(raw.equipment, 'unknown');
  const target = text(raw.target, 'unknown');
  const englishInstructions = localized(raw.instructions, 'en');
  const chineseInstructions = localized(raw.instructions, 'zh') || englishInstructions;
  const englishSteps = localizedSteps(raw.instruction_steps, 'en');
  const chineseSteps = localizedSteps(raw.instruction_steps, 'zh');

  return {
    id,
    name,
    chineseName: name,
    category,
    bodyPart,
    equipment,
    target,
    muscleGroup: text(raw.muscle_group, 'unknown'),
    secondaryMuscles: stringArray(raw.secondary_muscles),
    instructions: { en: englishInstructions, zh: chineseInstructions },
    instructionSteps: {
      en: englishSteps.length ? englishSteps : englishInstructions.split(/(?<=[.!?])\s+/).filter(Boolean),
      zh: chineseSteps.length ? chineseSteps : chineseInstructions.split(/[。！？]\s*/).filter(Boolean),
    },
    imagePath: text(raw.image),
    gifPath: text(raw.gif_url),
    attribution: text(raw.attribution),
    mediaId: text(raw.media_id),
    createdAt: text(raw.created_at),
    difficulty: 'intermediate',
    movementPatterns: ['其他'],
    exerciseType: category === 'cardio' ? 'cardio' : 'isolation',
    laterality: 'bilateral',
    environment: equipment === 'body weight' ? ['home', 'gym', 'outdoor'] : ['gym'],
    isBeginnerFriendly: false,
    confidence: 'unverified',
    searchText: [name, category, bodyPart, equipment, target].join(' ').toLowerCase(),
  };
}
