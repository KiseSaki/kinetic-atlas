import { useFocusEffect, useRouter } from 'expo-router';
import { ArrowLeft, Check, ChevronLeft, ChevronRight, ClipboardCheck, Minus, Plus } from 'lucide-react-native';
import { useCallback, useContext, useMemo, useState } from 'react';
import { Animated, AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { useReducedMotionPreference } from '@/components/navigation/use-pill-motion';
import { FloatingTabBarContext } from '@/components/screen-layout';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { MonthCalendar } from '@/components/training/MonthCalendar';
import { ManualWorkoutEditor } from '@/components/training/ManualWorkoutEditor';
import { formatWorkoutMetrics, workoutLogTitle } from '@/components/training/workout-log-display';
import { calendarOpeningDate, daysInMonth, parseLocalDateKey, toLocalDateKey } from '@/services/calendar-service';
import { trainingLogsForDate } from '@/services/statistics-service';
import { summarizeWorkoutOutcome } from '@/services/workout-summary-service';
import { goalDescription } from '@/components/training/WorkoutGoalProgress';
import { useContentReveal } from '@/hooks/use-content-reveal';
import { selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { LocalDateKey } from '@/types/training';

const { iconSizes, radii, spacing, touchTargets, typography } = appearanceTokens;
const localClock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });

export function TrainingCalendar({ date, onBack }: {
  date?: string | string[] | undefined;
  onBack?: () => void;
}) {
  const [today, setToday] = useState(() => toLocalDateKey(new Date()));
  useFocusEffect(useCallback(() => {
    let rollover: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(rollover);
      const now = new Date();
      setToday(toLocalDateKey(now));
      const midnight = new Date(now);
      midnight.setHours(24, 0, 0, 0);
      rollover = setTimeout(refresh, midnight.getTime() - now.getTime());
    };
    refresh();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => {
      clearTimeout(rollover);
      subscription.remove();
    };
  }, []));

  const requestedDate = calendarOpeningDate(date, '');
  return <CalendarHistory key={requestedDate} openingDate={requestedDate || today} today={today} onBack={onBack} />;
}

