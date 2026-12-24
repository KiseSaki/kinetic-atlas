import { useRouter } from 'expo-router';
import { BarChart3, CalendarDays, ClipboardCheck, History, ListChecks, Trophy } from 'lucide-react-native';
import { useMemo, useState, type PropsWithChildren } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { PageHeader } from '@/components/PageHeader';
import { Screen } from '@/components/Screen';
import { SearchField } from '@/components/SearchField';
import { StatePanel } from '@/components/StatePanel';
import { MenuRow } from '@/components/shared/MenuRow';
import { SimpleMenuRow } from '@/components/shared/SimpleMenuRow';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { TrainingDayChart, VolumeTrendChart } from '@/components/shared/VolumeTrendChart';
import { MuscleVolumeTool } from '@/components/training/MuscleVolumeTool';
import { PersonalRecordEstimateRow, PersonalRecordRow } from '@/components/training/PersonalRecordRow';
import { WorkoutVolumeDetails } from '@/components/training/WorkoutVolumeDetails';
import { PeriodDisclosure } from '@/components/training/WorkoutPeriodEvidence';
import { WorkoutRevisionDiagnostics } from '@/components/training/WorkoutRevisionDiagnostics';
import { goalDescription } from '@/components/training/WorkoutGoalProgress';
import { formatEffectiveSets, formatWorkoutMetrics, formatWorkoutVolume, workoutLogTitle } from '@/components/training/workout-log-display';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { toLocalDateKey } from '@/services/calendar-service';
import { trainingProgressOverview, trainingWindowComparison, type TrainingWindow } from '@/services/statistics-service';
import { workoutOutcomeHighlights, workoutPersonalRecordKey } from '@/services/workout-outcome-service';
import { summarizeWorkoutOutcome } from '@/services/workout-summary-service';
import { selectEffectiveWorkoutLogs, useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { LocalDateKey, WorkoutLog } from '@/types/training';

const { spacing, typography, radii, touchTargets } = appearanceTokens;
const recentCount = 5;
const historyBatchSize = 20;
const frequentCount = 3;
const exerciseBatchSize = 20;
const displayNumber = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
const displayPercent = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
const windows = [{ id: 'week', label: '本周' }, { id: 'month', label: '本月' }, { id: 'quarter', label: '本季' }] as const;

type RecordedProgress = Extract<ReturnType<typeof trainingProgressOverview>, { kind: 'recorded' }>;

export default function ProgressScreen() {
  const router = useRouter();
  const logs = useUserStore(selectEffectiveWorkoutLogs);
  const now = new Date();
  const today = toLocalDateKey(now);
  const overview = trainingProgressOverview(logs, now);
  const openDate = (date: LocalDateKey) => router.push({ pathname: '/calendar', params: { date } });

  function goBack() {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/training');
  }

  return (
    <Screen scroll layout="standard" contentStyle={styles.content}>
      <PageHeader title="训练数据" onBack={goBack} style={styles.header} />
      {overview.kind === 'empty' ? (
        <StatePanel
          title="还没有训练记录"
          actionLabel="返回训练中心"
          onAction={goBack}
        />
      ) : <ProgressSummary overview={overview} logs={logs} today={today} onOpenDate={openDate} />}
      <SurfaceGroup>
        <SimpleMenuRow icon={ListChecks} label="周月复盘" onPress={() => router.push('/progress/review')} />
        <SimpleMenuRow icon={BarChart3} label="训练复盘" onPress={() => router.push('/ai/analysis')} />
        <SimpleMenuRow icon={CalendarDays} label="训练日历" onPress={() => router.push('/calendar')} last />
      </SurfaceGroup>
      {overview.kind === 'recorded' && (
        <>
          <ProgressHistory history={overview.history} />
          {overview.frequentExercises.length > 0 && <ProgressExerciseHistory exercises={overview.frequentExercises} />}
        </>
      )}
      {overview.kind === 'recorded' && <ProgressSection title="趋势与纪录">
        {overview.trend.length > 0 && <PeriodDisclosure label="近 8 周训练趋势">
          <VolumeTrendChart points={overview.trend} onOpenDate={openDate} />
        </PeriodDisclosure>}
        <ProgressPersonalRecords logs={logs} />
      </ProgressSection>}
      <SurfaceGroup>
        <MuscleVolumeTool logs={logs} today={today} />
        <SimpleMenuRow icon={Trophy} label="训练成就" onPress={() => router.push('/settings/achievements')} last />
      </SurfaceGroup>
      <WorkoutRevisionDiagnostics />
    </Screen>
  );
}

function ProgressPersonalRecords({ logs }: { logs: WorkoutLog[] }) {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const catalog = useExerciseCatalog();
  const { highlights, estimate } = workoutOutcomeHighlights(logs, catalog);
  if (!highlights.length && !estimate) return null;
  return (
    <PeriodDisclosure label="个人纪录">
      {highlights.map(({ session, record }) => {
        const anchor = workoutPersonalRecordKey(session.logId, record);
        return (
          <PersonalRecordRow
            key={anchor}
            record={record}
            localDate={session.localDate}
            showExercise
            {...(record.kind === 'record' ? {
              onOpen: () => router.push({ pathname: '/workout/summary/[id]', params: { id: session.logId, record: anchor } }),
            } : {
              onOpen: () => router.push({ pathname: '/exercise/history/[id]', params: { id: record.group.exerciseId, view: 'records' } }),
            })}
          />
        );
      })}
      {estimate && (
        <View style={styles.recordEstimate}>
          <Text accessibilityRole="header" style={[typography.supporting, { color: colors.textSecondary }]}>最近一次估算 1RM</Text>
          <PersonalRecordEstimateRow
            estimate={estimate.point}
            localDate={estimate.session.localDate}
            showExercise
            onOpen={() => router.push({ pathname: '/exercise/history/[id]', params: { id: estimate.point.group.exerciseId, view: 'estimate' } })}
          />
        </View>
      )}
    </PeriodDisclosure>
  );
}

function ProgressSummary({ overview, logs, today, onOpenDate }: {
  overview: RecordedProgress;
  logs: readonly WorkoutLog[];
  today: LocalDateKey;
  onOpenDate: (date: LocalDateKey) => void;
}) {
  const { theme: { colors } } = useAppearance();
  const { frequency, volume, cycle, streak } = overview;
  const [range, setRange] = useState<TrainingWindow>('week');
  const [showTotals, setShowTotals] = useState(false);
  const { current, previous, changes } = useMemo(() => trainingWindowComparison(logs, range, today), [logs, range, today]);
  const metricValue = (value: number, unit: string) => `${displayNumber.format(value)} ${unit}`;
  const groups = (period: typeof current) => period.logCount
    ? formatEffectiveSets(period.totalSets, period.groupCountsKnown, period.hasKnownGroupCount, true) : '无训练';
  const capacity = (period: typeof current) => period.logCount ? formatWorkoutVolume(period.totalVolumeKg, period.volumeComplete) : '无训练';
  const timed = (period: typeof current) => !period.logCount ? '无训练' : period.timedSeconds ? `${period.timedSeconds} 秒` : '无计时记录';
  const metrics = [
    { label: '打卡次数', current: metricValue(current.logCount, '次'), previous: metricValue(previous.logCount, '次'), change: changes.logCount },
    { label: '有效组数', current: groups(current), previous: groups(previous), change: changes.totalSets },
    ...(current.timedSeconds || previous.timedSeconds ? [{ label: '计时组累计', current: timed(current), previous: timed(previous), change: undefined }] : []),
    { label: '训练容量', current: capacity(current), previous: capacity(previous), change: changes.totalVolumeKg },
    { label: '进入下一轮', current: metricValue(current.completedCycles, '次'), previous: metricValue(previous.completedCycles, '次'), change: changes.completedCycles },
  ];
  return (
    <View style={styles.summary}>
      <View style={styles.windows} accessibilityRole="tablist" accessibilityLabel="统计时间范围">
        {windows.map(({ id, label }) => {
          const selected = id === range;
          return <Pressable key={id} accessibilityRole="tab" accessibilityState={{ selected }} aria-selected={selected}
            onPress={() => setRange(id)} style={[styles.windowButton, { backgroundColor: selected ? colors.actionPrimary : colors.surfaceRaised }]}>
            <Text style={[styles.windowLabel, { color: selected ? colors.onActionPrimary : colors.actionPrimary }]}>{label}</Text>
          </Pressable>;
        })}
      </View>
      <SurfaceGroup style={styles.comparison}>
        <View accessibilityLiveRegion="polite">
          <Text style={[typography.supporting, { color: colors.textPrimary }]}>{current.startDate} 至 {current.endDate}</Text>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>上期 {previous.startDate} 至 {previous.endDate}</Text>
        </View>
        {metrics.map((metric) => {
          const values = (
            <View key={metric.label} style={[styles.comparisonRow, { borderTopColor: colors.divider }]}>
              <View style={styles.measure}>
                <Text style={[typography.body, { color: colors.textPrimary }]}>{metric.label}</Text>
                {metric.change !== undefined && (
                  <Text style={[typography.supporting, { color: colors.textSecondary }]}>{displayPercent.format(metric.change)}%</Text>
                )}
              </View>
              <View style={styles.measure}>
                <Text style={[typography.label, { color: colors.textSecondary }]}>本期</Text>
                <Text style={[styles.measureValue, { color: colors.textPrimary }]}>{metric.current}</Text>
              </View>
              <View style={styles.measure}>
                <Text style={[typography.label, { color: colors.textSecondary }]}>上期</Text>
                <Text style={[styles.measureValue, { color: colors.textPrimary }]}>{metric.previous}</Text>
              </View>
            </View>
          );
          return metric.label === '训练容量' ? (
            <WorkoutVolumeDetails key={range} title="本期" gaps={current.volumeGaps} previous={{ title: '上期', gaps: previous.volumeGaps }}
              anchorLabel={`训练容量，本期 ${metric.current}，上期 ${metric.previous}`}>
              {values}
            </WorkoutVolumeDetails>
          ) : values;
        })}
      </SurfaceGroup>
      {current.logCount > 0 && <PeriodDisclosure key={range} label="本期每日分布">
        <TrainingDayChart days={current.days} onOpenDate={onOpenDate} />
      </PeriodDisclosure>}
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: showTotals }} aria-expanded={showTotals}
        onPress={() => setShowTotals((open) => !open)} style={styles.textButton}>
        <Text style={[typography.supporting, { color: colors.actionPrimary }]}>{showTotals ? '收起累计统计' : '查看累计统计'}</Text>
      </Pressable>
      {showTotals && (
        <View style={styles.summaryDetails}>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>累计打卡 {displayNumber.format(frequency.total)} 次</Text>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>{formatEffectiveSets(volume.totalSets, volume.groupCountsKnown, volume.hasKnownGroupCount)}</Text>
          {volume.timedSeconds > 0 && <Text style={[typography.supporting, { color: colors.textSecondary }]}>计时组累计 {volume.timedSeconds} 秒</Text>}
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>容量 {formatWorkoutVolume(volume.totalVolumeKg, volume.volumeComplete)}</Text>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>进入下一轮 {displayNumber.format(cycle.completedCycles)} 次</Text>
          {cycle.averageDaysPerCycle !== null && <Text style={[typography.supporting, { color: colors.textSecondary }]}>
            平均间隔 {displayNumber.format(cycle.averageDaysPerCycle)} 天
          </Text>}
          {streak > 0 && <Text style={[typography.supporting, { color: colors.textSecondary }]}>连续训练 {displayNumber.format(streak)} 天</Text>}
        </View>
      )}
    </View>
  );
}

