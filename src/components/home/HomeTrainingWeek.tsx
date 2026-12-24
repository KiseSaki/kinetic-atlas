import { ChevronRight } from 'lucide-react-native';
import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { homeTrainingWeek } from '@/services/home-week-service';
import { useScreenTheme } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { LocalDateKey, WorkoutLog } from '@/types/training';

const { radii, spacing, typography } = appearanceTokens;
const weekdays = ['一', '二', '三', '四', '五', '六', '日'] as const;

export function HomeTrainingWeek({ logs, today, onOpenCalendar }: {
  logs: readonly WorkoutLog[];
  today: LocalDateKey;
  onOpenCalendar: () => void;
}) {
  const { colors } = useScreenTheme();
  const week = useMemo(() => homeTrainingWeek(logs, today), [logs, today]);
  const dayLabels = week.days.map(({ date, sessions, status }, index) => (
    `周${weekdays[index]} ${Number(date.slice(-2))} 日${status === 'today' ? '，今天' : ''}，${sessions ? `打卡 ${sessions} 场` : status === 'future' ? '未到' : '无打卡'}`
  ));
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={['本周训练，打开训练日历', ...dayLabels].join('。')}
      onPress={onOpenCalendar}
      style={({ pressed }) => [styles.panel, { backgroundColor: colors.surfaceInset }, pressed && styles.pressed]}>
      <View style={styles.heading}>
        <Text style={[styles.title, { color: colors.textPrimary }]}>本周训练</Text>
        {week.trainingDays > 0 && <Text style={[styles.summary, { color: colors.textSecondary }]}>打卡 {week.trainingDays} 天</Text>}
        <ChevronRight size={16} color={colors.textSecondary} accessible={false} />
      </View>
      <View style={styles.row}>
        {weekdays.map((day, index) => (
          <Text key={day} style={[styles.day, typography.label, {
            color: week.days[index]?.status === 'today' ? colors.actionPrimary : colors.textSecondary,
          }]}>
            {day}
          </Text>
        ))}
      </View>
      <View style={styles.row}>
        <View style={[styles.track, { backgroundColor: colors.divider }]} />
        {week.days.map(({ date, sessions, status }) => {
          const current = status === 'today';
          const logged = sessions > 0;
          const color = logged ? colors.onActionPrimary
            : current ? colors.actionPrimary : status === 'future' ? colors.textTertiary : colors.textSecondary;
          return (
            <View key={date} style={styles.day}>
              <View style={[styles.marker, {
                backgroundColor: colors.surfaceInset, borderColor: current ? colors.actionPrimary : 'transparent',
              }]}>
                <View style={[styles.date, { backgroundColor: logged ? colors.actionPrimary : colors.surfaceInset }]}>
                  <Text maxFontSizeMultiplier={1.45} style={[styles.dateNumber, { color }]}>{Number(date.slice(-2))}</Text>
                </View>
              </View>
            </View>
          );
        })}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  panel: { borderRadius: radii.panel, paddingHorizontal: spacing.md, paddingVertical: spacing.md, gap: spacing.xs },
  heading: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.xs },
  title: { ...typography.section, flex: 1, minWidth: 0 },
  summary: { ...typography.supporting, fontVariant: typography.metric.fontVariant, flexShrink: 1, textAlign: 'right' },
  row: { flexDirection: 'row', alignItems: 'center' },
  day: { flex: 1, minWidth: 0, textAlign: 'center', alignItems: 'center' },
  track: { position: 'absolute', left: '7.14%', right: '7.14%', top: '50%', height: StyleSheet.hairlineWidth },
  marker: { width: 32, height: 32, borderRadius: radii.pill, borderWidth: 1, padding: 2, maxWidth: '100%' },
  date: { flex: 1, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
  dateNumber: { ...typography.supporting, fontWeight: '600', fontVariant: typography.metric.fontVariant },
  pressed: { opacity: 0.76 },
});
