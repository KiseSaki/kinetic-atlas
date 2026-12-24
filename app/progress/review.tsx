import { Stack, useRouter } from 'expo-router';
import { CalendarDays } from 'lucide-react-native';
import { useCallback, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { PageHeader } from '@/components/PageHeader';
import { Screen } from '@/components/Screen';
import { ActionButton } from '@/components/shared/ActionButton';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { TrainingDayChart } from '@/components/shared/VolumeTrendChart';
import { PeriodDisclosure, WorkoutPeriodFactRows, WorkoutPeriodSources } from '@/components/training/WorkoutPeriodEvidence';
import { WorkoutPeriodExplanation } from '@/components/training/WorkoutPeriodExplanation';
import { WorkoutVolumeDetails } from '@/components/training/WorkoutVolumeDetails';
import { formatEffectiveSets, formatWorkoutVolume } from '@/components/training/workout-log-display';
import { useWorkoutReferenceTime } from '@/components/training/use-workout-reference-time';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { toLocalDateKey } from '@/services/calendar-service';
import { exerciseCatalog } from '@/services/custom-exercise-service';
import { formatDuration } from '@/services/training-cycle-service';
import type { WorkoutLogHistory } from '@/services/workout-log-revision-service';
import { buildWorkoutPeriodReport, type WorkoutPeriod, type WorkoutPeriodReport } from '@/services/workout-period-service';
import { selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { LocalDateKey } from '@/types/training';

const { radii, spacing, touchTargets, typography } = appearanceTokens;
const choices = [
  { key: 'this-week', label: '本周' }, { key: 'last-week', label: '上周' },
  { key: 'this-month', label: '本月' }, { key: 'last-month', label: '上月' },
] as const;
const count = new Intl.NumberFormat('zh-CN');
const percent = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
type WindowStats = WorkoutPeriodReport['current'] | WorkoutPeriodReport['previous'];

function rangeText({ startDate, endDate }: { startDate: LocalDateKey; endDate: LocalDateKey }) {
  return startDate === endDate ? startDate : `${startDate} 至 ${endDate}`;
}

function effectiveSets({ logCount, totalSets, groupCountsKnown, hasKnownGroupCount }: WindowStats) {
  return logCount ? formatEffectiveSets(totalSets, groupCountsKnown, hasKnownGroupCount, true) : '无记录';
}

function knownVolume({ logCount, totalVolumeKg, volumeComplete }: WindowStats) {
  return logCount ? formatWorkoutVolume(totalVolumeKg, volumeComplete) : '无记录';
}

function timed({ logCount, timedSeconds }: WindowStats) {
  return logCount ? (timedSeconds > 0 ? formatDuration(timedSeconds) : '无计时记录') : '无记录';
}

export default function WorkoutPeriodReviewScreen() {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const { fontScale } = useWindowDimensions();
  const [period, setPeriod] = useState<WorkoutPeriod>('this-week');
  const periodRef = useRef(period);
  const { now, refresh } = useWorkoutReferenceTime();
  const today = toLocalDateKey(new Date(now));
  const history = useUserStore(selectWorkoutLogHistory);
  const catalog = useExerciseCatalog();
  const report = useMemo(() => buildWorkoutPeriodReport(history, period, today, catalog), [history, period, today, catalog]);
  const rangeKey = `${period}/${report.range.startDate}/${report.range.endDate}`;

  const readCurrentReport = useCallback(() => {
    // 发前及收回包时取实时范围和记录，避免把切换或更正前的报告当成当前报告。
    const state = useUserStore.getState();
    return buildWorkoutPeriodReport(selectWorkoutLogHistory(state), periodRef.current, toLocalDateKey(new Date()), exerciseCatalog(state.customExercises));
  }, []);
  const openCalendar = (date: LocalDateKey) => router.push({ pathname: '/calendar', params: { date } });

  return <Screen scroll layout="standard" contentStyle={styles.content}>
    <Stack.Screen options={{ headerShown: false }} />
    <PageHeader title="周月复盘" onBack={() => router.canGoBack() ? router.back() : router.replace('/progress')} style={styles.header} />
    <View accessibilityRole="tablist" accessibilityLabel="复盘范围" style={[styles.choices, { borderBottomColor: colors.divider }]}>
      {choices.map(({ key, label }) => {
        const selected = period === key;
        return <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected }} aria-selected={selected}
          onPress={() => { periodRef.current = key; setPeriod(key); refresh(); }}
          style={({ pressed }) => [styles.rangeButton, fontScale > 1.3 && styles.wideRangeButton, pressed && styles.pressed]}>
          <Text style={[styles.rangeLabel, { color: selected ? colors.actionPrimary : colors.textSecondary }]}>{label}</Text>
          {selected && <View style={[styles.activeRange, { backgroundColor: colors.actionPrimary }]} />}
        </Pressable>;
      })}
    </View>
    <PeriodOverview report={report} />
    <PeriodDetails key={`details/${rangeKey}`} report={report} byLog={history.byLog} onOpenDate={openCalendar} />
    <WorkoutPeriodExplanation key={`explanation/${rangeKey}`} report={report} readCurrentReport={readCurrentReport}
      renderSources={(sources) => <WorkoutPeriodSources sources={sources} byLog={history.byLog} />} />
  </Screen>;
}

