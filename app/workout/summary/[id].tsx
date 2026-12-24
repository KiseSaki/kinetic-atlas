import { useLocalSearchParams, useRouter } from 'expo-router';
import { BarChart3, ChevronDown, ChevronRight, ChevronUp, ClipboardCheck, House } from 'lucide-react-native';
import { useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { PageHeader } from '@/components/PageHeader';
import { StatePanel } from '@/components/StatePanel';
import { ActionButton } from '@/components/shared/ActionButton';
import { SimpleMenuRow } from '@/components/shared/SimpleMenuRow';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { PersonalRecordRow } from '@/components/training/PersonalRecordRow';
import { RepeatWorkoutAction } from '@/components/training/RepeatWorkoutAction';
import { SaveWorkoutCombination } from '@/components/training/SaveWorkoutCombination';
import { WorkoutVolumeDetails } from '@/components/training/WorkoutVolumeDetails';
import { WorkoutTrialPanel } from '@/components/training/WorkoutTrialPanel';
import { WorkoutTrialEditor } from '@/components/training/WorkoutTrialEditor';
import { WorkoutRecordLink } from '@/components/training/WorkoutReferenceLink';
import { RecordedWorkoutGoals } from '@/components/training/WorkoutGoalProgress';
import { formatEffectiveSets, formatWorkoutMetrics, formatWorkoutTimestamp, formatWorkoutVolume, workoutLogTitle, workoutTimeMetrics } from '@/components/training/workout-log-display';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { workoutPersonalRecordKey } from '@/services/workout-outcome-service';
import { workoutSummary, type WorkoutSummaryExercise } from '@/services/workout-summary-service';
import { selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutLog } from '@/types/training';

const { layout, radii, spacing, touchTargets, typography } = appearanceTokens;
const { contentWidth } = layout;
const numberLabel = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
const percentLabel = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
const rowStatus: Record<WorkoutSummaryExercise['status'], string> = {
  completed: '已记录',
  partial: '部分完成',
  skipped: '已跳过',
  unrecorded: '未记录',
};

type Summary = NonNullable<ReturnType<typeof workoutSummary>>;

function formatGroups(item: Pick<Summary, 'effectiveSets' | 'groupCountsKnown' | 'hasKnownGroupCount'>) {
  return formatEffectiveSets(item.effectiveSets, item.groupCountsKnown, item.hasKnownGroupCount, true);
}

export default function WorkoutSummaryScreen() {
  const { id, from, record: recordKey } = useLocalSearchParams<{ id?: string; from?: string; record?: string }>();
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const { width } = useWindowDimensions();
  const scroll = useRef<ScrollView>(null);
  const revealedKey = useRef('');
  const { logs, byLog } = useUserStore(selectWorkoutLogHistory);
  const catalog = useExerciseCatalog();
  const originalLog = id ? byLog.get(id)?.original : undefined;
  const receipt = useUserStore((state) => from === 'completed' ? state.workoutSummaryReceipt : undefined);
  const summary = useMemo(() => id ? workoutSummary(logs, id, {
    catalog, byLog,
    ...(receipt ? { receipt } : {}),
    ...(originalLog ? { originalLog } : {}),
  }) : null, [catalog, id, logs, originalLog, receipt, byLog]);
  const gutter = width <= layout.compactWidth ? spacing.lg : spacing.page;
  const fromHome = from === 'home';
  const goToProgress = () => router.dismissTo('/progress');
  const goToHome = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };
  const goBack = () => {
    if (router.canGoBack()) router.back();
    else goToProgress();
  };
  const openLog = (logId: string) => router.push({ pathname: '/workout/log/[id]', params: { id: logId } });

  if (!summary) return <MissingWorkoutSummary />;

  const { log, nextSession } = summary;
  const planned = log.source === 'plan';
  const title = workoutLogTitle(log);
  const plannedActions = summary.goals?.rows.length ?? summary.plannedActions;
  const [trainingTime, ...timeBreakdown] = workoutTimeMetrics(log, summary);
  const timeNote = summary.durationSeconds === null ? undefined
    : log.pausedMs ? '训练用时已扣除暂停，包含组间休息。' : '训练用时包含组间休息。';
  const volume = formatWorkoutVolume(summary.volumeKg, summary.volumeComplete);
  const nextOrder = nextSession ? `第 ${nextSession.order + 1} 练` : undefined;
  const nextTitle = nextSession?.name.trim() || nextOrder;
  const freshRecords = summary.records.filter(({ kind }) => kind === 'record');
  const selectedRecord = recordKey ? freshRecords.find((record) => workoutPersonalRecordKey(log.id, record) === recordKey) : undefined;
  const visibleRecords = selectedRecord ? [selectedRecord, ...freshRecords.filter((record) => record !== selectedRecord)] : freshRecords;
  const revealRecord = (y: number) => {
    if (!recordKey || revealedKey.current === recordKey) return;
    revealedKey.current = recordKey;
    requestAnimationFrame(() => scroll.current?.scrollTo({ y: Math.max(0, y - spacing.xs), animated: false }));
  };
  const openDetails = () => {
    if (from === 'log' && router.canGoBack()) router.back();
    else openLog(log.id);
  };

  return (
    <Screen scroll layout="standard" scrollRef={scroll} contentStyle={styles.content}
      header={(
        <View style={[styles.nav, { paddingHorizontal: gutter }]}>
          <PageHeader title="训练总结" onBack={goBack} style={styles.navHeading} />
        </View>
      )}
      footer={(
        <View style={[styles.footer, { backgroundColor: colors.surfaceRaised, borderTopColor: colors.divider }]}>
          <View style={[styles.footerInner, { paddingHorizontal: gutter }]}>
            <ActionButton tone="primary" icon={fromHome ? House : BarChart3} onPress={fromHome ? goToHome : goToProgress}>
              {fromHome ? '返回首页' : '返回训练数据'}
            </ActionButton>
          </View>
        </View>
      )}>
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>{title}</Text>
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>
          {planned ? `${log.planNameSnapshot} · 第 ${log.cycleNumber} 轮 · ` : ''}{log.localDate}
        </Text>
        {log.source === 'manual' && <Text style={[typography.supporting, { color: colors.textSecondary }]}>
          录入于 {formatWorkoutTimestamp(log.recordedAt)}
        </Text>}
      </View>

      <View style={styles.outcome}>
        <WorkoutVolumeDetails key={log.id} title="本次" gaps={summary.volumeGaps} anchorLabel={`训练容量 ${volume}`}>
          <SurfaceGroup style={styles.result}>
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>
              {`实做 ${numberLabel.format(summary.completedActions)} 个动作`}
              {planned ? ` · 原计划动作${plannedActions === null ? '未记录' : ` ${numberLabel.format(plannedActions)} 个`}` : ''}
            </Text>
            <View style={styles.metrics}>
              <SummaryMetric label="有效组" value={formatGroups(summary)} />
              {trainingTime && <SummaryMetric {...trainingTime} />}
              <SummaryMetric label="训练容量" value={volume} />
              {summary.timedSeconds > 0 && <SummaryMetric label="计时组累计" value={`${summary.timedSeconds} 秒`} />}
            </View>
            {(timeBreakdown.length > 0 || timeNote) && <SummaryTimeDetails key={log.id} metrics={timeBreakdown} note={timeNote} />}
          </SurfaceGroup>
        </WorkoutVolumeDetails>
        {planned && <RecordedWorkoutGoals log={log} goals={summary.goals} />}
      </View>

      <SurfaceGroup>
        {nextSession && <SimpleMenuRow icon={House} label={'下一练 · ' + nextTitle}
          value={['第 ' + nextSession.cycleNumber + ' 轮', nextTitle !== nextOrder && nextOrder].filter(Boolean).join(' · ')}
          onPress={() => router.dismissTo('/')} />}
        <SimpleMenuRow icon={ClipboardCheck} label={from === 'log' ? '返回训练明细' : '查看训练明细'} onPress={openDetails} last={!planned} />
        {planned && <SimpleMenuRow icon={BarChart3} label="复盘此训练单元" last
          onPress={() => router.push({ pathname: '/ai/analysis', params: { planId: log.planId, sessionId: log.planSessionId } })} />}
      </SurfaceGroup>

      {planned && <SummaryComparison summary={summary} onOpenLog={openLog} />}

      {(visibleRecords.length > 0 || recordKey) && (
        <View onLayout={(event) => revealRecord(event.nativeEvent.layout.y)}>
          <SummarySection title="新纪录">
            {recordKey && !selectedRecord && (
              <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.textSecondary }]}>
                这项纪录已不在此场训练的当前纪录中。
              </Text>
            )}
            {visibleRecords.map((record) => {
              const selected = record === selectedRecord;
              return (
                <View key={workoutPersonalRecordKey(log.id, record)}
                  style={selected && [styles.selectedRecord, { backgroundColor: colors.surfaceInset }]}>
                  {selected && <Text style={[styles.selectedLabel, { color: colors.actionPrimary }]}>所选纪录</Text>}
                  <PersonalRecordRow record={record} localDate={log.localDate} showExercise onOpen={() => router.push({
                    pathname: '/exercise/history/[id]', params: { id: record.group.exerciseId, view: 'records' },
                  })} />
                </View>
              );
            })}
          </SummarySection>
        </View>
      )}

      <SummaryExerciseGroups rows={summary.rows} log={log} />
      {planned && <SurfaceGroup style={styles.result}>
        <WorkoutTrialPanel logId={log.id} />
        <WorkoutTrialEditor logId={log.id} />
      </SurfaceGroup>}
      {log.source === 'free' && <SurfaceGroup key={log.id} style={styles.result}>
        <RepeatWorkoutAction logId={log.id} />
        <SaveWorkoutCombination log={log} />
      </SurfaceGroup>}
    </Screen>
  );
}

