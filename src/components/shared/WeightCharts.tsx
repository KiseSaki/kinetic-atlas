import { StyleSheet, Text, View } from 'react-native';
import Svg, { Polyline } from 'react-native-svg';
import { formatBMI } from '@/services/body-weight-service';
import type { WeightTrendPoint } from '@/services/body-weight-service';
import { colors, radii, spacing, typography } from '@/theme/tokens';

interface WeightTrendCardProps {
  latest: { weightKg: number } | null;
  bmi: number | null;
  change: { change: number; percent: number } | null;
  trend: WeightTrendPoint[];
}

/** 体重趋势卡片：最新体重、BMI、近期变化和迷你折线图。 */
export function WeightTrendCard({ latest, bmi, change, trend }: WeightTrendCardProps) {
  const points = trend.filter((point) => point.weightKg !== null) as { localDate: string; weightKg: number }[];
  return (
    <View style={styles.card}>
      <View style={styles.top}>
        <View>
          <Text style={styles.eyebrow}>WEIGHT TREND</Text>
          <Text style={styles.value}>{latest ? `${latest.weightKg} kg` : '未记录'}</Text>
        </View>
        <View style={styles.right}>
          <View style={styles.stat}><Text style={[styles.statValue, { color: colors.cyan }]}>{formatBMI(bmi)}</Text><Text style={styles.statLabel}>BMI</Text></View>
          <View style={styles.stat}><Text style={[styles.statValue, { color: change ? (change.change > 0 ? colors.signal : change.change < 0 ? colors.cyan : colors.textMuted) : colors.textDim }]}>{change ? `${change.change > 0 ? '+' : ''}${change.change}` : '--'}</Text><Text style={styles.statLabel}>变化 kg</Text></View>
        </View>
      </View>
      {points.length >= 2 ? <WeightSparkline points={points} /> : null}
    </View>
  );
}

/** 迷你折线图：用 SVG 绘制体重趋势。 */
export function WeightSparkline({ points }: { points: { weightKg: number }[] }) {
  const weights = points.map((point) => point.weightKg);
  const min = Math.min(...weights);
  const max = Math.max(...weights);
  const range = max - min || 1;
  const width = 280;
  const height = 40;
  const step = width / (points.length - 1);
  const coords = points.map((point, index) => {
    const x = index * step;
    const y = height - ((point.weightKg - min) / range) * height;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  return (
    <View style={styles.sparklineWrap}>
      <Svg height={height} width={width}>
        <Polyline fill="none" points={coords} stroke={colors.signal} strokeWidth={2} />
      </Svg>
    </View>
  );
}

/** 90 天体重折线图：用 SVG 绘制较大的趋势图。 */
export function WeightLineChart({ points }: { points: WeightTrendPoint[] }) {
  const valid = points.filter((point) => point.weightKg !== null) as { localDate: string; weightKg: number }[];
  if (valid.length < 2) return null;
  const weights = valid.map((point) => point.weightKg);
  const min = Math.min(...weights);
  const max = Math.max(...weights);
  const range = max - min || 1;
  const width = 300;
  const height = 80;
  const step = width / (valid.length - 1);
  const coords = valid.map((point, index) => {
    const x = index * step;
    const y = height - ((point.weightKg - min) / range) * (height - 10) - 5;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  return (
    <View style={styles.lineChartWrap}>
      <Svg height={height} width={width}>
        <Polyline fill="none" points={coords} stroke={colors.signal} strokeWidth={2} />
      </Svg>
      <View style={styles.lineChartLabels}>
        <Text style={styles.lineChartLabel}>{valid[0]!.weightKg.toFixed(1)} kg</Text>
        <Text style={styles.lineChartLabel}>{valid[valid.length - 1]!.weightKg.toFixed(1)} kg</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, padding: spacing.lg },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  eyebrow: { ...typography.data, color: colors.textDim, fontSize: 9 },
  value: { ...typography.title, color: colors.text, fontSize: 22, marginTop: 4 },
  right: { flexDirection: 'row', gap: spacing.lg },
  stat: { alignItems: 'center' },
  statValue: { ...typography.data, fontSize: 16 },
  statLabel: { ...typography.body, color: colors.textDim, fontSize: 9, marginTop: 2 },
  sparklineWrap: { marginTop: spacing.md, alignItems: 'center' },
  lineChartWrap: { marginTop: spacing.md, alignItems: 'center', borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, padding: spacing.md },
  lineChartLabels: { flexDirection: 'row', justifyContent: 'space-between', width: '100%', marginTop: spacing.xs },
  lineChartLabel: { ...typography.body, color: colors.textDim, fontSize: 9 },
});
