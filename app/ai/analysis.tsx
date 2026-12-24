import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { BarChart3, ChevronDown, Search, Sparkles } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { SimpleMenuRow } from '@/components/shared/SimpleMenuRow';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { AIConsentModal } from '@/components/ai/AIConsentModal';
import { AIWorkoutEvidence, choiceDate, choiceTitle } from '@/components/ai/AIWorkoutEvidence';
import { PlanAction, PlanFeedback, PlanPageHeading } from '@/components/plans/PlanPage';
import { MenuRow } from '@/components/shared/MenuRow';
import { PersonalRecordRow } from '@/components/training/PersonalRecordRow';
import { coverageText, extraText, goalText, WorkoutGoalProgress } from '@/components/training/WorkoutGoalProgress';
import { WorkoutVolumeDetails } from '@/components/training/WorkoutVolumeDetails';
import { formatWorkoutMetrics, formatWorkoutVolume } from '@/components/training/workout-log-display';
import { currentAISettings, useActiveAISettings } from '@/hooks/use-ai-credential';
import { currentAIPersonalData, useAIRequestPreview } from '@/hooks/use-ai-request-preview';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import {
  aiPersonalSelectionError, aiWorkoutReviewScope, aiWorkoutSelectionError, buildAIContext, getAIWorkoutChoices, isAIScenarioAuthorized,
  type AIPersonalSelection, type AIWorkoutSelection,
} from '@/services/ai-service';
import { latestWeight } from '@/services/body-weight-service';
import { workoutPersonalRecordKey } from '@/services/workout-outcome-service';
import { buildWorkoutReview, workoutReviewChoices, type WorkoutReviewCycleWindow, type WorkoutReviewMode } from '@/services/workout-review-service';
import { selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { AIWorkoutPreviewRange } from '@/types/ai';

const { radii, spacing, touchTargets, typography } = appearanceTokens;
const ratio = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
const modes = [{ id: 'unit', name: '同单元近期' }, { id: 'cycle', name: '整轮复盘' }] as const;
const cycleWindows = [{ id: 'current', name: '本轮与上一轮' }, { id: 'completed', name: '最近结束的两轮' }] as const;
type Review = ReturnType<typeof buildWorkoutReview>;
type Period = Review['current'];
interface AnalysisResult {
  credentialRevision: number;
  scope: string;
  history: Readonly<AIWorkoutPreviewRange>;
  selection: AIWorkoutSelection;
  personalSelection?: AIPersonalSelection;
  text: string;
}

function range(period: Period) {
  return !period.from ? '暂无生效记录' : period.from === period.to ? period.from : period.from + ' 至 ' + period.to;
}

export default function AIAnalysisScreen() {
  const router = useRouter();
  const { planId: plannedId, sessionId: plannedSessionId } = useLocalSearchParams<{ planId?: string; sessionId?: string }>();
  const { theme: { colors } } = useAppearance();
  const profile = useUserStore((state) => state.profile);
  const activePlanId = useUserStore((state) => state.activePlanId);
  const plans = useUserStore((state) => state.plans);
  const history = useUserStore(selectWorkoutLogHistory);
  const { logs } = history;
  const bodyWeightRecords = useUserStore((state) => state.bodyWeightRecords);
  const settings = useActiveAISettings();
  const catalog = useExerciseCatalog();
  const [mode, setMode] = useState<WorkoutReviewMode>('unit');
  const [cycleWindow, setCycleWindow] = useState<WorkoutReviewCycleWindow>('current');
  const [chosenPlan, setChosenPlan] = useState<string | undefined>(plannedId);
  const [chosenSession, setChosenSession] = useState<string | undefined>(plannedSessionId);
  const [picker, setPicker] = useState<'plan' | 'session' | null>(null);
  const [expandedScope, setExpandedScope] = useState<string>();
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const request = useAIRequestPreview(setError);
  const { cancelPending } = request;
  const attempt = useRef<{ scope: string; sending: boolean } | null>(null);

  const options = useMemo(() => workoutReviewChoices(logs, plans), [logs, plans]);
  const chosen = options.find(({ id }) => id === (chosenPlan ?? activePlanId)) ?? options[0];
  const planId = chosen?.id;
  const report = useMemo(() => buildWorkoutReview(logs, plans, {
    mode, cycleWindow, ...(planId ? { planId } : {}), ...(chosenSession ? { sessionId: chosenSession } : {}),
  }, catalog), [logs, plans, mode, cycleWindow, planId, chosenSession, catalog]);
  const chosenUnit = report.sessionChoices.find(({ id }) => id === report.sessionId);
  const aiReady = settings.enabled && request.credential.available;
  const scope = JSON.stringify(mode === 'unit' ? [mode, planId, report.sessionId]
    : [mode, planId, cycleWindow, report.latestCycle, report.previousCycle]);
  const reply = result?.scope === scope && result.credentialRevision === request.credential.revision
    && (!result.personalSelection || !aiPersonalSelectionError(result.personalSelection, { profile, latestWeight: latestWeight(bodyWeightRecords) }))
    && isAIScenarioAuthorized(settings, 'analysis') && !aiWorkoutSelectionError(result.selection, history) ? result : null;
  const labels = useMemo(() => new Map(getAIWorkoutChoices(aiWorkoutReviewScope(logs, report.allowedLogIds), 'analysis')
    .map((item) => [item.id, item])), [logs, report.allowedLogIds]);
  const discard = useCallback((reason: string) => {
    attempt.current = null;
    cancelPending();
    setResult(null);
    setError(null);
    setNotice(reason);
  }, [cancelPending]);
  useEffect(() => () => {
    if (attempt.current?.scope === scope) discard('复盘范围已切换，请重新选择场次并预览。');
  }, [discard, scope]);
  useFocusEffect(useCallback(() => () => {
    // 请求钩子负责失焦时取消传输。已返回的建议仍可逐场核对。
    if (!attempt.current?.sending) return;
    attempt.current = null;
    setNotice('离开复盘页时已取消本次分析，请重新预览。');
  }, []));
  useEffect(() => {
    if (!result) return;
    let checkedHistory = selectWorkoutLogHistory(useUserStore.getState());
    return useUserStore.subscribe((state, previous) => {
      if (!isAIScenarioAuthorized(currentAISettings(state.aiSettings), 'analysis')
        || currentAISettings(state.aiSettings).selectedModelId !== currentAISettings(previous.aiSettings).selectedModelId) {
        discard('授权或模型设置已变化，请重新预览。');
        return;
      }
      if (result.personalSelection) {
        const issue = aiPersonalSelectionError(result.personalSelection, currentAIPersonalData(state));
        if (issue) { discard(issue); return; }
      }
      const next = selectWorkoutLogHistory(state);
      if (next === checkedHistory) return;
      checkedHistory = next;
      const issue = aiWorkoutSelectionError(result.selection, next);
      if (issue) discard(issue);
    });
  }, [discard, result]);
  const activePeriod = report.current;
  const expandedRows = expandedScope === scope;
  const listed = [
    ...activePeriod.rows.map((row) => ({ row, cycle: mode === 'cycle' ? report.latestCycle : undefined })),
    ...(mode === 'cycle' ? report.previous.rows.map((row) => ({ row, cycle: report.previousCycle })) : []),
  ];
  const visibleRows = listed.slice(0, 8);
  const keepScope = () => {
    // 默认单元跟随最近日期。进入更正前记住当前单元，避免改期后回到另一项。
    setChosenPlan(planId);
    if (mode === 'unit') setChosenSession(report.sessionId);
  };
  const openLog = (id: string) => {
    keepScope();
    router.push({ pathname: '/workout/log/[id]', params: { id } });
  };
  const startAIReview = () => {
    if (!aiReady || request.loading || !report.allowedLogIds.length) return;
    keepScope();
    attempt.current = { scope, sending: false };
    setResult(null);
    setNotice(null);
    setError(null);
    request.open({
      scenario: 'analysis', context: buildAIContext(profile, latestWeight(bodyWeightRecords), logs, [], catalog),
      reviewLogIds: report.allowedLogIds,
      ...(report.reviewCycles ? { reviewCycles: report.reviewCycles } : {}),
    });
  };
  const confirm = async () => {
    const current = attempt.current;
    if (!current || current.scope !== scope || current.sending) return;
    current.sending = true;
    const response = await request.confirm();
    current.sending = false;
    if (attempt.current !== current || response?.result.scenario !== 'analysis' || !response.history?.includedCount || !response.workoutSelection) return;
    const latest = useUserStore.getState();
    if (!isAIScenarioAuthorized(currentAISettings(latest.aiSettings), 'analysis')) { discard('授权已变化，请重新预览。'); return; }
    const issue = aiWorkoutSelectionError(response.workoutSelection, selectWorkoutLogHistory(latest));
    if (issue) { discard(issue); return; }
    if (response.personalSelection) {
      const issue = aiPersonalSelectionError(response.personalSelection, currentAIPersonalData(latest));
      if (issue) { discard(issue); return; }
    }
    setResult({ scope, credentialRevision: response.credentialRevision, history: response.history, selection: response.workoutSelection,
      ...(response.personalSelection ? { personalSelection: response.personalSelection } : {}), text: response.result.text });
  };

  return (
    <Screen scroll layout="standard" contentStyle={styles.content}>
      <PlanPageHeading title="训练复盘"
        onBack={() => { if (router.canGoBack()) router.back(); else router.replace('/progress'); }} />
      {chosen ? <>
        <SurfaceGroup style={styles.selection}>
          <ScopeControl label="复盘计划" value={chosen.name + (chosen.deleted ? ' · 已删除' : '')}
            expanded={picker === 'plan'} onPress={() => setPicker(picker === 'plan' ? null : 'plan')} />
          {picker === 'plan' && <Options items={options.map(({ id, name, deleted }) => ({ id, name: name + (deleted ? ' · 已删除' : '') }))}
            selected={chosen.id} onSelect={(id) => { setChosenPlan(id); setChosenSession(undefined); setPicker(null); setError(null); }} />}
          <Options items={modes} selected={mode} onSelect={(id) => {
            if (id === 'unit' || id === 'cycle') { setMode(id); setPicker(null); setError(null); }
          }} />
          {mode === 'cycle' && <Options items={cycleWindows} selected={cycleWindow} onSelect={(id) => {
            if (id === 'current' || id === 'completed') { setCycleWindow(id); setError(null); }
          }} />}
          {mode === 'unit' && chosenUnit && <>
            <ScopeControl label="训练单元" value={chosenUnit.name} expanded={picker === 'session'}
              onPress={() => setPicker(picker === 'session' ? null : 'session')} />
            {picker === 'session' && <Options items={report.sessionChoices} selected={chosenUnit.id}
              onSelect={(id) => { setChosenSession(id); setPicker(null); setError(null); }} />}
          </>}
        </SurfaceGroup>
        <Section title="本机观察">
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>场次、组数和容量只计所选计划。自由训练与补录仅参与个人纪录的历史比较。</Text>
          {mode === 'cycle' ? (
            <View key={scope} style={styles.cards}>
              <PeriodCard keepScope={keepScope} showCoverage title={report.latestCycle ? '第 ' + report.latestCycle + ' 轮'
                : cycleWindow === 'completed' ? '最近结束的一轮' : '本轮'} period={activePeriod} />
              {report.previousCycle !== undefined && <PeriodCard keepScope={keepScope} showCoverage title={'上一轮 · 第 ' + report.previousCycle + ' 轮'} period={report.previous} />}
            </View>
          ) : <PeriodCard keepScope={keepScope} key={scope} title="近期实际训练" period={activePeriod} />}
          <ReviewChanges keepScope={keepScope} key={'changes-' + scope} report={report} />
          {(expandedRows ? listed : visibleRows).map(({ row, cycle }) => {
            const item = labels.get(row.id);
            const title = item ? choiceTitle(item) : row.sessionName || '训练记录';
            return <MenuRow key={row.id} icon={BarChart3} label={row.goals?.isDeload ? title + ' · 减量' : title}
              meta={[cycle ? `第 ${cycle} 轮` : null, item ? choiceDate(item) : row.localDate,
                row.goals ? goalText(row.goals) : '开练目标未记录', row.goals && extraText(row.goals),
                formatWorkoutMetrics(row)].filter(Boolean).join(' · ')}
              onPress={() => openLog(row.id)} />;
          })}
          {listed.length > visibleRows.length && <Pressable accessibilityRole="button" accessibilityState={{ expanded: expandedRows }}
            aria-expanded={expandedRows} style={styles.option} onPress={() => setExpandedScope(expandedRows ? undefined : scope)}>
            <Text style={[typography.supporting, { color: colors.actionPrimary }]}>{expandedRows ? '收起场次' : `查看全部 ${listed.length} 场记录`}</Text>
          </Pressable>}
          {report.records.length ? <View style={styles.value}>
            <Text accessibilityRole="header" style={[typography.body, { color: colors.textPrimary }]}>个人纪录 · 本范围新增 {report.records.length} 项</Text>
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>已与全部生效的训练历史核对。</Text>
            {report.records.slice(0, 4).map(({ logId, localDate, record }) => {
              const anchor = workoutPersonalRecordKey(logId, record);
              return <PersonalRecordRow key={anchor} localDate={localDate} record={record} showExercise
                onOpen={() => router.push({ pathname: '/workout/summary/[id]', params: { id: logId, record: anchor } })} />;
            })}
          </View> : null}
        </Section>
      </> : <Section title="暂无计划训练记录">
        <Text style={[typography.body, { color: colors.textSecondary }]}>完成计划训练后，这里会汇总同一单元和整轮记录。自由训练与补录可在训练数据查看。</Text>
      </Section>}
      <SurfaceGroup>
        <SimpleMenuRow icon={Search} label="问我的记录" onPress={() => {
          keepScope();
          router.push({ pathname: '/workout/questions', params: {
            ...(planId ? { planId } : {}),
            ...(mode === 'unit' && report.sessionId ? { sessionId: report.sessionId } : {}),
          } });
        }} last />
      </SurfaceGroup>
      <Section title="AI 建议">
        {!reply && <Text style={[typography.supporting, { color: colors.textSecondary }]}>AI 根据你选择并确认发送的场次给出建议。</Text>}
        {error && <PlanFeedback error message={error} />}
        {notice && <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.textSecondary }]}>{notice}</Text>}
        {reply && <>
          <AIWorkoutEvidence history={reply.history} onOpen={openLog} />
          <View style={[styles.card, { backgroundColor: colors.surfaceRaised }]}>
            <Text selectable style={[typography.body, { color: colors.textPrimary }]}>{reply.text}</Text>
          </View>
        </>}
        {request.loading ? <PlanAction onPress={() => discard('已取消分析，可重新选择场次并预览。')}>取消 AI 分析</PlanAction>
          : aiReady && report.allowedLogIds.length ? <PlanAction icon={Sparkles} onPress={startAIReview}>
            {reply ? '重新选择场次并提问' : '选择场次，预览发送'}
          </PlanAction> : !aiReady && <PlanAction onPress={() => router.push('/settings/ai')}>设置 AI 辅助</PlanAction>}
      </Section>
      {request.review ? <AIConsentModal {...request.review} onAccept={() => void confirm()} onDecline={() => discard('已取消发送，可重新预览。')} /> : null}
    </Screen>
  );
}

