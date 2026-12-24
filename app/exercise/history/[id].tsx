import { useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronDown, ChevronRight } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { PageHeader } from '@/components/PageHeader';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { StatePanel } from '@/components/StatePanel';
import { PersonalRecordRow } from '@/components/training/PersonalRecordRow';
import { RecentWorkoutPerformance } from '@/components/training/RecentWorkoutPerformance';
import { formatEffectiveSets, formatWorkoutVolume } from '@/components/training/workout-log-display';
import { WorkoutEstimateTrend } from '@/components/training/WorkoutEstimateTrend';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { formatWorkoutSetEffort } from '@/services/workout-set-effort';
import { formatWorkoutSetSides } from '@/services/workout-set-sides';
import { workoutPersonalRecords, type PersonalRecordSession } from '@/services/personal-record-service';
import { readWorkoutExerciseSession, workoutExerciseHistoryLogs, workoutHistorySetDuration, type WorkoutExerciseHistorySession } from '@/services/statistics-service';
import { WORKOUT_SET_TYPE_LABELS } from '@/services/training-cycle-service';
import { recentWorkoutPerformance } from '@/services/workout-target-service';
import { selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutSet } from '@/types/training';

const { layout, spacing, touchTargets, typography } = appearanceTokens;
const pageSize = 8;
const numberLabel = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 });
type RecordedRow = WorkoutExerciseHistorySession['rows'][number];
const historyViews = [
  { id: 'history', title: '训练记录' },
  { id: 'records', title: '个人纪录' },
  { id: 'estimate', title: '估算 1RM' },
] as const;
type HistoryView = (typeof historyViews)[number]['id'];

export default function ExerciseHistoryScreen() {
  const { id, workout, view } = useLocalSearchParams<{ id: string; workout?: string; view?: string }>();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const fromWorkout = useUserStore((state) => !!workout && (state.activeWorkout?.id === workout || state.pendingWorkoutSave?.draft.id === workout));
  const gutter = width <= layout.compactWidth ? spacing.lg : spacing.page;
  const initialView = view === 'records' || view === 'estimate' ? view : 'history';

  function goBack() {
    if (router.canGoBack()) router.back();
    else router.replace(fromWorkout ? '/workout/active' : '/progress');
  }

  return (
    <Screen scroll layout="standard" contentStyle={styles.content}>
      <PageHeader title="动作历史" onBack={goBack} style={styles.header} />
      <ExerciseHistory key={id} exerciseId={id} initialView={initialView} innerWidth={Math.min(width, layout.contentWidth) - gutter * 2} />
    </Screen>
  );
}

