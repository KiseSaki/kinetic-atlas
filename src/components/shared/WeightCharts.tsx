import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Polyline } from 'react-native-svg';
import type { WeightTrendPoint } from '@/services/body-weight-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { radii, spacing, typography } = appearanceTokens;
const chartWidth = 320;
const chartHeight = 112;
const inset = 8;

export function WeightLineChart({ points }: { points: readonly WeightTrendPoint[] }) {
  const { theme: { colors } } = useAppearance();
  const actual = points.flatMap(({ localDate, weightKg }, day) => weightKg === null ? [] : [{ localDate, weightKg, day }]);
  if (!actual.length) {
    return <Text style={[typography.body, { color: colors.textSecondary }]}>所选时间内暂无体重记录。</Text>;
  }
  const first = actual[0]!;
  const last = actual[actual.length - 1]!;
  const weights = actual.map(({ weightKg }) => weightKg);
  const minimum = Math.min(...weights);
  const maximum = Math.max(...weights);
  const range = maximum - minimum;
  // 按日历日定位，空日不插入体重值。
  const positions = actual.map(({ weightKg, day }) => ({
    x: inset + day / Math.max(points.length - 1, 1) * (chartWidth - 2 * inset),
    y: range ? chartHeight - inset - (weightKg - minimum) / range * (chartHeight - 2 * inset) : chartHeight / 2,
  }));
  return (
    <View style={styles.chart}>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>
        {actual.length === 1 ? `仅 1 天有记录 · ${first.localDate} · ${first.weightKg.toFixed(1)} kg`
          : `${actual.length} 天有记录 · ${minimum.toFixed(1)}–${maximum.toFixed(1)} kg`}
      </Text>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden
        style={[styles.plot, { backgroundColor: colors.surfaceInset }]}>
        <Svg height={chartHeight} width="100%" viewBox={`0 0 ${chartWidth} ${chartHeight}`} preserveAspectRatio="none">
          {positions.length > 1 ? <Polyline fill="none" points={positions.map(({ x, y }) => `${x},${y}`).join(' ')}
            stroke={colors.actionPrimary} strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} /> : null}
          {positions.map(({ x, y }) => <Circle key={x} cx={x} cy={y} r={3} fill={colors.actionPrimary} />)}
        </Svg>
      </View>
      {actual.length > 1 ? (
        <View style={styles.labels}>
          <Text style={[styles.dateLabel, { color: colors.textSecondary }]}>{first.localDate} · {first.weightKg.toFixed(1)} kg</Text>
          <Text style={[styles.dateLabel, { color: colors.textSecondary }]}>{last.localDate} · {last.weightKg.toFixed(1)} kg</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  chart: { gap: spacing.sm },
  plot: { borderRadius: radii.control, padding: spacing.xs },
  labels: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: spacing.md, rowGap: spacing.xs },
  dateLabel: { ...typography.supporting, fontVariant: typography.metric.fontVariant },
});
