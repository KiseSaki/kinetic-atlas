import { useRouter } from 'expo-router';
import { Check, ChevronDown, ChevronRight, ChevronUp, ClipboardCheck, Pause, Play, RotateCcw } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn, ReduceMotion } from 'react-native-reanimated';
import { useReducedMotionPreference } from '@/components/navigation/use-pill-motion';
import { MenuRow } from '@/components/shared/MenuRow';
import { WorkoutTrialPanel } from '@/components/training/WorkoutTrialPanel';
import { WorkoutEntryButton } from '@/components/training/WorkoutEntryButton';
import { WorkoutEntryDialog } from '@/components/training/WorkoutEntryDialog';
import { extraText, goalText } from '@/components/training/WorkoutGoalProgress';
import { PreWorkoutTargetReference } from '@/components/training/WorkoutTargetReference';
import { useWorkoutReferenceTime } from '@/components/training/use-workout-reference-time';
import { formatEffectiveSets, formatWorkoutTimestamp, workoutLogTitle } from '@/components/training/workout-log-display';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { useWorkoutEntry } from '@/hooks/use-workout-entry';
import { toLocalDateKey } from '@/services/calendar-service';
import { homeSessionPreview, type HomeSessionSelection } from '@/services/home-session-service';
import { todayTrainingFacts, todayTrainingInterval, type TodayTrainingFacts } from '@/services/today-training-decision-service';
import { countConfirmedWorkoutSets } from '@/services/training-cycle-service';
import { findWorkoutPlan } from '@/services/workout-entry-service';
import { projectWorkoutGoals } from '@/services/workout-goal-service';
import { latestWorkoutOutcome } from '@/services/workout-outcome-service';
import { selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutLog } from '@/types/training';
import { HomeArtwork } from './HomeArtwork';
import { HomePreviousSession } from './HomePreviousSession';
import { HomeTrainingWeek } from './HomeTrainingWeek';

const { radii, spacing, typography, touchTargets } = appearanceTokens;
const brandIcon = require('../../../assets/adaptive-icon-monochrome.png') as number;
const detailsEntrance = FadeIn.duration(150).reduceMotion(ReduceMotion.System);

