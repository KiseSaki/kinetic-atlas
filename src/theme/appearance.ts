export type AppearanceScheme = 'light' | 'dark';
export type AppearanceMode = 'system' | AppearanceScheme;

export interface AppearanceColors {
  page: string;
  surfaceInset: string;
  surfaceRaised: string;
  textPrimary: string;
  textSecondary: string;
  textTertiary: string;
  textDisabled: string;
  actionPrimary: string;
  onActionPrimary: string;
  divider: string;
  controlBorder: string;
  focusRing: string;
  scrim: string;
  progress: string;
  success: string;
  danger: string;
  musclePrimary: string;
  muscleSecondary: string;
  muscleStabilizer: string;
  navigationSurface: string;
  navigationSelectedSurface: string;
  navigationLabel: string;
  navigationSelectedIcon: string;
  navigationSelectedLabel: string;
}

export interface AppearanceTheme {
  scheme: AppearanceScheme;
  name: string;
  colors: AppearanceColors;
}

export const appearanceThemes = {
  light: {
    scheme: 'light',
    name: '晴岚',
    colors: {
      page: '#E3EFF6',
      surfaceInset: '#DDEBF3',
      surfaceRaised: '#F6FAFD',
      textPrimary: '#172E40',
      textSecondary: '#486275',
      textTertiary: '#506A7D',
      textDisabled: '#617C90',
      actionPrimary: '#28536F',
      onActionPrimary: '#F6FBFE',
      divider: '#C9DDE8',
      controlBorder: '#677E90',
      focusRing: '#28536F',
      scrim: 'rgba(23, 46, 64, 0.45)',
      progress: '#28536F',
      success: '#28623E',
      danger: '#A52A38',
      musclePrimary: '#28536F',
      muscleSecondary: '#30796E',
      muscleStabilizer: '#657E8E',
      navigationSurface: '#EEF6FA',
      navigationSelectedSurface: '#D4E6EB',
      navigationLabel: '#486275',
      navigationSelectedIcon: '#32874D',
      navigationSelectedLabel: '#245C36',
    },
  },
  dark: {
    scheme: 'dark',
    name: '暗紫',
    colors: {
      page: '#1B1528',
      surfaceInset: '#251D33',
      surfaceRaised: '#352A48',
      textPrimary: '#F7F3FF',
      textSecondary: '#C1B6D5',
      textTertiary: '#B0A2C2',
      textDisabled: '#A295B4',
      actionPrimary: '#C4A3FF',
      onActionPrimary: '#271442',
      divider: '#44365B',
      controlBorder: '#8A789F',
      focusRing: '#D6B8FF',
      scrim: 'rgba(17, 12, 24, 0.68)',
      progress: '#C4A3FF',
      success: '#A0D1B4',
      danger: '#FFA89F',
      musclePrimary: '#D6B8FF',
      muscleSecondary: '#9FCFC2',
      muscleStabilizer: '#A295B4',
      navigationSurface: '#2D243D',
      navigationSelectedSurface: '#443653',
      navigationLabel: '#C1B6D5',
      navigationSelectedIcon: '#D6B8FF',
      navigationSelectedLabel: '#D6B8FF',
    },
  },
} as const satisfies Record<AppearanceScheme, AppearanceTheme>;

export function resolveTheme(mode: AppearanceMode, systemScheme?: unknown): AppearanceTheme {
  if (mode !== 'system') return appearanceThemes[mode];
  return systemScheme === 'dark' ? appearanceThemes.dark : appearanceThemes.light;
}