function Section({ title, children }: PropsWithChildren<{ title: string }>) {
  const { theme: { colors } } = useAppearance();
  return <View style={styles.section}>
    <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>{title}</Text>
    {children}
  </View>;
}

function PeriodCard({ title, showCoverage = false, period, keepScope }: {
  title: string; showCoverage?: boolean; period: Period; keepScope: () => void;
}) {
  const { theme: { colors } } = useAppearance();
  const metrics = period.count + ' 场 · ' + formatWorkoutMetrics({ ...period, effectiveSets: period.knownEffectiveSets });
  return <View style={[styles.card, { backgroundColor: colors.surfaceRaised }]}>
    <Text style={[typography.body, { color: colors.textPrimary }]}>{title}</Text>
    <Text style={[typography.supporting, { color: colors.textSecondary }]}>{range(period)}</Text>
    {period.count > 0 && showCoverage && <Text style={[typography.body, { color: colors.textPrimary }]}>{coverageText(period.coverage)}</Text>}
    {period.count > 0 && <WorkoutGoalProgress aggregate goals={period.goals} />}
    {period.count > 0 && (
      <WorkoutVolumeDetails onOpen={keepScope} title={title} gaps={period.volumeGaps} anchorLabel={title + '，' + metrics}>
        <Text style={[typography.body, { color: colors.textPrimary }]}>{metrics}</Text>
      </WorkoutVolumeDetails>
    )}
  </View>;
}

