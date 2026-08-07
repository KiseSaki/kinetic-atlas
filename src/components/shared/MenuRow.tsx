import { ChevronRight } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, spacing, typography } from '@/theme/tokens';

interface MenuRowProps {
  icon: typeof ChevronRight;
  label: string;
  meta: string;
  onPress?: () => void;
  rightSlot?: React.ReactNode;
}

/** 通用菜单行：图标 + 标题 + 副标题 + 右侧箭头，无 onPress 时显示为禁用态。 */
export function MenuRow({ icon: Icon, label, meta, onPress, rightSlot }: MenuRowProps) {
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityState={{ disabled: !onPress }}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && onPress && styles.pressed]}
    >
      <View style={styles.icon}><Icon color={colors.signal} size={18} /></View>
      <View style={styles.copy}>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.meta}>{meta}</Text>
      </View>
      {rightSlot ?? (onPress ? <ChevronRight color={colors.textDim} size={18} /> : null)}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  icon: { width: 36, height: 36, borderRadius: 12, backgroundColor: colors.signalSoft, alignItems: 'center', justifyContent: 'center' },
  copy: { flex: 1 },
  label: { ...typography.label, color: colors.text, fontSize: 14 },
  meta: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 3 },
  pressed: { opacity: 0.72 },
});
