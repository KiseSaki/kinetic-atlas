import { createContext, useContext } from 'react';
import type { AppearanceMode, AppearanceTheme } from './appearance';

interface AppearanceContextValue {
  mode: AppearanceMode | null;
  theme: AppearanceTheme;
  saveFailed: boolean;
  setMode: (mode: AppearanceMode) => Promise<void>;
}

export const AppearanceContext = createContext<AppearanceContextValue | null>(null);
export function useScreenTheme() {
  return useAppearance().theme;
}

export function useAppearance() {
  const appearance = useContext(AppearanceContext);
  if (!appearance) throw new Error('页面需要根布局提供外观设置');
  return appearance;
}