function ReviewChanges({ report, keepScope }: { report: Review; keepScope: () => void }) {
  const { theme: { colors } } = useAppearance();
  const previous = report.previous;
  const latest = report.current.rows[0];
  const changes = [
    report.groupsComparable && report.groupsChange !== undefined ? '有效组 ' + ratio.format(report.groupsChange) + '%' : null,
    report.volumeComparable && report.volumeChange !== undefined ? '容量 ' + ratio.format(report.volumeChange) + '%' : null,
    report.timedComparison && `计时 ${report.timedComparison.previousSeconds} 秒 → ${report.timedComparison.currentSeconds} 秒`,
  ].filter(Boolean).join(' · ');
  const comparingUnits = report.mode === 'unit' && previous.count > 0 && latest !== undefined;
  const title = report.mode === 'cycle' ? '本机两轮变化' : '本机最近两场变化';
  const volumes = comparingUnits
    ? `容量 · 前一场 ${formatWorkoutVolume(previous.volumeKg, previous.volumeComplete)} · 最近一场 ${formatWorkoutVolume(latest.volumeKg, latest.volumeComplete)}` : '';
  if (!changes && !volumes && !report.comparisonNote) return null;
  const details = (
    <View style={styles.value}>
      {changes || volumes ? <Text style={[typography.body, { color: colors.textPrimary }]}>{title}</Text> : null}
      {changes ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>{changes}</Text> : null}
      {report.comparisonNote ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>{report.comparisonNote}</Text> : null}
      {volumes ? <Text style={[typography.supporting, { color: colors.textPrimary }]}>{volumes}</Text> : null}
    </View>
  );
  if (!comparingUnits) return details;
  return (
    <WorkoutVolumeDetails onOpen={keepScope} title="最近一场" gaps={report.comparisonCurrentGaps}
      previous={{ title: '前一场', gaps: previous.volumeGaps }} anchorLabel={title + '，' + volumes}>
      {details}
    </WorkoutVolumeDetails>
  );
}

