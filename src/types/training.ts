export type SplitCount = 3 | 4 | 5 | 6 | 7;
export type LocalDateKey = string;

export interface ExercisePrescription {
  sets: number;
  repMin?: number;
  repMax?: number;
  durationSeconds?: number;
  restSeconds?: number;
  note?: string;
}

export interface PlanExercise {
  id: string;
  exerciseId: string;
  order: number;
  prescription: ExercisePrescription;
}

export interface PlanSession {
  id: string;
  name: string;
  order: number;
  exercises: PlanExercise[];
}

export interface TrainingPlan {
  id: string;
  name: string;
  splitCount: SplitCount;
  sessions: PlanSession[];
  currentSessionIndex: number;
  cycleNumber: number;
  createdAt: string;
  updatedAt: string;
}

export interface WorkoutExerciseResult {
  planExerciseId: string;
  exerciseId: string;
  chineseNameSnapshot: string;
  englishNameSnapshot: string;
  completed: boolean;
  actualSets?: number;
  actualReps?: number;
  actualWeightKg?: number;
  note?: string;
}

export interface WorkoutDraft {
  id: string;
  planId: string;
  planSessionId: string;
  cycleNumber: number;
  startedAt: string;
  updatedAt: string;
  exercises: WorkoutExerciseResult[];
}

export interface WorkoutLog {
  id: string;
  sourceDraftId: string;
  planId: string;
  planNameSnapshot: string;
  planSessionId: string;
  sessionNameSnapshot: string;
  sessionOrderSnapshot: number;
  cycleNumber: number;
  localDate: LocalDateKey;
  startedAt: string;
  completedAt: string;
  exercises: WorkoutExerciseResult[];
  note?: string;
  completedCycle: boolean;
}