function ExerciseHistory({ exerciseId, initialView, innerWidth }: { exerciseId: string; initialView: HistoryView; innerWidth: number }) {
  const catalog = useExerciseCatalog();
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const { logs, byLog } = useUserStore(selectWorkoutLogHistory);
  const history = useMemo(() => workoutExerciseHistoryLogs(logs, exerciseId), [logs, exerciseId]);
  const [limit, setLimit] = useState(pageSize);
  const sessions = useMemo(() => history.slice(0, limit).flatMap((log) => {
    const session = readWorkoutExerciseSession(log, exerciseId);
    return session ? [session] : [];
  }), [history, exerciseId, limit]);
  const [compare, setCompare] = useState(false);
  const [view, setView] = useState<HistoryView>(initialView);
  const showHistory = view === 'history';
  const comparison = useMemo(() => recentWorkoutPerformance(history.filter(({ id }) => {
    const view = byLog.get(id);
    return view && !view.duplicateLogId && view.branches.length <= 1;
  }), exerciseId), [byLog, exerciseId, history]);
  const personalSessions = useMemo(() => showHistory ? [] : workoutPersonalRecords(history, { exerciseId, catalog })[0]?.sessions ?? [],
    [catalog, exerciseId, history, showHistory]);
  const catalogExercise = catalog.byId.get(exerciseId);
  const custom = catalogExercise && 'source' in catalogExercise;
  const name = catalogExercise?.chineseName || sessions[0]?.rows[0]?.name;
  const noSessions = sessions.length === 0;
  const openLog = (id: string) => router.push({ pathname: '/workout/log/[id]', params: { id } });
  const openExercise = () => router.push({ pathname: '/exercise/[id]', params: { id: exerciseId } });
  return (
    <>
      {name && (
        <View style={styles.identity}>
          <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>{name}</Text>
          {!noSessions && (
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>
              {numberLabel.format(history.length)} 次训练{catalogExercise ? '' : ' · 名称来自训练记录'}
            </Text>
          )}
        </View>
      )}
      {noSessions ? (
        <StatePanel
          title={catalogExercise ? '还没有这个动作的记录' : '未找到动作记录'}
          {...(catalogExercise ? {
            actionLabel: custom ? '查看动作详情' : '查看动作教学',
            onAction: openExercise,
          } : undefined)}
        />
      ) : (
        <>
          {custom ? (
            <Pressable accessibilityRole="button" onPress={openExercise} style={styles.textButton}>
              <Text style={[typography.supporting, { color: colors.actionPrimary }]}>查看动作详情</Text>
              <ChevronRight color={colors.actionPrimary} size={16} />
            </Pressable>
          ) : null}
          <View accessibilityRole="tablist" accessibilityLabel="动作表现" style={[styles.views, { borderBottomColor: colors.divider }]}>
            {historyViews.map(({ id, title }) => {
              const selected = view === id;
              return (
                <Pressable key={id} accessibilityRole="tab" accessibilityState={{ selected }} aria-selected={selected}
                  onPress={() => setView(id)} style={({ pressed }) => [styles.viewButton, pressed && styles.pressed]}>
                  <Text style={[styles.viewLabel, { color: selected ? colors.actionPrimary : colors.textSecondary }]}>{title}</Text>
                  {selected && <View style={[styles.activeView, { backgroundColor: colors.actionPrimary }]} />}
                </Pressable>
              );
            })}
          </View>
          <View style={[styles.history, !showHistory && styles.hidden]} accessibilityElementsHidden={!showHistory}
            importantForAccessibility={showHistory ? 'auto' : 'no-hide-descendants'}>
            <RecentWorkoutPerformance comparison={comparison} onOpenLog={openLog} />
            {sessions.length > 1 && (
              <View style={styles.compareSection}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: compare }}
                  aria-expanded={compare}
                  onPress={() => setCompare((open) => !open)}
                  style={styles.compareButton}
                >
                  <Text style={[styles.compareButtonText, { color: colors.actionPrimary }]}>
                    {compare ? '收起逐组对照' : `对照最近 ${Math.min(sessions.length, 3)} 次`}
                  </Text>
                  {compare ? <ChevronDown color={colors.actionPrimary} size={18} /> : <ChevronRight color={colors.actionPrimary} size={18} />}
                </Pressable>
                {compare && <RecentComparison sessions={sessions.slice(0, 3)} innerWidth={innerWidth} />}
              </View>
            )}
            <SurfaceGroup>
              {sessions.map((session, index) => <HistorySession key={session.id} session={session} initiallyOpen={index === 0}
                showSnapshotName={Boolean(custom)} last={index === sessions.length - 1} />)}
            </SurfaceGroup>
            {limit < history.length && (
              <Pressable accessibilityRole="button" onPress={() => setLimit((current) => current + pageSize)} style={styles.textButton}>
                <Text style={[typography.body, { color: colors.actionPrimary }]}>显示更早记录</Text>
              </Pressable>
            )}
          </View>
          {view === 'records' && <PersonalRecords sessions={personalSessions} onOpenLog={openLog} />}
          {view === 'estimate' && <WorkoutEstimateTrend sessions={personalSessions} width={innerWidth} onOpenLog={openLog} />}
        </>
      )}
    </>
  );
}

function PersonalRecords({ sessions, onOpenLog }: { sessions: readonly PersonalRecordSession[]; onOpenLog: (logId: string) => void }) {
  const { theme: { colors } } = useAppearance();
  const [limit, setLimit] = useState(pageSize);
  const performed = sessions.filter(({ records }) => records.length > 0);
  return (
    <View style={styles.history}>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>首次可比表现建立基线，超过此前表现才刷新纪录。</Text>
      {performed.length === 0 && <Text style={[typography.body, { color: colors.textSecondary }]}>暂无可比较的负重纪录。</Text>}
      {performed.slice(0, limit).flatMap(({ logId, localDate, records }) => records.map((record) => (
        <PersonalRecordRow key={`${logId}-${record.metric}-${record.group.instanceIndex}-${record.group.setIndex}`}
          record={record} localDate={localDate} onOpen={() => onOpenLog(logId)} />
      )))}
      {performed.length > limit && (
        <Pressable accessibilityRole="button" onPress={() => setLimit((current) => current + pageSize)} style={styles.textButton}>
          <Text style={[typography.body, { color: colors.actionPrimary }]}>显示更早纪录</Text>
        </Pressable>
      )}
    </View>
  );
}

function sessionSourceLabel(session: WorkoutExerciseHistorySession) {
  const source = session.source;
  return source.kind === 'plan' ? [source.planName, source.sessionName, `第 ${source.cycleNumber} 轮`].filter(Boolean).join(' · ')
    : source.kind === 'manual' ? '补录训练' : '自由训练';
}