function PeriodOverview({ report }: { report: WorkoutPeriodReport }) {
  const { theme: { colors } } = useAppearance();
  const { range, current, trainingDays, coverage } = report;
  const supporting = [typography.supporting, { color: colors.textSecondary }];
  return <SurfaceGroup style={styles.overview}>
    <Text accessibilityLiveRegion="polite" style={supporting}>{rangeText(range)}{range.isPartial ? ' · 截至今天' : ''}</Text>
    {current.logCount ? <>
      <View style={styles.hero}>
        <Text style={[typography.metric, { color: colors.actionPrimary }]}>{count.format(trainingDays)} 天</Text>
        <Text style={[styles.sessionCount, { color: colors.textPrimary }]}>{count.format(current.logCount)} 场训练</Text>
      </View>
      <View style={styles.totals}>
        <PeriodMetric label="有效组" value={effectiveSets(current)} />
        <PeriodMetric label="训练容量" value={knownVolume(current)} />
        {current.timedSeconds > 0 && <PeriodMetric label="计时组累计" value={timed(current)} />}
      </View>
      {coverage.planSessions > 0 && <Text style={supporting}>
        {count.format(coverage.planSessions)} 场计划训练{coverage.knownSessions === 0 ? ' · 开练目标未记录' :
          ` · ${coverage.knownSessions} 场有目标，完成 ${coverage.completedSets}/${coverage.targetSets} 组${coverage.originalSets !== coverage.targetSets ? `（原定 ${coverage.originalSets} 组）` : ''}`}
      </Text>}
    </> : <Text style={[styles.empty, { color: colors.textPrimary }]}>本期暂无训练记录</Text>}
  </SurfaceGroup>;
}

function PeriodMetric({ label, value }: { label: string; value: string }) {
  const { theme: { colors } } = useAppearance();
  return <View style={styles.metric}>
    <Text style={[typography.supporting, { color: colors.textSecondary }]}>{label}</Text>
    <Text style={[styles.metricValue, { color: colors.textPrimary }]}>{value}</Text>
  </View>;
}

