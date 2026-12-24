import { ChevronRight } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useScreenTheme } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { iconSizes, spacing, touchTargets, typography } = appearanceTokens;

interface SectionHeaderProps {
  title: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function SectionHeader({ title, actionLabel, onAction }: SectionHeaderProps) {
  const { colors } = useScreenTheme();
  return (
    <View style={styles.row}>
      <View style={styles.copy}>
        <Text
          accessibilityRole="header"
          style={[typography.section, { color: colors.textPrimary }]}
        >
          {title}
        </Text>
      </View>
      {actionLabel && onAction ? (
        <Pressable accessibilityRole="button" onPress={onAction} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
          <Text style={[styles.actionText, { color: colors.actionPrimary }]}>{actionLabel}</Text>
          <ChevronRight color={colors.actionPrimary} size={iconSizes.inline} strokeWidth={2} accessible={false} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  copy: { flex: 1, minWidth: 0 },
  action: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: spacing.xs,
    minWidth: touchTargets.android, minHeight: touchTargets.android, maxWidth: '45%',
  },
  actionText: { ...typography.supporting, flexShrink: 1, textAlign: 'right' },
  pressed: { opacity: 0.76 },
});