export function HomeTrainingOverview({ width, gutter }: { width: number; gutter: number }) {
  const catalog = useExerciseCatalog();
  const router = useRouter();
  const { theme } = useAppearance();
  const { colors } = theme;
  const { height, fontScale } = useWindowDimensions();
  const reducedMotion = useReducedMotionPreference();
  const { entry, beginWorkout, beginFreeWorkout, beginPlanWorkout, startablePlanId, dialog, begin, closeDialog, startError } = useWorkoutEntry();
  const [openDetailsKey, setOpenDetailsKey] = useState<string | null>(null);
  const [selection, setSelection] = useState<HomeSessionSelection | null>(null);
  const history = useUserStore(selectWorkoutLogHistory);
  const { logs, byLog } = history;
  const { now } = useWorkoutReferenceTime();
  const todayKey = toLocalDateKey(new Date(now));
  const chosenPlan = useUserStore((state) => findWorkoutPlan(state.plans, state.activePlanId)?.name);
  const nextPlan = entry.kind === 'start' ? entry.plan : undefined;
  const nextSession = entry.kind === 'start' ? entry.session : undefined;
  const draft = entry.kind === 'resume' ? entry.draft : undefined;
  const freeDraft = draft?.source === 'free';
  const paused = Boolean(draft?.pausedAt);
  const restoring = entry.kind === 'restoring';
  const detailsKey = entry.kind === 'start' ? JSON.stringify([entry.plan.id, entry.plan.cycleNumber, entry.session.id]) : draft?.id;
  const detailsOpen = detailsKey !== undefined && openDetailsKey === detailsKey;
  const preview = entry.kind === 'start' || entry.kind === 'resume'
    ? homeSessionPreview(entry, logs, null, catalog, { nowIso: now, byLog }) : undefined;
  const details = detailsOpen && entry.kind === 'start' && selection
    ? homeSessionPreview(entry, logs, selection, catalog, { nowIso: now, byLog }) : preview;
  const inspectedId = details?.previewSessionId;
  const shownSession = entry.kind === 'start' ? details?.steps.find(({ id }) => inspectedId === id) ?? entry.session : undefined;
  const canSwitchToFree = entry.kind === 'start' || (entry.kind === 'resume' && !entry.pendingSave && !freeDraft && !paused);
  const canSwitchToPlan = freeDraft && entry.kind === 'resume' && !entry.pendingSave && !paused ? startablePlanId : undefined;
  const hasDetails = entry.kind === 'start' || Boolean(preview?.rows.length || preview?.steps.length || canSwitchToFree || canSwitchToPlan);
  const today = useMemo(() => detailsOpen && nextPlan && nextSession
    ? todayTrainingFacts({ history, plan: nextPlan, session: nextSession, now }) : undefined,
  [detailsOpen, history, nextPlan, nextSession, now]);
  const interval = today && todayTrainingInterval(today);
  const headline = preview?.name ?? (entry.kind === 'start-free'
    ? (entry.reason === 'empty' ? '今天练什么？' : entry.title) : undefined);
  const compactLayout = width <= 344 || height < 660 || fontScale > 1.2;
  const compactArt = !headline || compactLayout || (entry.kind === 'start-free' && theme.scheme === 'light')
    || headline.length >= (theme.scheme === 'dark' ? 5 : 9);
  const planName = nextPlan?.name ?? chosenPlan;
  const otherDraftPlan = entry.kind === 'resume' && entry.plan && entry.plan.name !== planName ? entry.plan.name : undefined;
  const status = entry.kind === 'start' ? '下一练'
    : entry.kind === 'resume' ? (entry.pendingSave ? '待保存打卡' : paused ? '已暂停' : '训练中') : undefined;
  const draftGoals = draft && projectWorkoutGoals(draft);
  const DetailsIcon = detailsOpen ? ChevronUp : ChevronDown;
  const EntryIcon = inspectedId ? RotateCcw : entry.kind === 'resume' && entry.pendingSave ? ClipboardCheck : paused ? Pause : Play;
  const planNotice = entry.kind === 'start-free' && (
    entry.reason === 'unavailable' ? '当前计划没有可用的下一练' : entry.reason === 'archived' ? '已有计划已归档' : null
  );
  const summary = entry.kind === 'start' && preview ? [
    `${preview.rows.length} 个动作`,
    preview.totalSets === null ? '组数未核定' : `${preview.totalSets} 组`,
    preview.estimatedSeconds === null ? null : `约 ${Math.max(1, Math.round(preview.estimatedSeconds / 60))} 分钟`,
  ].filter(Boolean).join(' · ')
    : draft ? [
      otherDraftPlan,
      `已确认 ${countConfirmedWorkoutSets(draft.exercises)} 组`,
    ].filter(Boolean).join(' · ') : planNotice;

  function toggleDetails() {
    setSelection(null);
    setOpenDetailsKey(detailsOpen ? null : detailsKey ?? null);
  }

  return (
    <View>
      <WorkoutEntryDialog state={dialog} error={startError} onClose={closeDialog} onBegin={begin} />
      <View style={{ paddingHorizontal: gutter }}>
        <HomeArtwork theme={theme} width={width} compact={compactArt} />
        <View style={styles.header}>
          <View style={styles.brand}>
            <Image source={brandIcon} resizeMode="contain" tintColor={colors.actionPrimary} style={styles.brandIcon} aria-hidden />
            <Text style={[styles.brandText, { color: colors.textPrimary }]}>力迹</Text>
          </View>
          {!restoring && (
            <Pressable accessibilityRole="button" accessibilityLabel={planName ? `选择计划，当前${planName}` : '查看计划列表'}
              onPress={() => router.navigate('/plans')} style={({ pressed }) => [styles.planLink, pressed && styles.pressed]}>
              <Text numberOfLines={1} style={[styles.planName, { color: colors.textSecondary }]}>{planName || '我的计划'}</Text>
              <ChevronDown size={16} color={colors.textSecondary} accessible={false} />
            </Pressable>
          )}
        </View>

        <View style={[styles.lead, compactLayout && styles.compactLead, !status && headline && styles.freeLead]}>
          {status && (
            <Text style={[styles.status, { color: colors.actionPrimary }]}>
              {status}{preview?.isDeload ? ' · 减量' : ''}
            </Text>
          )}
          {headline && (
            <Text accessibilityRole="header" style={[
              styles.headline, compactLayout && styles.compactTitle,
              { color: colors.textPrimary, maxWidth: compactArt ? '100%' : '86%' },
            ]}>
              {headline}
            </Text>
          )}
          {summary && <Text style={[styles.summary, { color: colors.textSecondary }]}>{summary}</Text>}
        </View>
        <WorkoutEntryButton label={inspectedId ? '回到下一练' : entry.label} icon={EntryIcon} restoring={restoring}
          onPress={inspectedId ? () => setSelection(null) : beginWorkout} />
        {startError && !dialog && <Text accessibilityLiveRegion="polite" style={[styles.error, { color: colors.danger }]}>{startError}</Text>}
        {hasDetails && (
          <View style={styles.links}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: detailsOpen }} aria-expanded={detailsOpen}
              onPress={toggleDetails} style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
              <Text style={[styles.linkLabel, { color: colors.textPrimary }]}>训练详情</Text>
              <DetailsIcon size={16} color={colors.textSecondary} accessible={false} />
            </Pressable>
            {nextPlan && !inspectedId && (
              <Pressable accessibilityRole="button" accessibilityHint="查看原计划、调整本次或稍后再练"
                onPress={() => router.push({ pathname: '/plans/ai-generate', params: { planId: nextPlan.id, view: 'today' } })}
                style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
                <Text style={[styles.linkLabel, { color: colors.actionPrimary }]}>今天有变化</Text>
              </Pressable>
            )}
          </View>
        )}
      </View>

      {detailsOpen && details && (
        <Animated.View {...(reducedMotion ? {} : { entering: detailsEntrance })}
          style={[styles.details, { marginHorizontal: gutter, borderColor: colors.divider }]}>
          {details.stepIndex >= 0 && (
            <View style={styles.cycle}>
              <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                第 {details.cycle} 轮 · {details.stepIndex + 1}/{details.steps.length} 练
              </Text>
              {entry.kind === 'start' && (
                <View style={styles.steps}>
                  {details.steps.map((step, index) => {
                    const current = index === details.stepIndex;
                    const selected = inspectedId ? step.id === inspectedId : current;
                    const recorded = logs.some((log) => log.source === 'plan' && log.planId === entry.plan.id
                      && log.cycleNumber === details.cycle && log.planSessionId === step.id);
                    return (
                      <Pressable key={step.id} accessibilityRole="button" accessibilityState={{ selected }}
                        accessibilityLabel={`第 ${index + 1} 练，${step.name}${current ? '，下一练' : ''}${recorded ? '，本轮已打卡' : ''}${step.isDeload ? '，减量' : ''}`}
                        onPress={() => setSelection(current ? null : { planId: entry.plan.id, nextSessionId: entry.session.id, sessionId: step.id })}
                        style={({ pressed }) => [styles.step, {
                          backgroundColor: selected ? colors.actionPrimary : colors.surfaceInset,
                          borderColor: current && !selected ? colors.actionPrimary : 'transparent',
                        }, pressed && styles.pressed]}>
                        <Text style={[styles.stepLabel, { color: selected ? colors.onActionPrimary : colors.textPrimary }]}>{index + 1}</Text>
                        {recorded && <Check color={selected ? colors.onActionPrimary : colors.success} size={12} accessible={false} />}
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </View>
          )}
          <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>
            {inspectedId ? `预览 · ${details.name}` : '本次动作'}
          </Text>
          <View>
            {details.targets && <Text style={[typography.supporting, { color: colors.textSecondary }]}>{details.targets}</Text>}
            {draftGoals && <Text style={[typography.supporting, { color: colors.textSecondary }]}>
              {[goalText(draftGoals), extraText(draftGoals)].filter(Boolean).join(' · ')}
            </Text>}
            {draft?.source === 'plan' && !draftGoals && <Text style={[typography.supporting, { color: colors.textSecondary }]}>开练目标未记录</Text>}
            {details.rows.length === 0 && <Text style={[typography.supporting, { color: colors.textSecondary }]}>还没有动作</Text>}
            {details.rows.map((row, index) => {
              const available = catalog.byId.has(row.exerciseId);
              const children = (
                <>
                  {row.completed && <Check color={colors.success} size={16} accessible={false} />}
                  <Text style={[styles.actionName, { color: colors.textPrimary }]}>{row.name || '未知动作'}</Text>
                  {row.prescription && <Text style={[styles.actionMeta, { color: colors.textSecondary }]}>{row.prescription.label}</Text>}
                  {available && <ChevronRight color={colors.textTertiary} size={16} accessible={false} />}
                </>
              );
              const rowStyle = [styles.actionRow, {
                borderTopColor: colors.divider,
                borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth,
              }];
              return available ? (
                <Pressable key={row.id} accessibilityRole="button"
                  onPress={() => router.push({ pathname: '/exercise/[id]', params: draft
                    ? { id: row.exerciseId, fromHome: 'draft', workout: draft.id, instance: row.id }
                    : { id: row.exerciseId, fromHome: 'plan' } })}
                  style={({ pressed }) => [rowStyle, pressed && styles.pressed]}>
                  {children}
                </Pressable>
              ) : <View key={row.id} style={rowStyle}>{children}</View>;
            })}
          </View>
          {shownSession && nextPlan && <WorkoutTrialPanel key={`trial-${shownSession.id}`} compact planId={nextPlan.id} sessionId={shownSession.id} />}
          {draft?.source === 'plan' && <WorkoutTrialPanel compact planId={draft.planId} sessionId={draft.planSessionId} />}
          {shownSession && details.previousReview && <HomePreviousSession key={`history-${shownSession.id}`} review={details.previousReview} />}
          {interval && !inspectedId && <Text style={[typography.supporting, { color: colors.textSecondary }]}>{interval}</Text>}
          {today?.shortened && !inspectedId && <HomeShortWorkoutEvidence evidence={today.shortened} />}
          {shownSession && nextPlan && <PreWorkoutTargetReference key={shownSession.id} plan={nextPlan} session={shownSession} now={now} />}
          {!inspectedId && canSwitchToFree && (
            <Pressable accessibilityRole="button" onPress={beginFreeWorkout} style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
              <Text style={[styles.linkLabel, { color: colors.actionPrimary }]}>开始自由训练</Text>
            </Pressable>
          )}
          {canSwitchToPlan && (
            <Pressable accessibilityRole="button" onPress={() => beginPlanWorkout(canSwitchToPlan)}
              style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
              <Text style={[styles.linkLabel, { color: colors.actionPrimary }]}>开始计划训练</Text>
            </Pressable>
          )}
        </Animated.View>
      )}

      {!restoring && (
        <View style={[styles.records, { paddingHorizontal: gutter }]}>
          <HomeTrainingWeek logs={logs} today={todayKey}
            onOpenCalendar={() => router.push({ pathname: '/calendar', params: { date: todayKey } })} />
          {entry.kind !== 'resume' && logs.length > 0 && <HomeLatestRecord logs={logs} />}
        </View>
      )}
    </View>
  );
}

function HomeShortWorkoutEvidence({ evidence }: { evidence: NonNullable<TodayTrainingFacts['shortened']> }) {
  const { theme: { colors } } = useAppearance();
  const router = useRouter();
  return (
    <View>
      <Text accessibilityRole="header" style={[styles.linkLabel, { color: colors.textPrimary }]}>
        同练最近 {evidence.observed} 场 · {evidence.entries.length} 场开练时缩组
      </Text>
      {evidence.entries.map((item) => <MenuRow key={item.logId} icon={ClipboardCheck}
        label={formatWorkoutTimestamp(item.completedAt)} meta={`原定 ${item.originalSets} 组 · 本次目标 ${item.targetSets} 组 · 实做 ${item.completedSets} 组`}
        onPress={() => router.push({ pathname: '/workout/summary/[id]', params: { id: item.logId, from: 'home' } })} />)}
    </View>
  );
}

function HomeLatestRecord({ logs }: { logs: WorkoutLog[] }) {
  const router = useRouter();
  const outcome = useMemo(() => latestWorkoutOutcome(logs), [logs]);
  if (!outcome) return null;
  const { log, effectiveSets, groupCountsKnown, hasKnownGroupCount } = outcome;
  const [, month, day] = log.localDate.split('-');
  const date = month && day ? `${Number(month)} 月 ${Number(day)} 日` : log.localDate;
  return (
    <MenuRow icon={ClipboardCheck} label="最近记录"
      meta={`${date} · ${workoutLogTitle(log)} · ${formatEffectiveSets(effectiveSets, groupCountsKnown, hasKnownGroupCount, true)}`}
      onPress={() => router.push({ pathname: '/workout/summary/[id]', params: { id: log.id, from: 'home' } })} />
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', minHeight: 44, marginTop: spacing.md, gap: spacing.md, justifyContent: 'space-between' },
  brand: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  // 放大带安全区的图源，保留首页标识原有的 24 × 22 布局占位。
  brandIcon: { width: 50, height: 50, marginHorizontal: -13, marginVertical: -14 },
  brandText: { ...typography.section, fontWeight: '700' },
  planLink: { minHeight: 44, flexShrink: 1, maxWidth: '66%', flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  planName: { ...typography.supporting, flexShrink: 1 },
  lead: { paddingTop: spacing.xxl, paddingBottom: spacing.lg, gap: spacing.xs },
  compactLead: { paddingTop: spacing.xl },
  freeLead: { paddingTop: spacing.huge, paddingBottom: spacing.xl },
  status: { ...typography.supporting, fontWeight: '700' },
  headline: { ...typography.nextWorkout, letterSpacing: -0.8 },
  compactTitle: { fontSize: 30, lineHeight: 38 },
  summary: { ...typography.supporting, fontVariant: typography.metric.fontVariant },
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: spacing.lg, marginTop: spacing.xs },
  link: { minHeight: touchTargets.minimum, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, maxWidth: '100%' },
  linkLabel: { ...typography.supporting, fontWeight: '600', flexShrink: 1 },
  pressed: { opacity: 0.72 },
  error: { ...typography.supporting, marginTop: spacing.sm },
  details: { gap: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.lg },
  cycle: { gap: spacing.xs, marginBottom: spacing.sm },
  steps: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  step: {
    minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, borderRadius: radii.control, borderWidth: 1,
    paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs,
  },
  stepLabel: { ...typography.supporting, fontWeight: '700', fontVariant: typography.metric.fontVariant },
  actionRow: { minHeight: 48, alignItems: 'center', flexDirection: 'row', paddingVertical: spacing.sm, gap: spacing.sm },
  actionName: { ...typography.body, fontWeight: '500', flex: 1, minWidth: 0 },
  actionMeta: { ...typography.supporting, fontVariant: typography.metric.fontVariant, maxWidth: '46%', textAlign: 'right', flexShrink: 1 },
  records: { marginTop: spacing.xl, gap: spacing.sm },
});
