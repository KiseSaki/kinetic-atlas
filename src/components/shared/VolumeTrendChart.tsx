import { ChevronRight } from 'lucide-react-native';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { formatWorkoutMetrics } from '@/components/training/workout-log-display';
import { formatWeekLabel, type TrainingDayStats, type VolumeTrendPoint } from '@/services/statistics-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { LocalDateKey } from '@/types/training';

const { spacing, typography, radii, touchTargets } = appearanceTokens;
const plotColumnWidth = 48;
const chartPageSize = 8;

type ChartStats = TrainingDayStats | VolumeTrendPoint;
type ChartPoint = { id: LocalDateKey; label: string; spokenLabel: string; stats: ChartStats };

export function TrainingDayChart({ days, onOpenDate }: {
  days: readonly TrainingDayStats[];
  onOpenDate: (date: LocalDateKey) => void;
}) {
  const { theme: { colors } } = useAppearance();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  const [selectedDate, setSelectedDate] = useState<LocalDateKey>();
  const [showData, setShowData] = useState(false);
  const [limit, setLimit] = useState(chartPageSize);
  const recorded = days.filter(({ logCount }) => logCount > 0);
  const visibleDays = recorded.slice(-limit).reverse();
  if (recorded.length === 0) return null;
  const selected = days.find(({ localDate }) => localDate === selectedDate) ?? recorded.at(-1);
  const open = (date: LocalDateKey) => {
    setSelectedDate(date);
    onOpenDate(date);
  };
  return (
    <View style={styles.section}>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>每日有效组</Text>
      {!largeText && <TrainingBarPlot points={days.map((day) => ({
        id: day.localDate, label: day.localDate.slice(5).replace('-', '/'), spokenLabel: day.localDate, stats: day,
      }))} selected={selected?.localDate} onSelect={open} />}
      {selected && ((!largeText && !showData) || selected.logCount === 0) && (
        <ChartRow label={selected.localDate} detail={chartDetail(selected)} selected
          onPress={() => open(selected.localDate)} actionLabel="查看当日记录" />
      )}
      {!largeText && <ChartTextAction title={showData ? '收起日期数据' : '查看日期数据'} expanded={showData} onPress={() => setShowData((value) => !value)} />}
      {(largeText || showData) && (
        <View>
          {visibleDays.map((day) => (
            <ChartRow key={day.localDate} label={day.localDate} detail={chartDetail(day)} selected={day.localDate === selected?.localDate}
              onPress={() => open(day.localDate)} />
          ))}
          {recorded.length > limit && <ChartTextAction title="显示更早日期" onPress={() => setLimit((current) => current + chartPageSize)} />}
        </View>
      )}
    </View>
  );
}