function ScopeControl({ label, value, expanded, onPress }: { label: string; value: string; expanded: boolean; onPress: () => void }) {
  const { theme: { colors } } = useAppearance();
  return <Pressable accessibilityRole="button" accessibilityLabel={label + '，' + value} accessibilityState={{ expanded }} aria-expanded={expanded} onPress={onPress}
    style={[styles.scopeControl, { backgroundColor: colors.surfaceRaised }]}>
    <Text style={[typography.body, styles.fill, { color: colors.textPrimary }]}>{label} · {value}</Text>
    <ChevronDown color={colors.actionPrimary} size={17} />
  </Pressable>;
}

function Options({ items, selected, onSelect }: { items: readonly { id: string; name: string }[]; selected: string; onSelect: (id: string) => void }) {
  const { theme: { colors } } = useAppearance();
  return <View style={styles.options}>
    {items.map(({ id, name }) => <Pressable key={id} accessibilityRole="button" accessibilityState={{ selected: id === selected }}
      onPress={() => onSelect(id)} style={[styles.option, { backgroundColor: id === selected ? colors.actionPrimary : colors.surfaceRaised }]}>
      <Text style={[typography.supporting, { color: id === selected ? colors.onActionPrimary : colors.textPrimary }]}>{name}</Text>
    </Pressable>)}
  </View>;
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  section: { gap: spacing.md },
  selection: { gap: spacing.xs, padding: spacing.sm },
  value: { gap: spacing.xs },
  cards: { gap: spacing.sm },
  card: { borderRadius: radii.panel, padding: spacing.md, gap: spacing.xs },
  fill: { flex: 1, minWidth: 0 },
  scopeControl: { minHeight: touchTargets.minimum, borderRadius: radii.control, paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs, gap: spacing.sm, flexDirection: 'row', alignItems: 'center' },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  option: { minHeight: touchTargets.minimum, maxWidth: '100%', paddingHorizontal: spacing.md, paddingVertical: spacing.xs,
    borderRadius: radii.control, justifyContent: 'center' },
});
