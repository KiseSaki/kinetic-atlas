import type { TextStyle } from 'react-native';

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  huge: 48,
} as const;

export const radii = {
  sm: 8,
  md: 12,
  lg: 18,
  pill: 999,
} as const;

export const typography = {
  display: { fontFamily: 'System', fontWeight: '900' as const, letterSpacing: -1.4 },
  title: { fontFamily: 'System', fontWeight: '800' as const, letterSpacing: -0.5 },
  body: { fontFamily: 'System', fontWeight: '400' as const },
  label: { fontFamily: 'System', fontWeight: '700' as const, letterSpacing: 0.4 },
  data: { fontFamily: 'monospace', fontWeight: '700' as const, letterSpacing: 0.2 },
} as const;

export const shadows = {
  floating: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.25,
    shadowRadius: 24,
    elevation: 8,
  },
} as const;

const tabularNumbers: NonNullable<TextStyle['fontVariant']> = ['tabular-nums'];

// 力迹界面规范中的间距、字号与点击区域。
export const appearanceTokens = {
  spacing: { ...spacing, page: 20 },
  layout: { compactWidth: 344, contentWidth: 640, menuRowHeight: 54 },
  radii: { small: 8, control: 12, button: 16, panel: 20, modal: 24, pill: 999 },
  iconSizes: { inline: 16, navigation: 20, action: 24 },
  touchTargets: { minimum: 44, android: 48 },
  motion: { press: 120, transition: 200, navigationSnap: 240 },
  typography: {
    nextWorkout: { fontSize: 40, lineHeight: 48, fontWeight: '800' },
    title: { fontSize: 28, lineHeight: 36, fontWeight: '700' },
    section: { fontSize: 18, lineHeight: 26, fontWeight: '600' },
    body: { fontSize: 16, lineHeight: 24, fontWeight: '400' },
    supporting: { fontSize: 14, lineHeight: 20, fontWeight: '400' },
    label: { fontSize: 12, lineHeight: 18, fontWeight: '500' },
    metric: { fontSize: 28, lineHeight: 36, fontWeight: '700', fontVariant: tabularNumbers },
    navigation: { fontSize: 12, lineHeight: 14, fontWeight: '600' },
  },
} as const;