export function MissingWorkoutSummary() {
  const router = useRouter();
  return (
    <Screen scroll layout="standard">
      <StatePanel title="训练总结不可用" message="可在训练数据中查看已有的训练记录。"
        actionLabel="查看训练记录" onAction={() => router.dismissTo('/progress')} />
    </Screen>
  );
}

function SummarySection({ title, children }: PropsWithChildren<{ title: string }>) {
  const { theme: { colors } } = useAppearance();
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>{title}</Text>
      {children}
    </View>
  );
}

function SummaryMetric({ label, value }: { label: string; value: string }) {
  const { theme: { colors } } = useAppearance();
  return (
    <View style={styles.metric}>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>{label}</Text>
      <Text style={[styles.metricValue, { color: colors.textPrimary }]}>{value}</Text>
    </View>
  );
}

function SummaryTimeDetails({ metrics, note }: { metrics: ReturnType<typeof workoutTimeMetrics>; note: string | undefined }) {
  const { theme: { colors } } = useAppearance();
  const [expanded, setExpanded] = useState(false);
  const Icon = expanded ? ChevronUp : ChevronDown;
  return (
    <View>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} aria-expanded={expanded}
        onPress={() => setExpanded(!expanded)} style={({ pressed }) => [styles.sourceLink, pressed && styles.pressed]}>
        <Text style={[styles.linkLabel, { color: colors.actionPrimary }]}>{expanded ? '收起用时明细' : '查看用时明细'}</Text>
        <Icon size={16} color={colors.actionPrimary} accessible={false} />
      </Pressable>
      {expanded && <View style={styles.timeDetails}>
        {note && <Text style={[typography.supporting, { color: colors.textSecondary }]}>{note}</Text>}
        {metrics.map(({ label, value }) => <View key={label} style={styles.timeRow}>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>{label}</Text>
          <Text style={[styles.timeValue, { color: colors.textPrimary }]}>{value}</Text>
        </View>)}
      </View>}
    </View>
  );
}

