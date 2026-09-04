import { Screen } from '@/components/Screen';
import { MenuRow } from '@/components/shared/MenuRow';
import { SummaryStat } from '@/components/shared/SummaryStat';
import { VolumeTrendChart, formatVolume } from '@/components/shared/VolumeTrendChart';
import { MonthCalendar } from '@/components/training/MonthCalendar';
import { toLocalDateKey } from '@/services/calendar-service';
import { computeCurrentStreak, computeCycleStats, computeExerciseFrequency, computeTrainingVolume, computeVolumeTrend, countWorkoutFrequency } from '@/services/statistics-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import { useRouter } from 'expo-router';
import { BarChart3, Bot, ClipboardCheck, Flame, ListChecks, Sparkles } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';

export default function TrainingScreen() {
  const router = useRouter();
  const plans = useUserStore((state) => state.plans);
  const activePlanId = useUserStore((state) => state.activePlanId);
  const activeWorkout = useUserStore((state) => state.activeWorkout);
  const workoutLogs = useUserStore((state) => state.workoutLogs);
  const startWorkout = useUserStore((state) => state.startWorkout);

  const activePlan = plans.find((item) => item.id === activePlanId) ?? plans[0];
  const currentSession = activePlan ? activePlan.sessions[activePlan.currentSessionIndex] : undefined;
  const cycleDone = activePlan ? activePlan.sessions.filter((_, index) => index < activePlan.currentSessionIndex).length : 0;

  const now = new Date();
  const todayKey = toLocalDateKey(now);
  const monthLogs = workoutLogs.filter((log) => log.localDate.startsWith(todayKey.slice(0, 7)));
  const recentLogs = [...workoutLogs].sort((a, b) => b.completedAt.localeCompare(a.completedAt)).slice(0, 5);

  // 统计全部由历史日志重算，不持久化派生数据
  const frequency = countWorkoutFrequency(workoutLogs, now);
  const cycleStats = computeCycleStats(workoutLogs);
  const volume = computeTrainingVolume(workoutLogs);
  const streak = computeCurrentStreak(workoutLogs, todayKey);
  const frequentExercises = computeExerciseFrequency(workoutLogs).slice(0, 3);
  const volumeTrend = computeVolumeTrend(workoutLogs, now, 8);
  const maxTrendSets = Math.max(...volumeTrend.map((point) => point.totalSets), 1);

  const beginWorkout = () => {
    if (!activeWorkout) {
      if (!activePlan) return;
      startWorkout(activePlan.id);
    }
    router.push('/workout/active');
  };

  return (
    <Screen scroll contentStyle={styles.content}>
      <Text style={styles.eyebrow}>TRAINING</Text>
      <Text style={styles.title}>训练</Text>

      {!activePlan ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>还没有循环训练计划</Text>
          <Text style={styles.emptyBody}>创建一份三至七分化的计划后，按周期依次完成打卡，在日历中留下训练记录。</Text>
          <Pressable accessibilityRole="button" onPress={() => router.push('/plans')} style={styles.primaryButton}><Text style={styles.primaryButtonText}>去创建计划</Text></Pressable>
        </View>
      ) : (
        <Pressable accessibilityRole="button" onPress={beginWorkout} style={styles.planCard}>
          <View style={styles.planCardTop}>
            <View>
              <Text style={styles.planEyebrow}>当前计划 · 周期 {activePlan.cycleNumber}</Text>
              <Text style={styles.planName}>{activePlan.name}</Text>
            </View>
            <View style={styles.startButton}><ClipboardCheck color={colors.ink} size={16} /><Text style={styles.startButtonText}>{activeWorkout ? '继续训练' : '开始训练'}</Text></View>
          </View>
          <Text style={styles.planNext}>下一练：{currentSession?.name ?? '-'}</Text>
          <View style={styles.cycleTrack}>
            {activePlan.sessions.map((session, index) => (
              <View key={session.id} style={[styles.cycleNode, index < activePlan.currentSessionIndex && styles.cycleNodeDone, index === activePlan.currentSessionIndex && styles.cycleNodeCurrent]}>
                <Text style={[styles.cycleNodeText, (index < activePlan.currentSessionIndex || index === activePlan.currentSessionIndex) && styles.cycleNodeTextOn]}>{index + 1}</Text>
              </View>
            ))}
          </View>
          <Text style={styles.cycleMeta}>第 {activePlan.currentSessionIndex + 1} / {activePlan.splitCount} 练 · 已完成 {cycleDone} 练</Text>
        </Pressable>
      )}

      <View style={styles.quickRow}>
        <Pressable accessibilityRole="button" onPress={() => router.push('/plans')} style={styles.quickCard}>
          <ListChecks color={colors.signal} size={20} />
          <Text style={styles.quickLabel}>我的计划</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => router.push('/templates')} style={styles.quickCard}>
          <Sparkles color={colors.signal} size={20} />
          <Text style={styles.quickLabel}>计划模板</Text>
        </Pressable>
      </View>

      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>训练统计</Text>
          <View style={styles.streakBadge}>
            <Flame color={streak > 0 ? colors.signal : colors.textDim} size={13} />
            <Text style={[styles.streakText, streak > 0 && styles.streakTextOn]}>连续训练 {streak} 天</Text>
          </View>
        </View>
        <View style={styles.summaryRow}>
          <SummaryStat label="本周打卡" value={String(frequency.week)} />
          <SummaryStat label="本月打卡" value={String(frequency.month)} />
          <SummaryStat label="完成周期" value={String(cycleStats.completedCycles)} />
        </View>
        <View style={styles.summaryRow}>
          <SummaryStat label="累计训练" value={String(frequency.total)} />
          <SummaryStat label="总组数" value={String(volume.totalSets)} />
          <SummaryStat label="训练容量" value={formatVolume(volume.totalVolumeKg)} />
        </View>
        <Text style={styles.statsHint}>统计由训练历史实时重算，仅供参考；连续天数只作轻量反馈，不构成任何打卡要求。</Text>
      </View>

      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>训练容量趋势</Text>
          <BarChart3 color={colors.textDim} size={16} />
        </View>
        <VolumeTrendChart max={maxTrendSets} points={volumeTrend} />
        <Text style={styles.statsHint}>近 8 周每周总组数，组数统计正式组与递减组。</Text>
      </View>

      {frequentExercises.length ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>常练动作</Text>
          <View style={styles.links}>
            {frequentExercises.map((item) => (
              <View key={item.exerciseId} style={styles.menuRow}>
                <View style={styles.menuIcon}><Flame color={colors.signal} size={16} /></View>
                <View style={styles.menuCopy}><Text style={styles.menuLabel}>{item.name}</Text><Text style={styles.menuMeta}>共完成 {item.workouts} 次训练</Text></View>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>本月训练</Text>
          <Pressable accessibilityRole="button" onPress={() => router.push('/calendar')}><Text style={styles.sectionLink}>完整日历</Text></Pressable>
        </View>
        <View style={styles.summaryRow}>
          <SummaryStat label="本月打卡" value={String(monthLogs.length)} />
          <SummaryStat label="训练记录" value={String(workoutLogs.length)} />
        </View>
        <MonthCalendar
          logs={workoutLogs}
          month={now.getMonth() + 1}
          onSelectDate={(key) => router.push({ pathname: '/calendar', params: { date: key } })}
          selected={null}
          today={todayKey}
          year={now.getFullYear()}
        />
      </View>

      {recentLogs.length ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>最近打卡</Text>
          <View style={styles.links}>
            {recentLogs.map((log) => (
              <MenuRow
                key={log.id}
                icon={ClipboardCheck}
                label={log.sessionNameSnapshot}
                meta={`${log.localDate} · ${log.planNameSnapshot}${log.completedCycle ? ' · 完成整周期' : ''}`}
                onPress={() => router.push(`/workout/log/${log.id}`)}
              />
            ))}
          </View>
        </View>
      ) : null}

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>AI 训练工具</Text>
        <View style={styles.links}>
          <MenuRow icon={Bot} label="AI 健身问答" meta="对话式训练指导 · 动作纠正" onPress={() => router.push('/ai/chat')} />
          <MenuRow icon={BarChart3} label="AI 训练分析" meta="历史数据分析 · 周期建议" onPress={() => router.push('/ai/analysis')} />
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 31, marginTop: 4 },
  emptyCard: { marginTop: spacing.lg, padding: spacing.xl, borderRadius: radii.lg, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.border, backgroundColor: colors.surface, alignItems: 'center' },
  emptyTitle: { ...typography.title, color: colors.text, fontSize: 18, textAlign: 'center' },
  emptyBody: { ...typography.body, color: colors.textMuted, fontSize: 13, lineHeight: 20, textAlign: 'center', marginTop: spacing.sm, maxWidth: 360 },
  primaryButton: { marginTop: spacing.lg, height: 42, paddingHorizontal: spacing.xl, borderRadius: radii.pill, backgroundColor: colors.signal, alignItems: 'center', justifyContent: 'center' },
  primaryButtonText: { ...typography.label, color: colors.ink, fontSize: 13 },
  planCard: { marginTop: spacing.lg, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.signal, backgroundColor: colors.surface, padding: spacing.lg },
  planCardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  planEyebrow: { ...typography.data, color: colors.signal, fontSize: 9 },
  planName: { ...typography.title, color: colors.text, fontSize: 20, marginTop: 4 },
  startButton: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, height: 40, paddingHorizontal: spacing.lg, borderRadius: radii.pill, backgroundColor: colors.signal },
  startButtonText: { ...typography.label, color: colors.ink, fontSize: 12 },
  planNext: { ...typography.body, color: colors.textMuted, fontSize: 12, marginTop: spacing.md },
  cycleTrack: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.lg },
  cycleNode: { flex: 1, height: 40, borderRadius: radii.md, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  cycleNodeDone: { backgroundColor: colors.signalSoft },
  cycleNodeCurrent: { borderWidth: 2, borderColor: colors.signal, backgroundColor: colors.signal },
  cycleNodeText: { ...typography.data, color: colors.textDim, fontSize: 13 },
  cycleNodeTextOn: { color: colors.ink },
  cycleMeta: { ...typography.body, color: colors.textDim, fontSize: 11, marginTop: spacing.sm },
  quickRow: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.lg },
  quickCard: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md, height: 56, paddingHorizontal: spacing.lg, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  quickLabel: { ...typography.label, color: colors.text, fontSize: 14 },
  section: { marginTop: spacing.xxl },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  sectionTitle: { ...typography.title, color: colors.text, fontSize: 18 },
  sectionLink: { ...typography.label, color: colors.signal, fontSize: 12 },
  summaryRow: { flexDirection: 'row', gap: spacing.md, marginBottom: spacing.md },
  statsHint: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: spacing.md, lineHeight: 15 },
  streakBadge: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  streakText: { ...typography.label, color: colors.textDim, fontSize: 11 },
  streakTextOn: { color: colors.signal },
  links: { borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, paddingHorizontal: spacing.md, overflow: 'hidden' },
  menuRow: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  menuIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: colors.signalSoft, alignItems: 'center', justifyContent: 'center' },
  menuCopy: { flex: 1 },
  menuLabel: { ...typography.label, color: colors.text, fontSize: 14 },
  menuMeta: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 3 },
});