function ProgressExerciseHistory({ exercises }: { exercises: RecordedProgress['frequentExercises'] }) {
  const { byId: exerciseById } = useExerciseCatalog();
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(exerciseBatchSize);
  const term = expanded ? query.trim().toLowerCase() : '';
  const matches = term ? exercises.filter(({ exerciseId, name }) => {
    const exercise = exerciseById.get(exerciseId);
    return [name, exerciseId, exercise?.name, exercise?.chineseName].some((value) => value?.toLowerCase().includes(term));
  }) : exercises;
  const visible = matches.slice(0, expanded ? limit : frequentCount);
  const repeatedNames = useMemo(() => {
    const names = new Map<string, number>();
    for (const { name } of exercises) names.set(name, (names.get(name) ?? 0) + 1);
    return names;
  }, [exercises]);

  return (
    <ProgressSection title="动作历史">
      {exercises.length > frequentCount && (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded }} aria-expanded={expanded}
          onPress={() => setExpanded((open) => !open)} style={styles.textButton}>
          <Text style={[typography.body, { color: colors.actionPrimary }]}>
            {expanded ? '收起动作列表' : `查看全部动作（${displayNumber.format(exercises.length)}）`}
          </Text>
        </Pressable>
      )}
      {expanded && <SearchField value={query} placeholder="搜索已训练的动作" onChangeText={(value) => {
        setQuery(value);
        setLimit(exerciseBatchSize);
      }} />}
      <SurfaceGroup>{visible.map(({ exerciseId, name, workouts }, index) => {
        const duplicate = (repeatedNames.get(name) ?? 0) > 1;
        const identity = duplicate ? `动作编号 ${exerciseId} · ` : '';
        return (
          <SimpleMenuRow key={exerciseId} icon={History} label={name} value={`${identity}${displayNumber.format(workouts)} 次训练`} last={index === visible.length - 1}
            onPress={() => router.push({ pathname: '/exercise/history/[id]', params: { id: exerciseId } })} />
        );
      })}</SurfaceGroup>
      {expanded && matches.length === 0 && (
        <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.textSecondary }]}>没有符合搜索条件的训练动作。</Text>
      )}
      {expanded && limit < matches.length && (
        <Pressable accessibilityRole="button" onPress={() => setLimit((count) => count + exerciseBatchSize)} style={styles.textButton}>
          <Text style={[typography.body, { color: colors.actionPrimary }]}>显示更多动作</Text>
        </Pressable>
      )}
    </ProgressSection>
  );
}

