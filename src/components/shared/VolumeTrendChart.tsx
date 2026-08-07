import { StyleSheet, Text, View } from 'react-native';
import { formatWeekLabel } from '@/services/statistics-service';
import type { VolumeTrendPoint } from '@/services/statistics-service';
import { colors, radii, spacing, typography } from '@/theme/tokens';

/** 近 8 周容量柱状图：柱高按组数归一化，形状为主、颜色为辅。 */
export function VolumeTrendChart({ points, max }: { points: VolumeTrendPoint[]; max: number }) {
  return (
    <View style={styles.chart}>
      {points.map((point) => {
        const height = point.totalSets ? Math.max(10, Math.round((point.totalSets / max) * 100)) : 4;
        const hasValue = point.totalSets > 0;
        return (
          <View key={point.weekKey} style={styles.col}>
            <View style={styles.barArea}>
              <View style={[styles.bar, { height: `${height}%` }, hasValue && styles.barOn]} />
            </View>
            <Text style={styles.label}>{formatWeekLabel(point.weekKey)}</Text>
            <Text style={[styles.value, hasValue && styles.valueOn]}>{point.totalSets}</Text>
          </View>
        );
      })}
    </View>
  );
}

/** 格式化训练容量数值，超过 1000 kg 时以 k 为单位。 */
export function formatVolume(kg: number): string {
  if (kg >= 1000) return `${Math.round(kg / 100) / 10}k`;
  return String(kg);
}

const styles = StyleSheet.create({
  chart: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-end', padding: spacing.md, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  col: { flex: 1, alignItems: 'center', minWidth: 0 },
  barArea: { height: 84, width: '100%', justifyContent: 'flex-end', alignItems: 'center' },
  bar: { width: '62%', minWidth: 6, borderRadius: radii.sm, backgroundColor: colors.surfaceMuted },
  barOn: { backgroundColor: colors.cyan },
  label: { ...typography.body, color: colors.textDim, fontSize: 9, marginTop: spacing.xs },
  value: { ...typography.data, color: colors.textDim, fontSize: 9, marginTop: 2 },
  valueOn: { color: colors.signal },
});
