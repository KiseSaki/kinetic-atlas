import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { colors, spacing, typography } from '@/theme/tokens';

interface SectionHeaderProps {
  eyebrow?: string;
  title: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function SectionHeader({ eyebrow, title, actionLabel, onAction }: SectionHeaderProps) {
  return (
    <View style={styles.row}>
      <View style={styles.copy}>
        {eyebrow ? <Text style={styles.eyebrow}>{eyebrow}</Text> : null}
        <Text style={styles.title}>{title}</Text>
      </View>
      {actionLabel && onAction ? (
        <Pressable accessibilityRole="button" onPress={onAction} style={styles.action}>
          <Text style={styles.actionText}>{actionLabel}</Text>
          <ChevronRight color={colors.signal} size={16} strokeWidth={2.3} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: spacing.md },
  copy: { flexShrink: 1 },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 11, textTransform: 'uppercase', marginBottom: 5 },
  title: { ...typography.title, color: colors.text, fontSize: 22 },
  action: { flexDirection: 'row', alignItems: 'center', minHeight: 36 },
  actionText: { ...typography.label, color: colors.signal, fontSize: 13 },
});