export function VolumeTrendChart({ points, onOpenDate }: {
  points: readonly VolumeTrendPoint[];
  onOpenDate?: (date: LocalDateKey) => void;
}) {
  const { theme: { colors } } = useAppearance();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  const [selectedWeek, setSelectedWeek] = useState<LocalDateKey>();
  const [showData, setShowData] = useState(false);
  const active = points.find(({ weekKey }) => weekKey === selectedWeek) ?? points.filter(({ logCount }) => logCount > 0).at(-1);
  if (!active) return <Text style={[typography.supporting, { color: colors.textSecondary }]}>近 8 周没有训练记录。</Text>;
  return (
    <View style={styles.section}>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>每周有效组</Text>
      {!largeText && <TrainingBarPlot points={points.map((point) => ({
        id: point.weekKey, label: formatWeekLabel(point.weekKey), spokenLabel: rangeLabel(point.weekKey, point.endDate), stats: point,
      }))} selected={active.weekKey} onSelect={setSelectedWeek} />}
      {!largeText && <ChartTextAction title={showData ? '收起每周数据' : '查看每周数据'}
        expanded={showData} onPress={() => setShowData((value) => !value)} />}
      {(largeText || showData) && (
        <View>
          {points.map((point) => <ChartRow key={point.weekKey} label={rangeLabel(point.weekKey, point.endDate)}
            detail={chartDetail(point)}
            selected={active.weekKey === point.weekKey} onPress={() => setSelectedWeek(point.weekKey)} />)}
        </View>
      )}
      <Text style={[styles.selectionLabel, { color: colors.textPrimary }]}>{rangeLabel(active.weekKey, active.endDate)}</Text>
      <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.textSecondary }]}>{chartDetail(active)}</Text>
      {active.logCount > 0 ? (
        <View>
          {active.days.filter(({ logCount }) => logCount > 0).map((day) => (
            <ChartRow key={day.localDate} label={day.localDate} detail={chartDetail(day)}
              {...(onOpenDate ? { onPress: () => onOpenDate(day.localDate) } : {})} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function TrainingBarPlot({ points, selected, onSelect }: {
  points: readonly ChartPoint[];
  selected?: LocalDateKey | undefined;
  onSelect: (date: LocalDateKey) => void;
}) {
  const { theme: { colors } } = useAppearance();
  const scroll = useRef<ScrollView>(null);
  const [viewport, setViewport] = useState(0);
  const selectedIndex = points.findIndex(({ id }) => id === selected);
  useEffect(() => {
    if (!viewport || selectedIndex < 0) return;
    const offset = selectedIndex * (plotColumnWidth + spacing.xs) + plotColumnWidth / 2 - viewport / 2;
    const frame = requestAnimationFrame(() => scroll.current?.scrollTo({ x: Math.max(0, offset), animated: false }));
    return () => cancelAnimationFrame(frame);
  }, [selectedIndex, viewport]);
  const max = Math.max(1, ...points.map(({ stats }) => stats.totalSets));
  const incomplete = points.some(({ stats }) => stats.logCount && !stats.groupCountsKnown);
  return (
    <>
      <ScrollView ref={scroll} horizontal onLayout={(event) => setViewport(event.nativeEvent.layout.width)}
        showsHorizontalScrollIndicator={points.length * (plotColumnWidth + spacing.xs) > viewport}
        contentContainerStyle={styles.chart}>
        {points.map((point) => {
          const active = point.id === selected;
          const { logCount, totalSets, groupCountsKnown, hasKnownGroupCount } = point.stats;
          const value = !logCount ? '—' : !hasKnownGroupCount ? '未记' : groupCountsKnown ? totalSets : `已知 ${totalSets}`;
          return (
            <Pressable key={point.id} accessibilityRole="button" accessibilityState={{ selected: active }} aria-pressed={active}
              accessibilityLabel={`${point.spokenLabel}，${chartDetail(point.stats)}`}
              onPress={() => onSelect(point.id)} style={({ pressed }) => [styles.column, active && { backgroundColor: colors.surfaceInset },
                pressed && styles.pressed]}>
              <View style={[styles.barArea, { borderBottomColor: colors.divider }]} aria-hidden>
                {logCount > 0 && (totalSets > 0
                  ? <View style={[styles.bar, { height: `${totalSets / max * 100}%`, backgroundColor: colors.progress }]} />
                  : groupCountsKnown ? <View style={[styles.zero, { borderColor: colors.actionPrimary }]} />
                    : <Text style={[typography.body, { color: colors.textSecondary }]}>?</Text>)}
              </View>
              <Text style={[styles.chartLabel, { color: active ? colors.actionPrimary : colors.textSecondary }]}>{point.label}</Text>
              <Text style={[styles.chartValue, { color: colors.textPrimary }]}>{value}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <Text style={[typography.label, { color: colors.textSecondary }]}>
        — 无训练 · ○ 0 组{incomplete ? ' · ? 组数未记全 ·「已知」为已记录组数' : ''}
      </Text>
    </>
  );
}

function ChartRow({ label, detail, selected, onPress, actionLabel }: {
  label: string;
  detail: string;
  selected?: boolean;
  onPress?: () => void;
  actionLabel?: string;
}) {
  const { theme: { colors } } = useAppearance();
  const body: ReactNode = (
    <View style={styles.rowCopy}>
      <Text style={[styles.selectionLabel, { color: colors.textPrimary }]}>{label}</Text>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>{detail}</Text>
      {actionLabel && <Text style={[typography.supporting, { color: colors.actionPrimary }]}>{actionLabel}</Text>}
    </View>
  );
  const style = [styles.row, { borderBottomColor: colors.divider, backgroundColor: selected ? colors.surfaceInset : colors.page }];
  if (!onPress) return <View style={style}>{body}</View>;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} accessibilityState={selected === undefined ? undefined : { selected }}
      aria-pressed={selected}
      style={({ pressed }) => [style, pressed && styles.pressed]}>
      {body}
      <ChevronRight size={16} color={colors.actionPrimary} accessible={false} />
    </Pressable>
  );
}

function ChartTextAction({ title, expanded, onPress }: { title: string; expanded?: boolean; onPress: () => void }) {
  const { theme: { colors } } = useAppearance();
  return <Pressable accessibilityRole="button" accessibilityState={{ expanded }} aria-expanded={expanded} onPress={onPress} style={styles.textAction}>
    <Text style={[typography.supporting, { color: colors.actionPrimary }]}>{title}</Text>
  </Pressable>;
}

function chartDetail({ logCount, totalSets, totalVolumeKg, volumeComplete, groupCountsKnown, hasKnownGroupCount, timedSeconds }: ChartStats) {
  if (!logCount) return '无训练记录';
  return `${logCount} 次训练 · ${formatWorkoutMetrics({
    effectiveSets: totalSets, groupCountsKnown, hasKnownGroupCount, volumeKg: totalVolumeKg, volumeComplete, timedSeconds,
  })}`;
}

function rangeLabel(start: LocalDateKey, end: LocalDateKey) {
  return start === end ? start : `${start} 至 ${end}`;
}

/** 格式化训练容量数值，超过 1000 kg 时以 k 为单位。 */
export function formatVolume(kg: number | null): string {
  if (kg === null) return '未记录';
  if (kg >= 1000) return `${Math.round(kg / 100) / 10}k`;
  return String(kg);
}

const styles = StyleSheet.create({
  section: { gap: spacing.sm },
  chart: { flexGrow: 1, flexDirection: 'row', gap: spacing.xs, paddingBottom: spacing.xs },
  column: { minWidth: plotColumnWidth, width: plotColumnWidth, alignItems: 'center', gap: spacing.xs,
    paddingBottom: spacing.xs, borderRadius: radii.small },
  barArea: { height: 74, width: '100%', justifyContent: 'flex-end', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  bar: { width: '52%', borderTopLeftRadius: radii.small, borderTopRightRadius: radii.small },
  zero: { width: 7, height: 7, marginBottom: 2, borderRadius: radii.pill, borderWidth: 1.5 },
  chartLabel: { ...typography.label, textAlign: 'center' },
  chartValue: { ...typography.label, fontVariant: typography.metric.fontVariant, textAlign: 'center' },
  row: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    paddingHorizontal: spacing.xs, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  rowCopy: { flex: 1, minWidth: 0, gap: spacing.xs },
  selectionLabel: { ...typography.body, fontWeight: '600', fontVariant: typography.metric.fontVariant },
  textAction: { minHeight: touchTargets.android, alignSelf: 'flex-start', justifyContent: 'center' },
  pressed: { opacity: 0.76 },
});
