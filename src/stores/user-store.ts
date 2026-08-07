import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { defaultProfile, partializeUserState, type PersistedUserState } from './user-persistence';
import type { UserProfile } from '@/types/profile';

export interface UserState {
  favorites: string[];
  recentViewed: string[];
  recentSearches: string[];
  compareIds: string[];
  profile: UserProfile;
  toggleFavorite: (id: string) => void;
  addRecentViewed: (id: string) => void;
  addRecentSearch: (query: string) => void;
  clearRecentSearches: () => void;
  toggleCompare: (id: string) => void;
  clearCompare: () => void;
  updateProfile: (patch: Partial<UserProfile>) => void;
}

export const useUserStore = create<UserState>()(
  persist<UserState, [], [], PersistedUserState>(
    (set) => ({
      favorites: [],
      recentViewed: [],
      recentSearches: [],
      compareIds: [],
      profile: defaultProfile,
      toggleFavorite: (id) =>
        set((state) => ({
          favorites: state.favorites.includes(id)
            ? state.favorites.filter((item) => item !== id)
            : [id, ...state.favorites],
        })),
      addRecentViewed: (id) =>
        set((state) => ({ recentViewed: [id, ...state.recentViewed.filter((item) => item !== id)].slice(0, 20) })),
      addRecentSearch: (query) => {
        const normalized = query.trim();
        if (!normalized) return;
        set((state) => ({
          recentSearches: [normalized, ...state.recentSearches.filter((item) => item !== normalized)].slice(0, 8),
        }));
      },
      clearRecentSearches: () => set({ recentSearches: [] }),
      toggleCompare: (id) =>
        set((state) => {
          if (state.compareIds.includes(id)) {
            return { compareIds: state.compareIds.filter((item) => item !== id) };
          }
          if (state.compareIds.length >= 3) return state;
          return { compareIds: [...state.compareIds, id] };
        }),
      clearCompare: () => set({ compareIds: [] }),
      updateProfile: (patch) => set((state) => ({ profile: { ...state.profile, ...patch } })),
    }),
    {
      name: 'kinetic-atlas-user-v1',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => partializeUserState(state),
    },
  ),
);

export { defaultProfile, partializeUserState, type PersistedUserState } from './user-persistence';