function PeriodDetails({ report, byLog, onOpenDate }: {
  report: WorkoutPeriodReport;
  byLog: WorkoutLogHistory['byLog'];
  onOpenDate: (date: LocalDateKey) => void;
}) {
  const { theme: { colors } } = useAppearance();
  const { current, previous, facts, nextSteps, conflictedSessions, range } = report;
  const supporting = [typography.supporting, { color: colors.textSecondary }];
  const overviewFacts = facts.filter(({ kind }) => kind === 'training' || kind === 'coverage' || kind === 'effort' || kind === 'timed');
  const findingKinds = ['repeat-high', 'performance-gap', 'distribution'] as const;
  const findings = findingKinds.flatMap((kind) => facts.filter((fact) => fact.kind === kind));
  const comparison = facts.filter(({ kind }) => kind === 'comparison');
  const issues = facts.filter(({ kind }) => kind === 'missing' || kind === 'conflict');
  const previousDays = previous.days.filter(({ logCount }) => logCount > 0).length;
  const hasGaps = current.volumeGaps.items.length > 0 || previous.volumeGaps.items.length > 0;
  const historyStep = nextSteps.find(({ kind }) => kind === 'view-source');
  return <>
    {current.logCount === 0 && <ActionButton icon={CalendarDays} onPress={() => onOpenDate(range.endDate)}>前往日历补录</ActionButton>}

    {(hasGaps || issues.length > 0 || conflictedSessions > 0) && <PeriodSection title="待核对记录">
      {!!conflictedSessions && <Text accessibilityRole="alert" style={supporting}>本期与上期有 {conflictedSessions} 场记录存在重复标识或更正问题。</Text>}
      {hasGaps && <WorkoutVolumeDetails title="本期" gaps={current.volumeGaps} previous={{ title: '上期', gaps: previous.volumeGaps }}
        anchorLabel="训练容量缺项"><Text style={supporting}>可补记缺少的重量和次数。</Text></WorkoutVolumeDetails>}
      {issues.length > 0 && <PeriodDisclosure label="查看缺项或来源问题"><WorkoutPeriodFactRows facts={issues} byLog={byLog} /></PeriodDisclosure>}
    </PeriodSection>}

    <PeriodSection title="与上期对照">
      <Text style={supporting}>{rangeText(previous)} · 前一等长窗口</Text>
      <Text style={[typography.body, { color: colors.textPrimary }]}>
        {previous.logCount ? `${count.format(previousDays)} 天 · ${count.format(previous.logCount)} 场训练` : '上期暂无训练记录'}
      </Text>
      {(current.logCount > 0 || previous.logCount > 0) && <PeriodDisclosure label="查看组数、容量与计时对照">
        <PeriodComparison report={report} />
        <WorkoutPeriodFactRows facts={comparison} byLog={byLog} />
        {previous.logCount > 0 && !comparison.length && <PeriodDisclosure label="查看上期训练日">
          <TrainingDayChart days={previous.days} onOpenDate={onOpenDate} />
        </PeriodDisclosure>}
      </PeriodDisclosure>}
    </PeriodSection>

    {current.logCount > 0 && <PeriodSection title="训练明细">
      <PeriodDisclosure label="查看每日分布"><TrainingDayChart days={current.days} onOpenDate={onOpenDate} /></PeriodDisclosure>
      {overviewFacts.length > 0 && <PeriodDisclosure label="查看本期统计依据"><WorkoutPeriodFactRows facts={overviewFacts} byLog={byLog} /></PeriodDisclosure>}
      {findings.length > 0 && <PeriodDisclosure label="本期发现"><WorkoutPeriodFactRows facts={findings} byLog={byLog} /></PeriodDisclosure>}
    </PeriodSection>}

    {historyStep && <PeriodSection title="下一步">
      <PeriodDisclosure label={historyStep.title}>
        <Text style={supporting}>{historyStep.reason}</Text>
        <WorkoutPeriodSources sources={historyStep.sources} byLog={byLog} />
      </PeriodDisclosure>
    </PeriodSection>}
  </>;
}

function PeriodComparison({ report: { current, previous, changes } }: { report: WorkoutPeriodReport }) {
  const { theme: { colors } } = useAppearance();
  const items = [
    { label: '场次', current: `${count.format(current.logCount)} 场`, previous: `${count.format(previous.logCount)} 场`, change: changes.logCount },
    { label: '有效组', current: effectiveSets(current), previous: effectiveSets(previous), change: changes.totalSets },
    { label: '容量', current: knownVolume(current), previous: knownVolume(previous), change: changes.totalVolumeKg },
    { label: '计时组累计', current: timed(current), previous: timed(previous) },
  ];
  return <View style={{ backgroundColor: colors.surfaceInset, borderRadius: radii.control, padding: spacing.sm }}>
    {items.map((item) => <View key={item.label} style={styles.comparison}>
      <Text style={[styles.metricValue, { color: colors.textPrimary }]}>{item.label}</Text>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>本期 {item.current} · 上期 {item.previous}
        {item.change !== undefined ? ` · ${percent.format(item.change)}%` : ''}</Text>
    </View>)}
  </View>;
}

function PeriodSection({ title, children }: PropsWithChildren<{ title: string }>) {
  const { theme: { colors } } = useAppearance();
  return <View style={[styles.detail, { borderColor: colors.divider }]}>
    <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>{title}</Text>
    {children}
  </View>;
}

const styles = StyleSheet.create({
  header: { marginBottom: 0 },
  content: { gap: spacing.lg },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, borderBottomWidth: StyleSheet.hairlineWidth },
  rangeButton: { flexBasis: 56, flexGrow: 1, minHeight: touchTargets.android, padding: spacing.xs,
    justifyContent: 'center', alignItems: 'center' },
  wideRangeButton: { flexBasis: '42%' },
  rangeLabel: { ...typography.body, fontWeight: '600', textAlign: 'center' },
  activeRange: { position: 'absolute', bottom: 0, width: 24, height: 2 },
  pressed: { opacity: 0.74 },
  overview: { padding: spacing.lg, gap: spacing.sm },
  hero: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: spacing.sm },
  sessionCount: { ...typography.section, flexShrink: 1 },
  empty: { ...typography.section },
  totals: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  metric: { flexBasis: 96, flexGrow: 1, minWidth: 0 },
  metricValue: { ...typography.body, fontWeight: '600', fontVariant: typography.metric.fontVariant },
  detail: { gap: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.sm },
  comparison: { paddingVertical: spacing.xs },
});