function SummaryComparison({ summary, onOpenLog }: { summary: Summary; onOpenLog: (id: string) => void }) {
  const { theme: { colors } } = useAppearance();
  const { previous } = summary;
  const comparisons = previous ? [
    { label: '有效组', before: formatGroups(previous), current: formatGroups(summary),
      change: previous.groupsComparable ? previous.groupsChangePercent : undefined },
    { label: '训练容量', before: formatWorkoutVolume(previous.volumeKg, previous.volumeComplete),
      current: formatWorkoutVolume(summary.volumeKg, summary.volumeComplete),
      change: previous.volumeComparable ? previous.volumeChangePercent : undefined,
      note: !previous.reason && (!previous.volumeComplete || !summary.volumeComplete) ? '重量或逐组记录不全，容量无法比较。' : undefined },
  ] : [];
  return (
    <SummarySection title="同一单元上次对比">
      {previous ? (
        <>
          <Pressable accessibilityRole="button" accessibilityLabel={`查看上次训练，${previous.localDate}`}
            onPress={() => onOpenLog(previous.logId)} style={styles.sourceLink}>
            <Text style={[styles.linkLabel, { color: colors.actionPrimary }]}>上次记录 · {previous.localDate}</Text>
            <ChevronRight size={16} color={colors.actionPrimary} accessible={false} />
          </Pressable>
          {previous.reason && <Text style={[typography.supporting, { color: colors.textSecondary }]}>{previous.reason}</Text>}
          {previous.timedSeconds > 0 || summary.timedSeconds > 0 ? (
            <View style={[styles.comparisonRow, { borderBottomColor: colors.divider }]}>
              <View style={styles.rowCopy}>
                <Text style={[typography.body, { color: colors.textPrimary }]}>计时组累计</Text>
                <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                  {previous.timedComparable ? `${previous.timedSeconds} 秒 → ${summary.timedSeconds} 秒`
                    : `上次 ${previous.timedSeconds ? previous.timedSeconds + ' 秒' : '未记录'} · 本次 ${summary.timedSeconds ? summary.timedSeconds + ' 秒' : '未记录'}`}
                </Text>
              </View>
            </View>
          ) : null}
          {comparisons.map(({ label, before, current, change, note }) => {
            const metric = (
              <View key={label} style={[styles.comparisonRow, { borderBottomColor: colors.divider }]}>
                <View style={styles.rowCopy}>
                  <Text style={[typography.body, { color: colors.textPrimary }]}>{label}</Text>
                  <Text style={[typography.supporting, { color: colors.textSecondary }]}>上次 {before} · 本次 {current}</Text>
                  {note && <Text style={[typography.supporting, { color: colors.textSecondary }]}>{note}</Text>}
                </View>
                {change !== undefined && (
                  <Text style={[styles.change, { color: colors.textPrimary }]}>{percentLabel.format(change)}%</Text>
                )}
              </View>
            );
            return label === '训练容量' ? (
              <WorkoutVolumeDetails key={label} title="上次" gaps={previous.volumeGaps} anchorLabel={`训练容量，上次 ${before}，本次 ${current}`}>
                {metric}
              </WorkoutVolumeDetails>
            ) : metric;
          })}
          {summary.earlierComparable ? (
            <WorkoutRecordLink title={'较早可对照记录 · ' + summary.earlierComparable.localDate} logId={summary.earlierComparable.logId} />
          ) : previous.reason || !previous.volumeComplete ? (
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>暂无同条件记录</Text>
          ) : null}
        </>
      ) : <Text style={[typography.supporting, { color: colors.textSecondary }]}>没有同一训练单元的较早记录。</Text>}
    </SummarySection>
  );
}

