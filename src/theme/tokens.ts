export const colors = {
  ink: '#0A0C0E',
  surface: '#12161A',
  surfaceRaised: '#191E23',
  surfaceMuted: '#22282E',
  border: '#2C333A',
  text: '#F4F7F5',
  textMuted: '#98A29C',
  textDim: '#69736D',
  signal: '#F2D15C',
  signalSoft: '#3C361F',
  cyan: '#65D6D1',
  danger: '#FF716C',
  primaryMuscle: '#F2D15C',
  secondaryMuscle: '#65D6D1',
  stabilizerMuscle: '#7D8A82',
  white: '#FFFFFF',
  black: '#000000',
} as const;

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
