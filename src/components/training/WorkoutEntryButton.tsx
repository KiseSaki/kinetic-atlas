import type { LucideIcon } from 'lucide-react-native';
import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useReducedMotionPreference } from '@/components/navigation/use-pill-motion';
import { useScreenTheme } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { radii, spacing, touchTargets, typography } = appearanceTokens;

export function WorkoutEntryButton({ icon: Icon, label, onPress, restoring = false, compact = false }: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  restoring?: boolean;
  compact?: boolean;
}) {
  const { colors } = useScreenTheme();
  const reduced = useReducedMotionPreference();
  const scale = useSharedValue(1);
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: reduced || restoring ? 1 : scale.value }] }));
  const color = restoring ? colors.textSecondary : colors.onActionPrimary;

  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ disabled: restoring, busy: restoring }} disabled={restoring} onPress={onPress}
      onPressIn={() => { if (!reduced) scale.set(withTiming(0.977, { duration: 84, easing: Easing.out(Easing.quad) })); }}
      onPressOut={() => { scale.set(reduced ? 1 : withSpring(1, { stiffness: 350, damping: 18, mass: 0.6 })); }}
      style={({ pressed }) => [styles.hitArea, compact && styles.compactHitArea, reduced && pressed && styles.pressed]}>
      <Animated.View pointerEvents="none"
        style={[styles.surface, compact && styles.compactSurface, animated, { backgroundColor: restoring ? colors.surfaceInset : colors.actionPrimary }]}>
        {restoring ? <ActivityIndicator color={color} size="small" /> : <Icon color={color} size={compact ? 16 : 19} strokeWidth={2.3} accessible={false} />}
        <Text style={[compact ? styles.compactLabel : styles.label, { color }]}>{label}</Text>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hitArea: { borderRadius: radii.button },
  surface: {
    minHeight: 52, borderRadius: radii.button, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: spacing.sm, paddingVertical: spacing.sm, paddingHorizontal: spacing.lg,
  },
  label: { ...typography.body, fontWeight: '700', flexShrink: 1, textAlign: 'center' },
  compactHitArea: { borderRadius: radii.control, maxWidth: '100%' },
  compactSurface: {
    minHeight: touchTargets.android, borderRadius: radii.control, gap: spacing.xs, paddingHorizontal: spacing.md,
  },
  compactLabel: { ...typography.supporting, fontWeight: '700', flexShrink: 1, textAlign: 'center' },
  pressed: { opacity: 0.78 },
});