function SummaryExerciseGroups({ rows, log }: { rows: readonly WorkoutSummaryExercise[]; log: WorkoutLog }) {
  const { byId: exerciseById } = useExerciseCatalog();
  const { theme: { colors } } = useAppearance();
  const groups = [
    { title: log.source === 'plan' ? '原计划动作' : '本次动作', rows: rows.filter(({ kind, status }) => (kind === 'planned' || kind === 'free' || kind === 'manual') && status !== 'skipped') },
    { title: '临时新增', rows: rows.filter(({ kind, status }) => kind === 'temporary' && status !== 'skipped') },
    { title: '本次替换', rows: rows.filter(({ kind, status }) => kind === 'replacement' && status !== 'skipped') },
    { title: '已跳过', rows: rows.filter(({ status }) => status === 'skipped') },
  ];
  return groups.filter(({ rows: items }) => items.length > 0).map(({ title, rows: items }) => (
    <SummarySection key={title} title={title}>
      {items.map((row) => {
        const original = row.originalExerciseId;
        // 有同场名称快照时沿用原记录，动作移除后仍可辨识。
        const originalName = original === undefined ? undefined
          : log.exercises.find(({ exerciseId }) => exerciseId === original)?.chineseNameSnapshot.trim() || exerciseById.get(original)?.chineseName || original;
        const hasResults = row.status === 'completed' || row.status === 'partial';
        return (
          <View key={row.key} style={[styles.exercise, { borderBottomColor: colors.divider }]}>
            <View style={styles.exerciseHeading}>
              <Text style={[styles.exerciseName, { color: colors.textPrimary }]}>{row.name}</Text>
              {row.status !== 'skipped' && <Text style={[typography.supporting, { color: colors.textSecondary }]}>{rowStatus[row.status]}</Text>}
            </View>
            {originalName && <Text style={[typography.supporting, { color: colors.textSecondary }]}>原计划动作 · {originalName}</Text>}
            {hasResults && (
              <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                {formatWorkoutMetrics(row)}
              </Text>
            )}
            {row.splitSets?.map((description, index) => (
              <Text key={index} style={[typography.supporting, { color: colors.textSecondary }]}>{description}</Text>
            ))}
          </View>
        );
      })}
    </SummarySection>
  ));
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  nav: { width: '100%', maxWidth: contentWidth, alignSelf: 'center' },
  navHeading: { marginBottom: 0 },
  heading: { gap: spacing.xs },
  outcome: { gap: spacing.sm },
  result: { gap: spacing.sm, padding: spacing.lg },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.sm, rowGap: spacing.sm },
  metric: { flexGrow: 1, flexBasis: 100, minWidth: 0, gap: spacing.xs },
  metricValue: { ...typography.section, fontVariant: typography.metric.fontVariant },
  timeDetails: { paddingBottom: spacing.xs, gap: spacing.xs },
  timeRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', columnGap: spacing.sm },
  timeValue: { ...typography.supporting, fontVariant: typography.metric.fontVariant, flexShrink: 1 },
  section: { gap: spacing.xs },
  selectedRecord: { paddingHorizontal: spacing.md, paddingTop: spacing.sm, borderRadius: radii.control },
  selectedLabel: { ...typography.supporting, fontWeight: '600' },
  sourceLink: { flexDirection: 'row', minHeight: touchTargets.minimum, alignSelf: 'flex-start', alignItems: 'center', gap: spacing.xs, maxWidth: '100%' },
  linkLabel: { ...typography.supporting, flexShrink: 1 },
  comparisonRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm,
    paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  rowCopy: { flexGrow: 1, flexBasis: 180, gap: spacing.xs },
  change: { ...typography.body, fontWeight: '600', fontVariant: typography.metric.fontVariant },
  exercise: { gap: spacing.xs, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  exerciseHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.xs },
  exerciseName: { ...typography.body, flexGrow: 1, flexBasis: 165, minWidth: 0 },
  footer: { borderTopWidth: StyleSheet.hairlineWidth },
  footerInner: { width: '100%', maxWidth: contentWidth, alignSelf: 'center', paddingVertical: spacing.sm },
  pressed: { opacity: 0.76 },
});
