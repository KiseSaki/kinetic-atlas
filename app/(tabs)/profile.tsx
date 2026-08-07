import { useRouter } from 'expo-router';
import { ChevronRight, CircleHelp, ClipboardCheck, Database, MapPin, Scale, Settings2, ShieldCheck } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { MonthCalendar } from '@/components/training/MonthCalendar';
import { toLocalDateKey } from '@/services/calendar-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import { goalLabels } from '@/utils/labels';

export default function ProfileScreen() {
  const router = useRouter();
  const profile = useUserStore((state) => state.profile);
  const compareIds = useUserStore((state) => state.compareIds);
  const plans = useUserStore((state) => state.plans);
  const activePlanId = useUserStore((state) => state.activePlanId);
  const activeWorkout = useUserStore((state) => state.activeWorkout);
  const workoutLogs = useUserStore((state) => state.workoutLogs);

  const activePlan = plans.find((item) => item.id === activePlanId) ?? plans[0];
  const currentSession = activePlan ? activePlan.sessions[activePlan.currentSessionIndex] : undefined;
  const startWorkout = useUserStore((state) => state.startWorkout);

  const now = new Date();
  const todayKey = toLocalDateKey(now);
  const monthLogs = workoutLogs.filter((log) => log.localDate.startsWith(todayKey.slice(0, 7)));
  const recentLogs = [...workoutLogs].sort((a, b) => b.completedAt.localeCompare(a.completedAt)).slice(0, 5);
  const cycleDone = activePlan ? activePlan.sessions.filter((_, index) => index < activePlan.currentSessionIndex).length : 0;

  const beginWorkout = () => {
    if (!activePlan) return;
    startWorkout(activePlan.id);
    router.push('/workout/active');
  };

  return (
    <Screen scroll contentStyle={styles.content}>
      <Text style={styles.eyebrow}>TRAINING CENTER</Text>
      <Text style={styles.title}>训练中心</Text>
      <Text style={styles.intro}>查看周期进度、训练日历与最近记录，创建或管理循环计划。</Text>

      <View style={styles.profileCard}>
        <View style={styles.avatar}><Text style={styles.avatarText}>练</Text></View>
        <View style={styles.profileCopy}><Text style={styles.profileName}>{goalLabels[profile.goal]}</Text><Text style={styles.profileMeta}>{profile.weeklyFrequency} 次 / 周 · {profile.location === 'home' ? '居家' : profile.location === 'gym' ? '健身房' : '户外'}</Text></View>
        <ShieldCheck color={colors.cyan} size={22} />
      </View>

      {!activePlan ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>还没有循环训练计划</Text>
          <Text style={styles.emptyBody}>创建一份三至七分化的计划后，首页会引导你按周期依次完成打卡，并在日历中留下训练记录。</Text>
          <Pressable accessibilityRole="button" onPress={() => router.push('/plans')} style={styles.primaryButton}><Text style={styles.primaryButtonText}>去创建计划</Text></Pressable>
        </View>
      ) : (
        <Pressable accessibilityRole="button" onPress={beginWorkout} style={styles.planCard}>
          <View style={styles.planCardTop}>
            <View>
              <Text style={styles.planEyebrow}>当前计划 · 周期 {activePlan.cycleNumber}</Text>
              <Text style={styles.planName}>{activePlan.name}</Text>
            </View>
            <View style={styles.startButton}><ClipboardCheck color={colors.ink} size={16} /><Text style={styles.startButtonText}>{activeWorkout ? '继续训练' : '开始打卡'}</Text></View>
          </View>
          <Text style={styles.planNext}>下一练：{currentSession?.name ?? '—'}</Text>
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
              <Pressable key={log.id} onPress={() => router.push(`/workout/log/${log.id}`)} style={styles.menuRow}>
                <View style={styles.menuIcon}><ClipboardCheck color={colors.signal} size={16} /></View>
                <View style={styles.menuCopy}><Text style={styles.menuLabel}>{log.sessionNameSnapshot}</Text><Text style={styles.menuMeta}>{log.localDate} · {log.planNameSnapshot}{log.completedCycle ? ' · 完成整周期' : ''}</Text></View>
                <ChevronRight color={colors.textDim} size={18} />
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>更多</Text>
        <View style={styles.links}>
          <MenuRow icon={Scale} label="动作比较" meta={compareIds.length ? `${compareIds.length} 个已选择` : '可比较 2–3 个动作'} onPress={() => router.push('/compare')} />
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>设置</Text>
        <View style={styles.links}>
          <MenuRow icon={Settings2} label="个性化" meta="目标 · 器械 · 偏好部位" onPress={() => router.push('/personalization')} />
          <MenuRow icon={Database} label="数据来源与版权" meta="MIT 数据 · 媒体单独授权" onPress={() => router.push('/settings/license')} />
          <MenuRow icon={MapPin} label="媒体服务" meta="默认 localhost:4173" />
          <MenuRow icon={CircleHelp} label="健康与安全说明" meta="不替代医疗诊断" />
        </View>
      </View>
    </Screen>
  );
}

function SummaryStat({ label, value }: { label: string; value: string }) {
  return <View style={styles.summaryStat}><Text style={styles.summaryValue}>{value}</Text><Text style={styles.summaryLabel}>{label}</Text></View>;
}

function MenuRow({ icon: Icon, label, meta, onPress }: { icon: typeof Scale; label: string; meta: string; onPress?: () => void }) {
  return <Pressable disabled={!onPress} onPress={onPress} style={styles.menuRow}><View style={styles.menuIcon}><Icon color={colors.signal} size={18} /></View><View style={styles.menuCopy}><Text style={styles.menuLabel}>{label}</Text><Text style={styles.menuMeta}>{meta}</Text></View>{onPress ? <ChevronRight color={colors.textDim} size={18} /> : null}</Pressable>;
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 31, marginTop: 4 },
  intro: { ...typography.body, color: colors.textMuted, fontSize: 13, lineHeight: 20, marginTop: spacing.sm, maxWidth: 520 },
  profileCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.lg, marginTop: spacing.xl, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  avatar: { width: 52, height: 52, borderRadius: 17, backgroundColor: colors.signal, alignItems: 'center', justifyContent: 'center' },
  avatarText: { ...typography.title, color: colors.ink, fontSize: 19 },
  profileCopy: { flex: 1 },
  profileName: { ...typography.title, color: colors.text, fontSize: 17 },
  profileMeta: { ...typography.body, color: colors.textMuted, fontSize: 11, marginTop: 4 },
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
  section: { marginTop: spacing.xxl },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  sectionTitle: { ...typography.title, color: colors.text, fontSize: 18 },
  sectionLink: { ...typography.label, color: colors.signal, fontSize: 12 },
  summaryRow: { flexDirection: 'row', gap: spacing.md, marginBottom: spacing.md },
  summaryStat: { flex: 1, padding: spacing.lg, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: 'center' },
  summaryValue: { ...typography.data, color: colors.signal, fontSize: 24 },
  summaryLabel: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 3 },
  links: { borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, paddingHorizontal: spacing.md, overflow: 'hidden' },
  menuRow: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  menuIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: colors.signalSoft, alignItems: 'center', justifyContent: 'center' },
  menuCopy: { flex: 1 },
  menuLabel: { ...typography.label, color: colors.text, fontSize: 14 },
  menuMeta: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 3 },
});
