import { StyleSheet, Text, View } from 'react-native';
import { colors, radii, spacing, typography } from '@/theme/tokens';

/** 统计数值卡片：大数字 + 小标签，用于训练统计和身体数据摘要。 */
export function SummaryStat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.value}>{value}</Text>
      <Text style={styles.label}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  stat: { flex: 1, padding: spacing.lg, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: 'center' },
  value: { ...typography.data, color: colors.signal, fontSize: 24 },
  label: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 3 },
});
