import type { UserProfile } from '@/types/profile';

export const defaultProfile: UserProfile = {
  goal: 'hypertrophy',
  experience: 'beginner',
  availableEquipment: ['body weight', 'dumbbell'],
  location: 'home',
  weeklyFrequency: 3,
  preferredBodyParts: ['chest', 'back', 'upper legs'],
  excludedEquipment: [],
  avoidedPatterns: [],
};

export interface PersistedUserState {
  favorites: string[];
  recentViewed: string[];
  recentSearches: string[];
  compareIds: string[];
  profile: UserProfile;
}

export function partializeUserState(state: PersistedUserState): PersistedUserState {
  return {
    favorites: state.favorites,
    recentViewed: state.recentViewed,
    recentSearches: state.recentSearches,
    compareIds: state.compareIds,
    profile: state.profile,
  };
}
