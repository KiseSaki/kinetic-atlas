import { useRouter } from 'expo-router';
import { BarChart3, Bell, Bot, ChevronRight, CircleHelp, ClipboardCheck, Cloud, Database, Flame, MapPin, Plus, Scale, Settings2, ShieldCheck, Sparkles, Trophy } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import Svg, { Polyline } from 'react-native-svg';
import { Screen } from '@/components/Screen';
import { MonthCalendar } from '@/components/training/MonthCalendar';
import { toLocalDateKey } from '@/services/calendar-service';
import { calculateBMI, formatBMI, latestWeight, weightChange, weightTrend } from '@/services/body-weight-service';
import { computeCurrentStreak, computeCycleStats, computeExerciseFrequency, computeTrainingVolume, computeVolumeTrend, countWorkoutFrequency, formatWeekLabel } from '@/services/statistics-service';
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
  const bodyWeightRecords = useUserStore((state) => state.bodyWeightRecords);
  const addBodyWeight = useUserStore((state) => state.addBodyWeight);
  const [weightInput, setWeightInput] = useState('');

  const activePlan = plans.find((item) => item.id === activePlanId) ?? plans[0];
  const currentSession = activePlan ? activePlan.sessions[activePlan.currentSessionIndex] : undefined;
  const startWorkout = useUserStore((state) => state.startWorkout);

  const now = new Date();
  const todayKey = toLocalDateKey(now);
  const monthLogs = workoutLogs.filter((log) => log.localDate.startsWith(todayKey.slice(0, 7)));
  const recentLogs = [...workoutLogs].sort((a, b) => b.completedAt.localeCompare(a.completedAt)).slice(0, 5);
  const cycleDone = activePlan ? activePlan.sessions.filter((_, index) => index < activePlan.currentSessionIndex).length : 0;

  // 统计全部由历史日志重算，不持久化派生数据
  const frequency = countWorkoutFrequency(workoutLogs, now);
  const cycleStats = computeCycleStats(workoutLogs);
  const volume = computeTrainingVolume(workoutLogs);
  const streak = computeCurrentStreak(workoutLogs, todayKey);
  const frequentExercises = computeExerciseFrequency(workoutLogs).slice(0, 3);
  const volumeTrend = computeVolumeTrend(workoutLogs, now, 8);
  const maxTrendSets = Math.max(...volumeTrend.map((point) => point.totalSets), 1);

  // 体重趋势由历史记录重算
  const weightLatest = latestWeight(bodyWeightRecords);
  const bmi = calculateBMI(weightLatest?.weightKg ?? 0, profile.heightCm);
  const weightChangeData = weightChange(bodyWeightRecords);
  const weightTrend30 = weightTrend(bodyWeightRecords, 30, now);
  const weightTrend90 = weightTrend(bodyWeightRecords, 90, now);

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
        <View style={styles.profileCopy}><Text style={styles.profileName}>{goalLabels[profile.goal]}</Text><Text style={styles.profileMeta}>每轮 {profile.preferredSplitCount} 练 · {profile.location === 'home' ? '居家' : profile.location === 'gym' ? '健身房' : '户外'}</Text></View>
        <ShieldCheck color={colors.cyan} size={22} />
      </View>

      <WeightTrendCard
        bmi={bmi}
        change={weightChangeData}
        latest={weightLatest}
        trend={weightTrend30}
      />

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
          <Text style={styles.sectionTitle}>训练统计</Text>
          <View style={styles.streakBadge}>
            <Flame color={streak > 0 ? colors.signal : colors.textDim} size={13} />
            <Text style={[styles.streakText, streak > 0 && styles.streakTextOn]}>连续训练 {streak} 天</Text>
          </View>
        </View>
        <View style={styles.summaryRow}>
          <SummaryStat label="本周打卡" value={String(frequency.week)} />
          <SummaryStat label="本月打卡" value={String(frequency.month)} />
          <SummaryStat label="本季打卡" value={String(frequency.quarter)} />
        </View>
        <View style={styles.summaryRow}>
          <SummaryStat label="累计训练" value={String(frequency.total)} />
          <SummaryStat label="完成周期" value={String(cycleStats.completedCycles)} />
          <SummaryStat label="平均周期耗时" value={cycleStats.averageDaysPerCycle != null ? `${cycleStats.averageDaysPerCycle} 天` : '—'} />
        </View>
        <View style={styles.summaryRow}>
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

      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>身体数据</Text>
          <Scale color={colors.textDim} size={16} />
        </View>
        <View style={styles.summaryRow}>
          <SummaryStat label="最新体重" value={weightLatest ? `${weightLatest.weightKg} kg` : '-'} />
          <SummaryStat label="BMI" value={formatBMI(bmi)} />
          <SummaryStat label="体重变化" value={weightChangeData ? `${weightChangeData.change > 0 ? '+' : ''}${weightChangeData.change} kg` : '-'} />
        </View>
        {weightTrend90.some((point) => point.weightKg !== null) ? (
          <WeightLineChart points={weightTrend90} />
        ) : null}
        <Text style={styles.statsHint}>近 90 天体重趋势，BMI 仅作参考，不构成医学诊断。</Text>
        <View style={styles.weightInputRow}>
          <TextInput
            accessibilityLabel="输入体重"
            keyboardType="decimal-pad"
            onChangeText={setWeightInput}
            placeholder="输入体重（kg）"
            placeholderTextColor={colors.textDim}
            style={styles.weightInput}
            value={weightInput}
          />
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              const value = parseFloat(weightInput);
              if (value > 0 && value <= 300) {
                addBodyWeight(value, 'manual');
                setWeightInput('');
              }
            }}
            style={styles.weightAddButton}
          >
            <Plus color={colors.ink} size={16} />
            <Text style={styles.weightAddText}>记录</Text>
          </Pressable>
        </View>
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
          <MenuRow icon={Sparkles} label="计划模板" meta="推拉腿 · 上下肢 · 按偏好推荐" onPress={() => router.push('/templates')} />
          <MenuRow icon={Trophy} label="训练成就" meta="里程碑 · 正向激励" onPress={() => router.push('/settings/achievements')} />
        </View>
        <View style={[styles.links, { marginTop: spacing.md }]}>
          <MenuRow icon={Bot} label="AI 健身问答" meta="对话式训练指导 · 动作纠正" onPress={() => router.push('/ai/chat')} />
          <MenuRow icon={BarChart3} label="AI 训练分析" meta="历史数据分析 · 周期建议" onPress={() => router.push('/ai/analysis')} />
        </View>
      </View>

      <View style={styles.section}>
        <Text style={[styles.sectionTitle, { marginBottom: spacing.md }]}>设置</Text>
        <View style={styles.links}>
          <MenuRow icon={Settings2} label="个性化" meta="目标 · 器械 · 偏好部位" onPress={() => router.push('/personalization')} />
          <MenuRow icon={Bell} label="训练提醒" meta="Android · 每日定时提醒" onPress={() => router.push('/settings/reminders')} />
          <MenuRow icon={MapPin} label="媒体服务" meta="默认 localhost:4173" />
        </View>
        <View style={[styles.links, { marginTop: spacing.md }]}>
          <MenuRow icon={Cloud} label="远程同步" meta="WebDAV · 手动上传/下载" onPress={() => router.push('/settings/sync')} />
          <MenuRow icon={ShieldCheck} label="数据备份" meta="导入导出 · 本地 JSON" onPress={() => router.push('/settings/backup')} />
        </View>
        <View style={[styles.links, { marginTop: spacing.md }]}>
          <MenuRow icon={Bot} label="AI 设置" meta="DeepSeek · API Key · 隐私同意" onPress={() => router.push('/settings/ai')} />
          <MenuRow icon={Database} label="数据来源与版权" meta="MIT 数据 · 媒体单独授权" onPress={() => router.push('/settings/license')} />
          <MenuRow icon={CircleHelp} label="健康与安全说明" meta="不替代医疗诊断" />
        </View>
      </View>
    </Screen>
  );
}