function CalendarHistory({ openingDate, today, onBack }: {
  openingDate: LocalDateKey;
  today: LocalDateKey;
  onBack: (() => void) | undefined;
}) {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const reduced = useReducedMotionPreference();
  const history = useUserStore(selectWorkoutLogHistory);
  const { logs } = history;
  const skips = useUserStore((state) => state.workoutSkips);
  const [{ selected, monthOffset }, setCalendar] = useState({ selected: openingDate, monthOffset: 0 });
  const [manualDate, setManualDate] = useState<LocalDateKey | null>(null);
  const { year, month } = parseLocalDateKey(selected);
  const monthReveal = useContentReveal(`${year}-${month}`, !reduced, appearanceTokens.motion.transition);
  const dayReveal = useContentReveal(selected, !reduced, appearanceTokens.motion.transition);
  const dayLogs = useMemo(() => trainingLogsForDate(logs, selected), [logs, selected]);
  const daySkips = skips.filter(({ localDate }) => localDate === selected);
  const monthKey = selected.slice(0, 7);
  const hasMonthLogs = logs.some(({ localDate }) => localDate.startsWith(monthKey));
  const hasMonthCycle = logs.some((log) => log.source === 'plan' && log.completedCycle && log.localDate.startsWith(monthKey));
  const hasMonthSkips = skips.some(({ localDate }) => localDate.startsWith(monthKey));
  const isFuture = selected > today;
  const setTabModalVisible = useContext(FloatingTabBarContext)?.setModalVisible;
  useFocusEffect(useCallback(() => {
    if (!manualDate || !setTabModalVisible) return;
    setTabModalVisible(true);
    return () => { setTabModalVisible(false); };
  }, [manualDate, setTabModalVisible]));

  const selectDate = (next: LocalDateKey) => setCalendar((previous) => {
    if (next === previous.selected) return previous;
    const { year: nextYear, month: nextMonth } = parseLocalDateKey(next);
    const current = parseLocalDateKey(previous.selected);
    const crossesMonth = nextYear !== current.year || nextMonth !== current.month;
    return {
      selected: next,
      monthOffset: crossesMonth ? (next > previous.selected ? spacing.sm : -spacing.sm) : previous.monthOffset,
    };
  });

  const shiftMonth = (delta: number) => setCalendar((previous) => {
    const { year, month, day } = parseLocalDateKey(previous.selected);
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    date.setFullYear(year, month - 1 + delta, 1);
    // 跨月时保留日号，短月落在最后一个真实日期。
    date.setDate(Math.min(day, daysInMonth(date.getFullYear(), date.getMonth() + 1)));
    return { selected: toLocalDateKey(date), monthOffset: delta * spacing.sm };
  });

  return (
    <Screen scroll layout="standard" contentStyle={styles.content}>
      <View style={styles.nav}>
        {onBack && (
          <Pressable accessibilityRole="button" accessibilityLabel="返回" onPress={onBack} style={styles.back}>
            <ArrowLeft color={colors.actionPrimary} size={22} accessible={false} />
          </Pressable>
        )}
        <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>训练日历</Text>
        {selected !== today && (
          <Pressable accessibilityRole="button" onPress={() => selectDate(today)}
            style={({ pressed }) => [styles.today, pressed && styles.pressed]}>
            <Text style={[typography.supporting, { color: colors.actionPrimary }]}>回到今天</Text>
          </Pressable>
        )}
      </View>
      <SurfaceGroup style={styles.calendar}>
        <View style={styles.monthBar}>
          <Pressable accessibilityRole="button" accessibilityLabel="上一个月" onPress={() => shiftMonth(-1)}
            style={({ pressed }) => [styles.monthButton, pressed && styles.pressed]}>
            <ChevronLeft color={colors.actionPrimary} size={20} accessible={false} />
          </Pressable>
          <Text accessibilityLiveRegion="polite" style={[styles.month, { color: colors.textPrimary }]}>{year} 年 {month} 月</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="下一个月" onPress={() => shiftMonth(1)}
            style={({ pressed }) => [styles.monthButton, pressed && styles.pressed]}>
            <ChevronRight color={colors.actionPrimary} size={20} accessible={false} />
          </Pressable>
        </View>
        <Animated.View testID="calendar-month-content" style={!reduced && {
          opacity: monthReveal.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1] }),
          transform: [{ translateX: monthReveal.interpolate({ inputRange: [0, 1], outputRange: [monthOffset, 0] }) }],
        }}>
          <MonthCalendar logs={logs} skips={skips} month={month} onSelectDate={selectDate} selected={selected} today={today} year={year} />
        </Animated.View>
        {(hasMonthLogs || hasMonthSkips) && <View style={[styles.legend, { borderTopColor: colors.divider }]}>
          {hasMonthLogs && <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: colors.actionPrimary }]} aria-hidden />
            <Text style={[typography.label, { color: colors.textSecondary }]}>打卡次数</Text>
          </View>}
          {hasMonthCycle && <View style={styles.legendItem}>
            <Check color={colors.success} size={14} aria-hidden />
            <Text style={[typography.label, { color: colors.textSecondary }]}>进入下一轮</Text>
          </View>}
          {hasMonthSkips && <View style={styles.legendItem}>
            <Minus color={colors.textSecondary} size={14} aria-hidden />
            <Text style={[typography.label, { color: colors.textSecondary }]}>跳过</Text>
          </View>}
        </View>}
      </SurfaceGroup>

      <SurfaceGroup style={styles.details}>
        <View style={styles.dayHeading}>
          <View style={styles.dayTitle}>
            <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={[styles.dayDate, { color: colors.textPrimary }]}>{selected}</Text>
            {!!dayLogs.length && <Text style={[typography.supporting, { color: colors.textSecondary }]}>{dayLogs.length} 次训练</Text>}
          </View>
          {!isFuture && <Pressable accessibilityRole="button" onPress={() => setManualDate(selected)}
            style={({ pressed }) => [styles.addEntry, { backgroundColor: colors.actionPrimary }, pressed && styles.pressed]}>
            <Plus size={iconSizes.inline} color={colors.onActionPrimary} accessible={false} />
            <Text style={[styles.addEntryLabel, { color: colors.onActionPrimary }]}>补录训练</Text>
          </Pressable>}
        </View>
        <Animated.View testID="calendar-day-content" style={[styles.dayContent, !reduced && {
          opacity: dayReveal.interpolate({ inputRange: [0, 1], outputRange: [0.68, 1] }),
          transform: [{ translateY: dayReveal.interpolate({ inputRange: [0, 1], outputRange: [spacing.xs, 0] }) }],
        }]}>
          {dayLogs.map((log, index) => {
            const outcome = summarizeWorkoutOutcome(log);
            const completedAt = log.source === 'manual' ? null : new Date(log.completedAt);
            const clock = completedAt && Number.isFinite(completedAt.getTime()) ? localClock.format(completedAt) : '';
            const title = workoutLogTitle(log);
            const source = log.source === 'plan' ? [log.planNameSnapshot, `第 ${log.cycleNumber} 轮`, log.completedCycle && '进入下一轮',
              outcome.goals && goalDescription(outcome.goals)] : [];
            const originalDate = history.byLog.get(log.id)?.original.localDate;
            const meta = [clock, ...source, formatWorkoutMetrics(outcome), originalDate && originalDate !== log.localDate ? '日期已更正' : ''].filter(Boolean).join(' · ');
            return (
              <Pressable key={log.id} accessibilityRole="button"
                onPress={() => router.push({ pathname: '/workout/log/[id]', params: { id: log.id } })}
                style={({ pressed }) => [styles.log, index > 0 && { borderTopColor: colors.divider, borderTopWidth: StyleSheet.hairlineWidth }, pressed && styles.pressed]}>
                <ClipboardCheck color={colors.textSecondary} size={iconSizes.navigation} accessible={false} />
                <View style={styles.logCopy}>
                  <Text style={[styles.logLabel, { color: colors.textPrimary }]}>{title}</Text>
                  <Text style={[typography.supporting, { color: colors.textSecondary }]}>{meta}</Text>
                </View>
                <ChevronRight color={colors.textTertiary} size={iconSizes.inline} accessible={false} />
              </Pressable>
            );
          })}
          {daySkips.map((skip) => (
            <View key={skip.id} style={[styles.skip, { borderTopColor: colors.divider }]}>
              <Text style={[typography.body, { color: colors.textPrimary }]}>已跳过 · {skip.sessionNameSnapshot.trim() || '计划训练'}</Text>
              <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                {[skip.planNameSnapshot, `第 ${skip.cycleNumber} 轮`, skip.reason].filter(Boolean).join(' · ')}
              </Text>
            </View>
          ))}
          {!dayLogs.length && !daySkips.length && (
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>当天无记录</Text>
          )}
          {isFuture && <Text style={[typography.supporting, { color: colors.textSecondary }]}>未来日期不可补录。</Text>}
        </Animated.View>
      </SurfaceGroup>
      {manualDate && <ManualWorkoutEditor key={manualDate} date={manualDate}
        onClose={() => setManualDate(null)} onSaved={(id) => {
          setManualDate(null);
          router.push({ pathname: '/workout/log/[id]', params: { id } });
        }} />}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  nav: { flexDirection: 'row', alignItems: 'center', minHeight: touchTargets.android, gap: spacing.sm },
  back: { minWidth: touchTargets.minimum, minHeight: touchTargets.android, alignItems: 'flex-start', justifyContent: 'center' },
  title: { ...typography.title, fontWeight: '800', flex: 1, minWidth: 0 },
  calendar: { paddingVertical: spacing.sm },
  monthBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, paddingHorizontal: spacing.sm },
  monthButton: { minWidth: touchTargets.android, minHeight: touchTargets.android, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.68 },
  month: { ...typography.section, fontVariant: typography.metric.fontVariant, flex: 1, minWidth: 0, textAlign: 'center' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.lg, rowGap: spacing.xs, justifyContent: 'center',
    marginHorizontal: spacing.md, marginTop: spacing.sm, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  legendDot: { width: 6, height: 6, marginHorizontal: spacing.xs, borderRadius: radii.pill },
  details: { gap: spacing.sm, padding: spacing.lg },
  dayHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  dayTitle: { flexGrow: 1, flexBasis: 120, gap: spacing.xs },
  dayDate: { ...typography.section, fontVariant: typography.metric.fontVariant },
  dayContent: { gap: spacing.xs },
  today: { minHeight: touchTargets.minimum, maxWidth: '46%', justifyContent: 'center', paddingHorizontal: spacing.sm },
  addEntry: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: spacing.xs, borderRadius: radii.control, paddingVertical: spacing.xs, paddingHorizontal: spacing.md },
  addEntryLabel: { ...typography.supporting, fontWeight: '600', flexShrink: 1, textAlign: 'center' },
  log: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm },
  logCopy: { flex: 1, minWidth: 0 },
  logLabel: { ...typography.body, fontWeight: '600' },
  skip: { minHeight: touchTargets.minimum, justifyContent: 'center', gap: spacing.xs,
    paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
});
