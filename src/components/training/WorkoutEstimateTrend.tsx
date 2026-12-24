import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Polyline } from 'react-native-svg';
import type { EstimatedOneRepMax, PersonalRecordSession } from '@/services/personal-record-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import { formatPersonalRecordPair, PersonalRecordEstimateRow } from './PersonalRecordRow';

const { radii, spacing, touchTargets, typography } = appearanceTokens;
const pageSize = 8;
const graphSize = 8;
const graphHeight = 100;
const graphInset = 10;
const sides = [undefined, 'left', 'right'] as const;

type EstimatePoint = { logId: string; localDate: string; estimate: EstimatedOneRepMax };

export function WorkoutEstimateTrend({ sessions, width, onOpenLog }: {
  sessions: readonly PersonalRecordSession[];
  width: number;
  onOpenLog: (logId: string) => void;
}) {
  const { theme: { colors } } = useAppearance();
  const [limit, setLimit] = useState(pageSize);
  const recorded = sessions.filter(({ estimates }) => estimates.length > 0);
  const graphs = sides.flatMap((side) => {
    const points: EstimatePoint[] = [];
    for (const { logId, localDate, estimates } of recorded) {
      const estimate = estimates.find(({ group }) => group.side === side);
      if (estimate) points.push({ logId, localDate, estimate });
      if (points.length === graphSize) break;
    }
    return points.length >= 2 ? [{ side, points: points.reverse() }] : [];
  });

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>估算 1RM 趋势</Text>
      <View style={[styles.formula, { backgroundColor: colors.surfaceInset }]}>
        <Text style={[typography.supporting, { color: colors.textPrimary }]}>仅使用负重为正、完成 1–10 次的可比正式组。</Text>
        <Text style={[typography.supporting, { color: colors.textPrimary }]}>1 次取该组重量。2–10 次用重量 ×（1 + 次数 ÷ 30）。</Text>
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>估算值供趋势对照，并非实测最大重量。</Text>
      </View>
      {graphs.map(({ side, points }) => (
        <EstimateGraph key={side ?? 'ordinary'} points={points} width={width - spacing.md * 2}
          sideLabel={side === 'left' ? '左侧' : side === 'right' ? '右侧' : undefined} />
      ))}
      {recorded.length === 0 ? <Text style={[typography.body, { color: colors.textSecondary }]}>暂无符合估算条件的组。</Text>
        : graphs.length === 0 ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>有两次可比估算后会显示趋势。</Text> : null}
      {recorded.slice(0, limit).flatMap(({ logId, localDate, estimates }) => estimates.map((estimate) => (
        <PersonalRecordEstimateRow key={`${logId}-${estimate.group.side ?? 'ordinary'}`}
          estimate={estimate} localDate={localDate} onOpen={() => onOpenLog(logId)} />
      )))}
      {recorded.length > limit && (
        <Pressable accessibilityRole="button" onPress={() => setLimit((current) => current + pageSize)} style={styles.more}>
          <Text style={[typography.body, { color: colors.actionPrimary }]}>显示更早估算</Text>
        </Pressable>
      )}
    </View>
  );
}

function EstimateGraph({ points, width, sideLabel }: {
  points: readonly EstimatePoint[];
  width: number;
  sideLabel: string | undefined;
}) {
  const { theme: { colors } } = useAppearance();
  const graphWidth = Math.max(width, graphInset * 2 + 1);
  const values = points.map(({ estimate }) => estimate.value);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const coordinates = values.map((value, index) => ({
    x: graphInset + index * (graphWidth - graphInset * 2) / (values.length - 1),
    y: high === low ? graphHeight / 2 : graphInset + (high - value) / (high - low) * (graphHeight - graphInset * 2),
  }));
  const [lowLabel, highLabel] = formatPersonalRecordPair(low, high);
  const range = low === high ? `${highLabel} kg` : `${lowLabel}–${highLabel} kg`;
  return (
    <View style={[styles.graph, { backgroundColor: colors.surfaceRaised }]}>
      <Text style={[styles.graphTitle, { color: colors.textPrimary }]}>
        最近 {points.length} 次{sideLabel ? ` · ${sideLabel}` : ''} · {range}
      </Text>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Svg viewBox={`0 0 ${graphWidth} ${graphHeight}`} width="100%" height={graphHeight} accessible={false}>
          <Line x1={graphInset} x2={graphWidth - graphInset} y1={graphHeight / 2} y2={graphHeight / 2}
            stroke={colors.controlBorder} strokeDasharray="3 5" strokeWidth={1} />
          <Polyline points={coordinates.map(({ x, y }) => `${x},${y}`).join(' ')}
            stroke={colors.progress} strokeWidth={2} fill="none" />
          {coordinates.map(({ x, y }, index) => (
            <Circle key={points[index]?.logId ?? index} cx={x} cy={y} r={3.5}
              fill={colors.surfaceRaised} stroke={colors.progress} strokeWidth={2} />
          ))}
        </Svg>
      </View>
      <View style={styles.dateRange}>
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>{points[0]?.localDate}</Text>
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>{points.at(-1)?.localDate}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.sm },
  formula: { padding: spacing.md, borderRadius: radii.control, gap: spacing.xs },
  graph: { padding: spacing.md, borderRadius: radii.panel, gap: spacing.xs },
  graphTitle: { ...typography.body, fontVariant: typography.metric.fontVariant, fontWeight: '600' },
  dateRange: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.xs },
  more: { minHeight: touchTargets.android, alignSelf: 'flex-start', justifyContent: 'center', paddingVertical: spacing.sm },
});
