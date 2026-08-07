export type Difficulty = 'beginner' | 'intermediate' | 'advanced';
export type ExerciseType = 'compound' | 'isolation' | 'cardio' | 'mobility';
export type Laterality = 'bilateral' | 'unilateral' | 'alternating';
export type Confidence = 'curated' | 'rule-derived' | 'unverified';
export type Environment = 'home' | 'gym' | 'outdoor';
export type TrainingGoal =
  | 'hypertrophy'
  | 'strength'
  | 'beginner'
  | 'home'
  | 'bodyweight'
  | 'dumbbell'
  | 'gym'
  | 'isolation'
  | 'low-stability'
  | 'unilateral'
  | 'progression';

export interface LocalizedText {
  en: string;
  zh: string;
}

export interface NormalizedExercise {
  id: string;
  name: string;
  chineseName: string;
  category: string;
  bodyPart: string;
  equipment: string;
  target: string;
  muscleGroup: string;
  secondaryMuscles: string[];
  instructions: LocalizedText;
  instructionSteps: { en: string[]; zh: string[] };
  imagePath: string;
  gifPath: string;
  attribution: string;
  mediaId: string;
  createdAt: string;
  difficulty: Difficulty;
  movementPatterns: string[];
  exerciseType: ExerciseType;
  laterality: Laterality;
  environment: Environment[];
  isBeginnerFriendly: boolean;
  confidence: Confidence;
  searchText: string;
}

export interface CommonMistake {
  mistake: string;
  reason: string;
  correction: string;
}

export interface RecommendationProfile {
  score: number;
  reasons: string[];
  limitations: string[];
}

export interface ExerciseEnrichment {
  exerciseId: string;
  chineseName: string;
  aliases: string[];
  difficulty: Difficulty;
  movementPatterns: string[];
  exerciseType: ExerciseType;
  laterality: Laterality;
  targetMuscleRegions: string[];
  stabilizerMuscles: string[];
  suitableGoals: TrainingGoal[];
  environment: Environment[];
  coachingCues: string[];
  commonMistakes: CommonMistake[];
  breathing: string;
  tempoSuggestion?: string;
  regressions: string[];
  progressions: string[];
  alternatives: string[];
  cautions: string[];
  recommendationProfiles: Partial<Record<TrainingGoal, RecommendationProfile>>;
  confidence: Confidence;
}

export type ExerciseEnrichmentPatch = Pick<
  ExerciseEnrichment,
  'exerciseId' | 'chineseName' | 'confidence'
> &
  Partial<Omit<ExerciseEnrichment, 'exerciseId' | 'chineseName' | 'confidence'>>;

export interface ExerciseFilters {
  bodyParts: string[];
  targets: string[];
  secondaryMuscles: string[];
  equipment: string[];
  difficulties: Difficulty[];
  exerciseTypes: ExerciseType[];
  lateralities: Laterality[];
  movementPatterns: string[];
  environments: Environment[];
  beginnerOnly: boolean;
  bodyweightOnly: boolean;
}

export interface RecommendationBreakdown {
  targetMatch: number;
  rangeOfMotion: number;
  progressiveOverload: number;
  stability: number;
  learningEase: number;
  equipmentAccess: number;
  lateralityFit: number;
  adjustability: number;
  scenarioFit: number;
}

export interface RankedExercise {
  exercise: NormalizedExercise;
  score: number;
  breakdown: RecommendationBreakdown;
  reasons: string[];
  limitations: string[];
}
