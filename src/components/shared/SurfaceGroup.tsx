import type { PropsWithChildren } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useScreenTheme } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

export function SurfaceGroup({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  const { colors } = useScreenTheme();
  return <View style={[styles.group, { backgroundColor: colors.surfaceRaised }, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  group: { borderRadius: appearanceTokens.radii.panel, overflow: 'hidden' },
});