function ProgressHistory({ history }: { history: WorkoutLog[] }) {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const [limit, setLimit] = useState(recentCount);
  const expanded = limit > recentCount;
  return (
    <ProgressSection title={expanded ? '全部训练记录' : '最近打卡'}>
      <SurfaceGroup style={styles.historyRows}>{history.slice(0, limit).map((log) => {
        const outcome = summarizeWorkoutOutcome(log);
        const dateAndPlan = log.source === 'plan'
          ? `${log.localDate} · ${log.planNameSnapshot}${log.completedCycle ? ' · 进入下一轮' : ''}`
          : log.localDate;
        return (
          <MenuRow
            key={log.id}
            icon={ClipboardCheck}
            label={workoutLogTitle(log)}
            meta={[dateAndPlan, outcome.goals && goalDescription(outcome.goals), formatWorkoutMetrics(outcome)].filter(Boolean).join(' · ')}
            onPress={() => router.push({ pathname: '/workout/log/[id]', params: { id: log.id } })}
          />
        );
      })}</SurfaceGroup>
      {limit < history.length && (
        <Pressable
          accessibilityRole="button"
          onPress={() => setLimit(expanded ? limit + historyBatchSize : historyBatchSize)}
          style={styles.textButton}
        >
          <Text style={[typography.body, { color: colors.actionPrimary }]}>{expanded ? '显示更早记录' : `查看全部记录（${displayNumber.format(history.length)}）`}</Text>
        </Pressable>
      )}
    </ProgressSection>
  );
}

