import type { TrainingGoal } from './exercise';

export type ExperienceLevel = 'beginner' | 'intermediate' | 'advanced';

export interface UserProfile {
  goal: TrainingGoal;
  experience: ExperienceLevel;
  availableEquipment: string[];
  location: 'home' | 'gym' | 'outdoor';
  weeklyFrequency: number;
  preferredBodyParts: string[];
  excludedEquipment: string[];
  avoidedPatterns: string[];
}
