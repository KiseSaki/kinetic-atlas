import { Check } from 'lucide-react-native';
import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { buildMonthGrid, countLogsByDate, toLocalDateKey } from '@/services/calendar-service';
import { useScreenTheme } from '@/theme/appearance-context';
import { appearanceTokens, spacing } from '@/theme/tokens';
import type { LocalDateKey, WorkoutLog } from '@/types/training';

const { radii, typography } = appearanceTokens;
const WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'];

interface MonthCalendarProps {
  year: number;
  month: number;
  logs: WorkoutLog[];
  skips?: readonly { localDate: LocalDateKey }[];
  selected?: LocalDateKey | null;
  today?: LocalDateKey;
  onSelectDate?: (key: LocalDateKey) => void;
}

export function MonthCalendar({ year, month, logs, skips, selected, today, onSelectDate }: MonthCalendarProps) {
  const { colors } = useScreenTheme();
  const weeks = useMemo(() => {
    const days = buildMonthGrid(year, month);
    const columns = WEEKDAY_LABELS.length;
    // 显式保留每周七列，避免原生布局将舍入后的第七格挤到下一行。
    return Array.from({ length: Math.ceil(days.length / columns) }, (_, week) =>
      WEEKDAY_LABELS.map((_, column) => days[week * columns + column] ?? null));
  }, [year, month]);
  const logCounts = useMemo(() => countLogsByDate(logs), [logs]);
  const skipDates = useMemo(() => new Set(skips?.map(({ localDate }) => localDate)), [skips]);
  const cycleEndDays = useMemo(() => new Set(logs.flatMap((log) => log.source === 'plan' && log.completedCycle ? [log.localDate] : [])), [logs]);
  const todayKey = today ?? toLocalDateKey(new Date());

  return (
    <View style={styles.wrap}>
      <View style={styles.weekRow}>
        {WEEKDAY_LABELS.map((label) => (
          <View key={label} style={styles.column}>
            <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.weekday, { color: colors.textSecondary }]}>{label}</Text>
          </View>
        ))}
      </View>
      <View>
        {weeks.map((week, row) => (
          <View key={row} style={styles.weekRow}>
            {week.map((key, column) => {
              if (!key) return <View key={`empty-${column}`} aria-hidden style={[styles.column, styles.cell]} />;
              const count = logCounts.get(key) ?? 0;
              const isToday = key === todayKey;
              const isSelected = key === selected;
              const isCycleEnd = cycleEndDays.has(key);
              const isSkip = skipDates.has(key);
              const accent = isSelected ? colors.onActionPrimary : colors.actionPrimary;
              return (
                <Pressable
                  accessibilityLabel={`${key}${count ? `，${count} 次训练` : '，无打卡'}${isToday ? '，今天' : ''}${isCycleEnd ? '，进入下一轮' : ''}${isSkip ? '，有跳过记录' : ''}`}
                  accessibilityRole={onSelectDate ? 'button' : undefined}
                  accessibilityState={{ selected: isSelected, disabled: !onSelectDate }}
                  aria-pressed={onSelectDate ? isSelected : undefined}
                  disabled={!onSelectDate}
                  key={key}
                  onPress={() => onSelectDate?.(key)}
                  style={({ pressed }) => [styles.column, styles.cell, pressed && styles.pressed]}
                >
                  <View style={[
                    styles.day,
                    isSelected && { backgroundColor: colors.actionPrimary },
                    isToday && !isSelected && { borderWidth: 1, borderColor: colors.focusRing },
                  ]}>
                    <Text numberOfLines={1} adjustsFontSizeToFit style={[
                      styles.dayNumber, { color: isSelected ? colors.onActionPrimary : colors.textPrimary },
                      (isSelected || isToday || count > 0) && styles.emphasizedDay,
                    ]}>{Number(key.slice(8, 10))}</Text>
                    <View style={styles.markers} aria-hidden>
                      {count === 1 && <View style={[styles.dot, { backgroundColor: accent }]} />}
                      {count > 1 && <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.count, { color: accent }]}>{count}</Text>}
                      {isCycleEnd && <Check size={11} color={isSelected ? accent : colors.success} accessible={false} />}
                      {isSkip && <View style={[styles.skip, { backgroundColor: isSelected ? accent : colors.textSecondary }]} />}
                    </View>
                  </View>
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: spacing.xs },
  weekRow: { flexDirection: 'row' },
  column: { flex: 1, minWidth: 0 },
  weekday: { ...typography.label, textAlign: 'center', paddingVertical: spacing.sm },
  cell: { minHeight: appearanceTokens.touchTargets.android, padding: spacing.xs, alignItems: 'center', justifyContent: 'center' },
  day: { width: '100%', maxWidth: 52, minHeight: 40, paddingVertical: spacing.xs, borderRadius: radii.control, alignItems: 'center', justifyContent: 'center' },
  dayNumber: { ...typography.supporting, maxWidth: '100%', fontVariant: typography.metric.fontVariant },
  emphasizedDay: { fontWeight: '700' },
  pressed: { opacity: 0.68 },
  markers: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', maxWidth: '100%', minHeight: 11, columnGap: 2 },
  dot: { width: 5, height: 5, borderRadius: 3 },
  count: { ...typography.label, maxWidth: '100%', fontVariant: typography.metric.fontVariant },
  skip: { width: 8, height: 1 },
});
