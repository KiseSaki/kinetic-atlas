import { ChevronDown, ChevronRight } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useScreenTheme } from '@/theme/appearance-context';
import { appearanceTokens, spacing } from '@/theme/tokens';

interface MenuRowProps {
  icon: typeof ChevronRight;
  label: string;
  meta: string;
  onPress?: () => void;
  rightSlot?: React.ReactNode;
  expanded?: boolean;
}

/** 通用菜单行：图标 + 标题 + 副标题 + 右侧箭头，无 onPress 时显示为禁用态。 */
export function MenuRow({ icon: Icon, label, meta, onPress, rightSlot, expanded }: MenuRowProps) {
  const { colors } = useScreenTheme();
  const labelColor = onPress ? colors.textPrimary : colors.textDisabled;
  const Arrow = expanded ? ChevronDown : ChevronRight;
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityState={{ disabled: !onPress, ...(expanded === undefined ? {} : { expanded }) }}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        { borderBottomColor: colors.divider, backgroundColor: pressed && onPress ? colors.surfaceInset : 'transparent' },
      ]}
    >
      <View style={[styles.icon, { backgroundColor: colors.surfaceInset }]}>
        <Icon color={onPress ? colors.actionPrimary : colors.textDisabled} size={18} accessible={false} />
      </View>
      <View style={styles.copy}>
        <Text style={[styles.label, { color: labelColor }]}>{label}</Text>
        <Text style={[styles.meta, { color: colors.textSecondary }]}>{meta}</Text>
      </View>
      {rightSlot ?? (onPress ? <Arrow color={colors.textSecondary} size={16} accessible={false} /> : null)}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: spacing.sm },
  icon: { width: 36, height: 36, borderRadius: appearanceTokens.radii.small, alignItems: 'center', justifyContent: 'center' },
  copy: { flex: 1, minWidth: 0, gap: spacing.xs },
  label: { ...appearanceTokens.typography.body, fontWeight: '600' },
  meta: appearanceTokens.typography.supporting,
});
