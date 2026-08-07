import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { buildMonthGrid, countLogsByDate, toLocalDateKey } from '@/services/calendar-service';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import type { LocalDateKey, WorkoutLog } from '@/types/training';

const WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'];

interface MonthCalendarProps {
  year: number;
  month: number;
  logs: WorkoutLog[];
  selected?: LocalDateKey | null;
  today?: LocalDateKey;
  onSelectDate?: (key: LocalDateKey) => void;
}

export function MonthCalendar({ year, month, logs, selected, today, onSelectDate }: MonthCalendarProps) {
  const grid = useMemo(() => buildMonthGrid(year, month), [year, month]);
  const logCounts = useMemo(() => countLogsByDate(logs), [logs]);
  const todayKey = today ?? toLocalDateKey(new Date());

  return (
    <View style={styles.wrap}>
      <View style={styles.weekRow}>
        {WEEKDAY_LABELS.map((label) => <Text key={label} style={styles.weekday}>{label}</Text>)}
      </View>
      <View style={styles.grid}>
        {grid.map((key, index) => {
          if (!key) return <View key={`empty-${index}`} style={styles.cell} />;
          const count = logCounts.get(key) ?? 0;
          const isToday = key === todayKey;
          const isSelected = key === selected;
          const isCycleEnd = logs.some((log) => log.localDate === key && log.completedCycle);
          return (
            <Pressable
              accessibilityLabel={`${key}${count ? `，${count} 次训练` : ''}`}
              accessibilityRole={onSelectDate ? 'button' : undefined}
              disabled={!onSelectDate}
              key={key}
              onPress={() => onSelectDate?.(key)}
              style={styles.cell}
            >
              <View style={[styles.day, isSelected && styles.daySelected, isToday && styles.dayToday]}>
                <Text style={[styles.dayText, isSelected && styles.dayTextSelected, isToday && styles.dayTextToday]}>{Number(key.slice(8, 10))}</Text>
                {count > 0 ? <View style={[styles.dot, isSelected && styles.dotSelected]} /> : <View style={styles.dotSpacer} />}
              </View>
              {isCycleEnd ? <Text style={styles.cycleBadge}>✓</Text> : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: spacing.md, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  weekRow: { flexDirection: 'row' },
  weekday: { width: `${100 / 7}%`, textAlign: 'center', ...typography.label, color: colors.textDim, fontSize: 11, paddingVertical: spacing.xs },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: `${100 / 7}%`, aspectRatio: 1, alignItems: 'center', justifyContent: 'center', position: 'relative' },
  day: { width: 34, height: 34, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  daySelected: { backgroundColor: colors.signal },
  dayToday: { borderWidth: 1, borderColor: colors.cyan },
  dayText: { ...typography.body, color: colors.text, fontSize: 13 },
  dayTextSelected: { color: colors.ink, fontWeight: '700' },
  dayTextToday: { color: colors.cyan },
  dot: { width: 5, height: 5, borderRadius: 3, backgroundColor: colors.signal, marginTop: 2 },
  dotSelected: { backgroundColor: colors.ink },
  dotSpacer: { width: 5, height: 5, marginTop: 2 },
  cycleBadge: { position: 'absolute', top: 1, right: '8%', ...typography.data, color: colors.cyan, fontSize: 9 },
});