function SummaryStat({ label, value }: { label: string; value: string }) {
  return <View style={styles.summaryStat}><Text style={styles.summaryValue}>{value}</Text><Text style={styles.summaryLabel}>{label}</Text></View>;
}

function formatVolume(kg: number): string {
  if (kg >= 1000) return `${Math.round(kg / 100) / 10}k`;
  return String(kg);
}

/** 近 8 周容量柱状图：柱高按组数归一化，形状为主、颜色为辅。 */
function VolumeTrendChart({ points, max }: { points: { weekKey: string; totalSets: number }[]; max: number }) {
  return (
    <View style={styles.chart}>
      {points.map((point) => {
        const height = point.totalSets ? Math.max(10, Math.round((point.totalSets / max) * 100)) : 4;
        const hasValue = point.totalSets > 0;
        return (
          <View key={point.weekKey} style={styles.chartCol}>
            <View style={styles.chartBarArea}>
              <View style={[styles.chartBar, { height: `${height}%` }, hasValue && styles.chartBarOn]} />
            </View>
            <Text style={styles.chartLabel}>{formatWeekLabel(point.weekKey)}</Text>
            <Text style={[styles.chartValue, hasValue && styles.chartValueOn]}>{point.totalSets}</Text>
          </View>
        );
      })}
    </View>
  );
}