function sessionSummary(session: WorkoutExerciseHistorySession): string[] {
  return [
    formatEffectiveSets(session.totalSets, session.groupCountsKnown, session.totalSets !== null),
    ...(session.totalVolumeKg === null && session.volumeComplete ? [] : [`容量 ${formatWorkoutVolume(session.totalVolumeKg, session.volumeComplete, numberLabel)}`]),
    ...(session.timedSeconds > 0 ? [`计时 ${numberLabel.format(session.timedSeconds)} 秒`] : []),
  ];
}

function legacySummary(row: RecordedRow) {
  const { actualSets, actualReps, actualWeightKg } = row.summary;
  return [
    ...(actualSets === undefined ? [] : [`${numberLabel.format(actualSets)} 组`]),
    ...(actualWeightKg === undefined ? [] : [`${actualWeightKg} kg`]),
    ...(actualReps === undefined ? [] : [`${numberLabel.format(actualReps)} 次`]),
  ].join(' · ') || '没有逐组数值';
}

function setValueLabel(set: WorkoutSet) {
  const effort = set.effort ? formatWorkoutSetEffort(set.effort) : '';
  const split = formatWorkoutSetSides(set);
  if (split) return [split, effort].filter(Boolean).join(' · ');
  if (set.type === 'timed') {
    const seconds = workoutHistorySetDuration(set);
    const duration = seconds === undefined ? '未记录时长' : `${numberLabel.format(seconds)} 秒`;
    return [duration, effort].filter(Boolean).join(' · ');
  }
  const weight = typeof set.weightKg === 'number' && Number.isFinite(set.weightKg) && set.weightKg >= 0 ? `${set.weightKg} kg` : '';
  const reps = typeof set.reps === 'number' && Number.isInteger(set.reps) && set.reps > 0 ? `${numberLabel.format(set.reps)} 次` : '';
  const value = [weight, reps].filter(Boolean).join(' × ') || '没有重量或次数';
  return [value, effort].filter(Boolean).join(' · ');
}