function ProgressSection({ title, children }: PropsWithChildren<{ title: string }>) {
  const { theme: { colors } } = useAppearance();
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>{title}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { marginBottom: 0 },
  content: { gap: spacing.lg },
  historyRows: { paddingHorizontal: spacing.lg },
  section: { gap: spacing.xs },
  recordEstimate: { gap: spacing.xs, marginTop: spacing.md },
  summary: { gap: spacing.md },
  summaryDetails: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.lg, rowGap: spacing.xs },
  windows: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  windowButton: { minHeight: touchTargets.minimum, flexBasis: 76, flexGrow: 1, borderRadius: radii.control,
    justifyContent: 'center', alignItems: 'center', paddingVertical: spacing.xs, paddingHorizontal: spacing.sm },
  windowLabel: { ...typography.body, fontWeight: '600', textAlign: 'center' },
  comparison: { padding: spacing.md, borderRadius: radii.panel, gap: spacing.sm },
  comparisonRow: { flexDirection: 'row', gap: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.sm },
  measure: { flex: 1, minWidth: 0, gap: spacing.xs },
  measureValue: { ...typography.body, fontWeight: '600', fontVariant: typography.metric.fontVariant },
  textButton: { minHeight: touchTargets.android, maxWidth: '100%', alignSelf: 'flex-start', justifyContent: 'center', paddingVertical: spacing.sm },
});