function MenuRow({ icon: Icon, label, meta, onPress }: { icon: typeof Scale; label: string; meta: string; onPress?: () => void }) {
  return <Pressable disabled={!onPress} onPress={onPress} style={styles.menuRow}><View style={styles.menuIcon}><Icon color={colors.signal} size={18} /></View><View style={styles.menuCopy}><Text style={styles.menuLabel}>{label}</Text><Text style={styles.menuMeta}>{meta}</Text></View>{onPress ? <ChevronRight color={colors.textDim} size={18} /> : null}</Pressable>;
}

/** 体重趋势卡片：最新体重、BMI、近期变化和迷你折线图。 */
function WeightTrendCard({ latest, bmi, change, trend }: { latest: { weightKg: number } | null; bmi: number | null; change: { change: number; percent: number } | null; trend: { localDate: string; weightKg: number | null }[] }) {
  const points = trend.filter((point) => point.weightKg !== null) as { localDate: string; weightKg: number }[];
  return (
    <View style={styles.weightCard}>
      <View style={styles.weightCardTop}>
        <View>
          <Text style={styles.weightCardEyebrow}>WEIGHT TREND</Text>
          <Text style={styles.weightCardValue}>{latest ? `${latest.weightKg} kg` : '未记录'}</Text>
        </View>
        <View style={styles.weightCardRight}>
          <View style={styles.weightCardStat}><Text style={[styles.weightCardStatValue, { color: colors.cyan }]}>{formatBMI(bmi)}</Text><Text style={styles.weightCardStatLabel}>BMI</Text></View>
          <View style={styles.weightCardStat}><Text style={[styles.weightCardStatValue, { color: change ? (change.change > 0 ? colors.signal : change.change < 0 ? colors.cyan : colors.textMuted) : colors.textDim }]}>{change ? `${change.change > 0 ? '+' : ''}${change.change}` : '--'}</Text><Text style={styles.weightCardStatLabel}>变化 kg</Text></View>
        </View>
      </View>
      {points.length >= 2 ? <WeightSparkline points={points} /> : null}
    </View>
  );
}

/** 迷你折线图：用 SVG 绘制体重趋势。 */
function WeightSparkline({ points }: { points: { weightKg: number }[] }) {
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
function WeightLineChart({ points }: { points: { localDate: string; weightKg: number | null }[] }) {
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
  statsHint: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: spacing.md, lineHeight: 15 },
  streakBadge: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  streakText: { ...typography.label, color: colors.textDim, fontSize: 11 },
  streakTextOn: { color: colors.signal },
  chart: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-end', padding: spacing.md, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  chartCol: { flex: 1, alignItems: 'center', minWidth: 0 },
  chartBarArea: { height: 84, width: '100%', justifyContent: 'flex-end', alignItems: 'center' },
  chartBar: { width: '62%', minWidth: 6, borderRadius: radii.sm, backgroundColor: colors.surfaceMuted },
  chartBarOn: { backgroundColor: colors.cyan },
  chartLabel: { ...typography.body, color: colors.textDim, fontSize: 9, marginTop: spacing.xs },
  chartValue: { ...typography.data, color: colors.textDim, fontSize: 9, marginTop: 2 },
  chartValueOn: { color: colors.signal },
  links: { borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, paddingHorizontal: spacing.md, overflow: 'hidden' },
  menuRow: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  menuIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: colors.signalSoft, alignItems: 'center', justifyContent: 'center' },
  menuCopy: { flex: 1 },
  menuLabel: { ...typography.label, color: colors.text, fontSize: 14 },
  menuMeta: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 3 },
  weightCard: { marginTop: spacing.lg, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, padding: spacing.lg },
  weightCardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  weightCardEyebrow: { ...typography.data, color: colors.textDim, fontSize: 9 },
  weightCardValue: { ...typography.title, color: colors.text, fontSize: 22, marginTop: 4 },
  weightCardRight: { flexDirection: 'row', gap: spacing.lg },
  weightCardStat: { alignItems: 'center' },
  weightCardStatValue: { ...typography.data, fontSize: 16 },
  weightCardStatLabel: { ...typography.body, color: colors.textDim, fontSize: 9, marginTop: 2 },
  sparklineWrap: { marginTop: spacing.md, alignItems: 'center' },
  lineChartWrap: { marginTop: spacing.md, alignItems: 'center', borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, padding: spacing.md },
  lineChartLabels: { flexDirection: 'row', justifyContent: 'space-between', width: '100%', marginTop: spacing.xs },
  lineChartLabel: { ...typography.body, color: colors.textDim, fontSize: 9 },
  weightInputRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  weightInput: { flex: 1, height: 40, borderRadius: radii.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.ink, color: colors.text, paddingHorizontal: spacing.md, fontSize: 13 },
  weightAddButton: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, height: 40, paddingHorizontal: spacing.lg, borderRadius: radii.sm, backgroundColor: colors.signal },
  weightAddText: { ...typography.label, color: colors.ink, fontSize: 12 },
});