function HistorySession({ session, initiallyOpen, showSnapshotName, last }: {
  session: WorkoutExerciseHistorySession; initiallyOpen: boolean; showSnapshotName: boolean; last: boolean;
}) {
  const { byId: exerciseById } = useExerciseCatalog();
  const router = useRouter();
  const [expanded, setExpanded] = useState(initiallyOpen);
  const { theme: { colors } } = useAppearance();
  const summary = sessionSummary(session);
  return (
    <View style={[styles.session, !last && { borderBottomColor: colors.divider, borderBottomWidth: StyleSheet.hairlineWidth }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        aria-expanded={expanded}
        onPress={() => setExpanded((open) => !open)}
        style={styles.sessionToggle}
      >
        <View style={styles.sessionTitle}>
          <Text style={[typography.section, styles.numbers, { color: colors.textPrimary }]}>{session.localDate}</Text>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>{sessionSourceLabel(session)}</Text>
          {!!summary.length && <Text style={[typography.supporting, styles.numbers, { color: colors.textSecondary }]}>{summary.join(' · ')}</Text>}
        </View>
        {expanded ? <ChevronDown color={colors.textSecondary} size={19} /> : <ChevronRight color={colors.textSecondary} size={19} />}
      </Pressable>
      {expanded && (
        <View style={styles.sessionDetails}>
          {session.rows.map((row, index) => {
            const source = row.source;
            const relation = session.source.kind !== 'plan' ? '' : source?.kind === 'replacement'
              ? `本次替换 · 原动作 ${exerciseById.get(source.originalExerciseId)?.chineseName ?? source.originalExerciseId}`
              : source?.kind === 'temporary' ? '临时动作' : '';
            return (
              <View key={row.key} style={styles.recordedRow}>
                {(relation || session.rows.length > 1 || showSnapshotName) && (
                  <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                    {[showSnapshotName ? row.name : '', session.rows.length > 1 ? `第 ${index + 1} 项` : '', relation].filter(Boolean).join(' · ')}
                  </Text>
                )}
                {row.sets.length ? row.sets.map((set, setIndex) => (
                  <View key={`${set.id}-${setIndex}`} style={[styles.setLine, { borderBottomColor: colors.divider }]}>
                    <Text style={[styles.setName, { color: colors.textSecondary }]}>{setIndex + 1} · {WORKOUT_SET_TYPE_LABELS[set.type]}</Text>
                    <Text style={[styles.setValue, { color: colors.textPrimary }]}>{setValueLabel(set)}</Text>
                  </View>
                )) : (
                  <View style={[styles.setLine, { borderBottomColor: colors.divider }]}>
                    <Text style={[styles.setName, { color: colors.textSecondary }]}>仅汇总</Text>
                    <Text style={[styles.setValue, { color: colors.textPrimary }]}>{legacySummary(row)}</Text>
                  </View>
                )}
              </View>
            );
          })}
          <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/workout/log/[id]', params: { id: session.id } })} style={styles.textButton}>
            <Text style={[typography.supporting, { color: colors.actionPrimary }]}>查看本次训练</Text>
            <ChevronRight color={colors.actionPrimary} size={16} />
          </Pressable>
        </View>
      )}
    </View>
  );
}

function RecentComparison({ sessions, innerWidth }: { sessions: WorkoutExerciseHistorySession[]; innerWidth: number }) {
  const { theme: { colors } } = useAppearance();
  const { fontScale } = useWindowDimensions();
  const minimumColumnWidth = Math.ceil(88 * Math.max(fontScale, 1));
  const tableWidth = Math.max(innerWidth, minimumColumnWidth * sessions.length);
  const columnWidth = Math.floor(tableWidth / sessions.length);
  const columns = sessions.map((session) => {
    let setIndex = 0;
    return {
      session,
      lines: session.rows.flatMap((row) => row.sets.length
        ? row.sets.map((set) => ({ label: `${++setIndex} · ${WORKOUT_SET_TYPE_LABELS[set.type]}`, values: setValueLabel(set) }))
        : [{ label: '仅汇总', values: legacySummary(row) }]),
    };
  });
  const lineCount = Math.max(...columns.map(({ lines }) => lines.length));
  return (
    <View style={styles.compareSection}>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>
        按每次训练的记录顺序对照{tableWidth > innerWidth ? ' · 横滑查看全部' : ''}
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={tableWidth > innerWidth}>
        <View style={{ width: tableWidth }}>
          <View style={[styles.compareRow, { borderBottomColor: colors.divider }]}>
            {columns.map(({ session }) => (
              <View key={session.id} style={[styles.compareCell, { width: columnWidth }]}>
                <Text style={[styles.compareDate, { color: colors.textPrimary }]}>{session.localDate}</Text>
                <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                  {session.source.kind === 'plan' ? session.source.sessionName || '计划训练' : sessionSourceLabel(session)}
                </Text>
                {sessionSummary(session).map((value) => <Text key={value} style={[typography.supporting, styles.numbers, { color: colors.textPrimary }]}>{value}</Text>)}
              </View>
            ))}
          </View>
          {Array.from({ length: lineCount }, (_, index) => (
            <View key={index} style={[styles.compareRow, { borderBottomColor: colors.divider }]}>
              {columns.map(({ session, lines }) => (
                <View key={session.id} style={[styles.compareCell, { width: columnWidth }]}>
                  {lines[index] ? (
                    <>
                      <Text style={[typography.supporting, { color: colors.textSecondary }]}>{lines[index].label}</Text>
                      <Text style={[typography.supporting, styles.numbers, { color: colors.textPrimary }]}>{lines[index].values}</Text>
                    </>
                  ) : <Text accessibilityLabel="没有这一组" style={[typography.supporting, { color: colors.textSecondary }]}>—</Text>}
                </View>
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  header: { marginBottom: 0 },
  identity: { gap: spacing.xs },
  views: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, borderBottomWidth: StyleSheet.hairlineWidth },
  viewButton: { flexGrow: 1, flexBasis: 76, minHeight: touchTargets.android, minWidth: touchTargets.minimum,
    paddingVertical: spacing.sm, paddingHorizontal: spacing.xs, justifyContent: 'center', alignItems: 'center' },
  viewLabel: { ...typography.supporting, fontWeight: '600', textAlign: 'center' },
  activeView: { position: 'absolute', bottom: 0, width: 24, height: 2 },
  hidden: { display: 'none' },
  pressed: { opacity: 0.76 },
  numbers: { fontVariant: typography.metric.fontVariant },
  compareSection: { gap: spacing.sm },
  compareButton: { minHeight: touchTargets.android, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
  compareButtonText: { ...typography.body, fontWeight: '600', flex: 1 },
  compareRow: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth },
  compareCell: { minWidth: 0, paddingHorizontal: spacing.xs, paddingVertical: spacing.sm, gap: spacing.xs },
  compareDate: { ...typography.supporting, fontVariant: typography.metric.fontVariant, fontWeight: '600' },
  history: { gap: spacing.sm },
  session: { marginHorizontal: spacing.lg },
  sessionToggle: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm, minHeight: touchTargets.android },
  sessionTitle: { flex: 1, minWidth: 0, gap: spacing.xs },
  sessionDetails: { gap: spacing.sm, paddingTop: spacing.xs },
  recordedRow: { gap: spacing.xs },
  setLine: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  setName: { ...typography.supporting, flexShrink: 1 },
  setValue: { ...typography.body, fontVariant: typography.metric.fontVariant, flexShrink: 1 },
  textButton: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: spacing.xs, paddingVertical: spacing.sm },
});
