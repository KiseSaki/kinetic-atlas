import { useRouter } from 'expo-router';
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { StatePanel } from '@/components/StatePanel';
import { MonthCalendar } from '@/components/training/MonthCalendar';
import { daysInMonth, toLocalDateKey } from '@/services/calendar-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import type { LocalDateKey } from '@/types/training';

const MONTH_LABELS = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];

export default function CalendarScreen() {
  const router = useRouter();
  const workoutLogs = useUserStore((state) => state.workoutLogs);
  const workoutSkips = useUserStore((state) => state.workoutSkips);
  const [cursor, setCursor] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
  });
  const todayKey = toLocalDateKey(new Date());
  const [selected, setSelected] = useState<LocalDateKey | null>(todayKey);

  const dayLogs = selected ? workoutLogs.filter((log) => log.localDate === selected) : [];
  const daySkips = selected ? workoutSkips.filter((skip) => skip.localDate === selected) : [];

  const shiftMonth = (delta: number) => {
    setCursor((current) => {
      const next = new Date(current.year, current.month - 1 + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() + 1 };
    });
  };

  return (
    <Screen contentStyle={styles.screen}>
      <View style={styles.nav}>
        <Pressable accessibilityLabel="返回" onPress={() => router.back()} style={styles.navButton}><ArrowLeft color={colors.text} size={21} /></Pressable>
        <Text style={styles.navTitle}>训练日历</Text>
        <View style={styles.navSpace} />
      </View>
      <View style={styles.header}>
        <Text style={styles.eyebrow}>TRAINING CALENDAR</Text>
        <Text style={styles.title}>你的训练记录</Text>
        <Text style={styles.intro}>日历只展示实际完成的打卡，不为未来日期预排计划。</Text>
      </View>

      <View style={styles.calendarWrap}>
        <View style={styles.monthBar}>
          <Pressable accessibilityLabel="上一个月" onPress={() => shiftMonth(-1)} style={styles.monthButton}><ChevronLeft color={colors.text} size={20} /></Pressable>
          <Text style={styles.monthLabel}>{cursor.year} 年 {MONTH_LABELS[cursor.month - 1]}</Text>
          <Pressable accessibilityLabel="下一个月" onPress={() => shiftMonth(1)} style={styles.monthButton}><ChevronRight color={colors.text} size={20} /></Pressable>
        </View>
        <MonthCalendar
          logs={workoutLogs}
          month={cursor.month}
          onSelectDate={setSelected}
          selected={selected}
          today={todayKey}
          year={cursor.year}
        />
      </View>

      <View style={styles.daySection}>
        <Text style={styles.dayTitle}>{selected ?? '选择日期'}</Text>
        {dayLogs.length ? (
          <View style={styles.dayList}>
            {dayLogs.map((log) => (
              <Pressable
                accessibilityRole="button"
                key={log.id}
                onPress={() => router.push(`/workout/log/${log.id}`)}
                style={styles.dayLogRow}
              >
                <View style={styles.dayLogCopy}>
                  <Text style={styles.dayLogName}>{log.sessionNameSnapshot}</Text>
                  <Text style={styles.dayLogMeta}>{log.planNameSnapshot} · 周期 {log.cycleNumber}{log.completedCycle ? ' · 已完成整周期' : ''}</Text>
                </View>
                <ChevronRight color={colors.textDim} size={18} />
              </Pressable>
            ))}
          </View>
        ) : null}
        {daySkips.length ? (
          <View style={[styles.dayList, styles.skipList]}>
            {daySkips.map((skip) => (
              <View key={skip.id} style={styles.dayLogRow}>
                <View style={styles.dayLogCopy}>
                  <Text style={styles.dayLogName}>跳过 · {skip.sessionNameSnapshot}</Text>
                  <Text style={styles.dayLogMeta}>{skip.planNameSnapshot} · 周期 {skip.cycleNumber} · 原因：{skip.reason}</Text>
                </View>
                <Text style={styles.skipTag}>未打卡</Text>
              </View>
            ))}
          </View>
        ) : null}
        {!dayLogs.length && !daySkips.length ? (
          <StatePanel message={selected ? '这一天没有训练记录。' : '点击上方日期查看当天打卡。'} title="暂无记录" />
        ) : null}
      </View>
      <Text style={styles.footnote}>本月最多 {daysInMonth(cursor.year, cursor.month)} 天，训练记录按本地日期聚合。</Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { paddingTop: spacing.sm },
  nav: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg },
  navButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navTitle: { ...typography.label, color: colors.textMuted, fontSize: 13 },
  navSpace: { width: 42 },
  header: { paddingHorizontal: spacing.lg, paddingTop: spacing.lg },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 31, marginTop: 4 },
  intro: { ...typography.body, color: colors.textMuted, fontSize: 12, lineHeight: 18, marginTop: spacing.sm, maxWidth: 520 },
  calendarWrap: { paddingHorizontal: spacing.lg, marginTop: spacing.lg },
  monthBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  monthButton: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  monthLabel: { ...typography.title, color: colors.text, fontSize: 17 },
  daySection: { paddingHorizontal: spacing.lg, marginTop: spacing.xxl },
  dayTitle: { ...typography.title, color: colors.signal, fontSize: 18, marginBottom: spacing.md },
  dayList: { borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, overflow: 'hidden' },
  dayLogRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.lg, borderBottomWidth: 1, borderBottomColor: colors.border },
  dayLogCopy: { flex: 1 },
  dayLogName: { ...typography.label, color: colors.text, fontSize: 14 },
  dayLogMeta: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 3 },
  skipList: { marginTop: spacing.md },
  skipTag: { ...typography.label, color: colors.textDim, fontSize: 10, paddingHorizontal: spacing.sm, paddingVertical: 3, borderRadius: radii.pill, backgroundColor: colors.surfaceMuted },
  footnote: { ...typography.body, color: colors.textDim, fontSize: 10, textAlign: 'center', marginTop: spacing.xl, paddingHorizontal: spacing.lg },
});
