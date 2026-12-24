import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronDown, ChevronRight, ChevronUp, ListRestart, Pencil, Sparkles } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import { BackHandler, Keyboard, Platform, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View, type GestureResponderEvent, type ScrollView } from 'react-native';
import { AIConsentModal } from '@/components/ai/AIConsentModal';
import { TrainingAdjustmentReview } from '@/components/ai/TrainingAdjustmentReview';
import { TrainingAdjustmentSuggestions } from '@/components/ai/TrainingAdjustmentSuggestions';
import { AdjustmentChoice, TrainingConditionsEditor } from '@/components/ai/TrainingConditionFields';
import { TrainingIntentEditor } from '@/components/ai/TrainingIntentEditor';
import { TrainingVenueDialog } from '@/components/ai/TrainingVenueDialog';
import { TrainingShortStrategyChoice } from '@/components/ai/TrainingShortStrategyChoice';
import { TrainingShortPresetPanel } from '@/components/ai/TrainingShortPresetPanel';
import { readTemplateTimeHandoff } from '@/components/ai/template-time-handoff';
import { PageHeader } from '@/components/PageHeader';
import { PlanAction, PlanFeedback } from '@/components/plans/PlanPage';
import { PlanSessionOverview } from '@/components/plans/PlanSessionOverview';
import { Screen } from '@/components/Screen';
import { SimpleMenuRow } from '@/components/shared/SimpleMenuRow';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { TodayTrainingDecision } from '@/components/training/TodayTrainingDecision';
import { useWorkoutFooterTap } from '@/components/training/use-workout-footer-tap';
import { useWorkoutKeyboardInset } from '@/components/training/use-workout-position';
import { useWorkoutReferenceTime } from '@/components/training/use-workout-reference-time';
import { conditionChanges, conditionSummary, trainingMinutes } from '@/components/training/workout-condition-display';
import { exerciseById, exercises as allExercises } from '@/data';
import { currentAISettings, useActiveAISettings } from '@/hooks/use-ai-credential';
import { useAIRequestPreview } from '@/hooks/use-ai-request-preview';
import { buildAIContext } from '@/services/ai-prompt-builder';
import { isAIScenarioAuthorized } from '@/services/ai-service';
import { requiredExerciseFacilities } from '@/services/exercise-facility-service';
import { PLAN_TEMPLATES } from '@/services/template-service';
import { todayTrainingFacts } from '@/services/today-training-decision-service';
import {
  buildOriginalTrainingAdjustment, buildTrainingAdjustment, chooseTrainingAdjustmentExercise, trainingAdjustmentSuggestions, type TrainingAdjustmentPreview,
} from '@/services/training-adjustment-service';
import { trainingAdjustmentCoverage, type TrainingIntentForm } from '@/services/training-adjustment-intent';
import type { ShortStrategy } from '@/services/training-time-service';
import { isTrainingShortPresetSelectionCurrent, useTrainingShortPresetStore, type TrainingShortPresetSelection } from '@/stores/training-short-preset-store';
import { isTrainingVenueCurrent, useTrainingVenueStore, type TrainingVenue } from '@/stores/training-venue-store';
import { isTrainingAdjustmentCurrent, selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import { selectWorkoutTargetRule, useWorkoutTargetRules, workoutTargetRuleSource } from '@/stores/workout-target-rules';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutConditions } from '@/types/training';

const { layout, radii, spacing, typography, touchTargets } = appearanceTokens;
const quickMinutes = ['15', '30', '45'];

export default function AIGeneratePlanScreen() {
  const router = useRouter();
  const { planId, templateId, templateHandoff, view } = useLocalSearchParams<{ planId?: string; templateId?: string; templateHandoff?: string; view?: string }>();
  const { theme: { colors, scheme } } = useAppearance();
  const { width } = useWindowDimensions();
  const keyboardInset = useWorkoutKeyboardInset();
  const { now: referenceTime } = useWorkoutReferenceTime();
  const footerTap = useWorkoutFooterTap();
  const profile = useUserStore((state) => state.profile);
  const customExercises = useUserStore((state) => state.customExercises);
  const aiSettings = useActiveAISettings();
  const plan = useUserStore((state) => state.plans.find((item) => item.id === state.activePlanId && !item.archivedAt));
  const activeWorkout = useUserStore((state) => state.activeWorkout);
  const pendingSave = useUserStore((state) => !!state.pendingWorkoutSave);
  const hasDraft = !!activeWorkout || pendingSave;
  const history = useUserStore(selectWorkoutLogHistory);
  const fromTemplate = templateHandoff !== undefined;
  const directSession = !!planId && !fromTemplate;
  const decisionEntry = directSession && view === 'today';
  const [choicePage, setChoicePage] = useState(decisionEntry);
  const [todayMinutes, setTodayMinutes] = useState<number>();
  const [scope, setScope] = useState<'session' | 'template'>(planId && !fromTemplate ? 'session' : 'template');
  const [minutesText, setMinutesText] = useState(profile.preferredSessionDurationMin?.toString() ?? '');
  const [strategy, setStrategy] = useState<ShortStrategy>('priority');
  const [minutesFocused, setMinutesFocused] = useState(false);
  const [customTime, setCustomTime] = useState(!!minutesText && !quickMinutes.includes(minutesText));
  const [timeError, setTimeError] = useState(false);
  const [venue, setVenue] = useState<TrainingVenue | null>(null);
  const [shortPreset, setShortPreset] = useState<TrainingShortPresetSelection>();
  const venueExpired = useTrainingVenueStore((state) => !!venue && (state.editing === venue || !state.venues.includes(venue)));
  const presetExpired = useTrainingShortPresetStore(() => !!shortPreset && !isTrainingShortPresetSelectionCurrent(shortPreset));
  const expired = venueExpired || presetExpired;
  const preference = { location: profile.location, equipment: profile.availableEquipment, facilities: {} };
  const [conditions, setConditions] = useState<WorkoutConditions>(preference);
  const [dialog, setDialog] = useState<'venue' | 'conditions' | 'intent'>();
  const [sentence, setSentence] = useState('');
  const [keepCount, setKeepCount] = useState<number>();
  const [undoIntent, setUndoIntent] = useState<TrainingIntentForm>();
  const [acceptedPreview, setAcceptedPreview] = useState<TrainingAdjustmentPreview>();
  const sentenceTrigger = useRef<View>(null);
  const venueTrigger = useRef<View>(null);
  const conditionsTrigger = useRef<View>(null);
  const changes = conditionChanges(venue ?? preference, conditions, true);
  const timeChanged = minutesText !== ((venue?.minutes ?? profile.preferredSessionDurationMin)?.toString() ?? '');
  const [lockedRowIds, setLockedRowIds] = useState<string[]>([]);
  const [choosingTemplate, setChoosingTemplate] = useState(false);
  const [templateChoice, setTemplateChoice] = useState(() => {
    const entry = PLAN_TEMPLATES.find(({ id }) => id === templateId);
    const transfer = entry && typeof templateHandoff === 'string' ? readTemplateTimeHandoff(templateHandoff, entry.id) : undefined;
    const handoff = entry && transfer && entry.goals.includes(transfer.templateGoal) ? transfer : undefined;
    const template = entry ?? PLAN_TEMPLATES.find((item) => item.splitCount === profile.preferredSplitCount) ?? PLAN_TEMPLATES[0]!;
    return { template, handoff, expired: fromTemplate && !handoff, reset: false };
  });
  const { template, handoff } = templateChoice;
  const session = plan && (!planId || plan.id === planId) ? plan.sessions[plan.currentSessionIndex] : undefined;
  const source = scope === 'session' ? session : template;
  const manualChoices = useRef<{ source: typeof source; choices: Record<string, string> } | null>(null);
  const [preview, setPreview] = useState<TrainingAdjustmentPreview | null>(null);
  const [originalPreview, setOriginalPreview] = useState(false);
  const [suggestion, setSuggestion] = useState<{
    status: 'checking' | 'adopted' | 'restored';
    base: TrainingAdjustmentPreview;
    proposed: TrainingAdjustmentPreview;
    explanation: string;
    settings: typeof aiSettings;
    credentialRevision: number;
    previous: typeof manualChoices.current;
    count: number;
  }>();
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const focusedRef = useRef(false);
  const scrollRef = useRef<ScrollView>(null);
  const heading = useRef<View>(null);
  const minutesInput = useRef<TextInput>(null);
  const request = useAIRequestPreview(setError);
  const { loading, cancelPending } = request;
  const canUseAI = aiSettings.enabled && request.credential.available && preview?.sessions.some(({ rows }) =>
    rows.some(({ exerciseId }) => exerciseById.has(exerciseId)));
  const priority = dialog ? (scope === 'session' ? session?.exercises.map(({ exerciseId }) => exerciseId) ?? []
    : Object.values(handoff?.preferredChoices ?? {})).flatMap((id) => {
    const exercise = exerciseById.get(id);
    return exercise ? requiredExerciseFacilities(exercise) : [];
  }) : [];

  const closeDialog = () => {
    const trigger = dialog === 'venue' ? venueTrigger : dialog === 'intent' ? sentenceTrigger : conditionsTrigger;
    setDialog(undefined);
    requestAnimationFrame(() => trigger.current?.focus());
  };

  const selectVenue = (target: TrainingVenue | null) => {
    if (target && !isTrainingVenueCurrent(target)) return;
    setShortPreset(undefined);
    setUndoIntent(undefined);
    setVenue(target);
    // 只复制这次训练需要的条件，名称和标识只用于选择场地和失效检查。
    const { location, equipment, facilities } = target ?? preference;
    setConditions({ location, equipment, facilities });
    const time = (target?.minutes ?? profile.preferredSessionDurationMin)?.toString() ?? '';
    setTodayMinutes(target?.minutes);
    setMinutesText(time);
    setCustomTime(!!time && !quickMinutes.includes(time));
    setTimeError(false);
    setError(null);
    closeDialog();
  };

  useFocusEffect(useCallback(() => {
    focusedRef.current = true;
    return () => { focusedRef.current = false; };
  }, []));

  const showTop = useCallback(() => {
    scrollRef.current?.scrollTo({ y: 0, animated: false });
    if (Platform.OS === 'web') heading.current?.focus();
  }, []);

  const closeSuggestions = useCallback(() => {
    setSuggestion(undefined);
    requestAnimationFrame(showTop);
  }, [showTop]);

  const returnToForm = useCallback(() => {
    setPreview(null);
    setOriginalPreview(false);
    setAcceptedPreview(undefined);
    setSuggestion(undefined);
    setError(null);
    showTop();
  }, [showTop, setError]);

  useFocusEffect(useCallback(() => {
    if (!preview) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (loading) cancelPending();
      else if (suggestion?.status === 'checking') closeSuggestions();
      else if (!savingRef.current) returnToForm();
      return true;
    });
    return () => listener.remove();
  }, [preview, loading, cancelPending, returnToForm, suggestion?.status, closeSuggestions]));

  const returnToTemplate = () => {
    if (savingRef.current || loading) return;
    if (router.canGoBack()) router.back();
    else router.replace('/templates');
  };

  const goBack = () => {
    if (savingRef.current) return;
    if (loading) cancelPending();
    else if (preview) returnToForm();
    else if (decisionEntry && !choicePage) { setChoicePage(true); setError(null); showTop(); }
    else if (fromTemplate) returnToTemplate();
    else if (router.canGoBack()) router.back();
    else router.replace('/plans');
  };

  const previewLocally = (chosenStrategy = strategy, scrollToTop = true) => {
    if (scope === 'template' && templateChoice.expired) return;
    if ((venue && !isTrainingVenueCurrent(venue)) || (shortPreset && !isTrainingShortPresetSelectionCurrent(shortPreset))) return;
    if (scope === 'session' && hasDraft) return;
    const minutes = trainingMinutes(minutesText);
    if (!minutes) {
      setCustomTime(true);
      setTimeError(true);
      requestAnimationFrame(() => minutesInput.current?.focus());
      return;
    }
    if (scope === 'session' && (!plan || !session)) {
      setError('当前计划的下一练已变化，请重新进入本次训练。');
      return;
    }
    Keyboard.dismiss();
    setError(null);
    setSuggestion(undefined);
    const { logs, byLog } = selectWorkoutLogHistory(useUserStore.getState());
    // 仅保留用户指定的动作。切换取舍时即使该项暂时省略，放宽时间后也能再次选回。
    const selected = manualChoices.current;
    const preferredChoices = selected && selected.source === source
      ? { ...handoff?.preferredChoices, ...selected.choices } : handoff?.preferredChoices;
    try {
      setPreview(buildTrainingAdjustment({
        scope, profile, minutes, ...conditions, ...(venue ? { venue } : {}), strategy: chosenStrategy, customExercises, logs, byLog,
        ruleFor: (basis) => selectWorkoutTargetRule(useWorkoutTargetRules.getState(), workoutTargetRuleSource(useUserStore.getState().plans, basis)),
        ...(preferredChoices ? { preferredChoices } : {}),
        ...(scope === 'session' && plan ? { plan, lockedRowIds } : {
          template, ...(handoff ? { templateGoal: handoff.templateGoal, lockedChoices: handoff.lockedChoices, originalChoices: handoff.preferredChoices } : {}),
        }),
      }));
      setOriginalPreview(false);
      setAcceptedPreview(undefined);
      if (chosenStrategy !== strategy) { setUndoIntent(undefined); setShortPreset(undefined); }
      setStrategy(chosenStrategy);
      if (scrollToTop) showTop();
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : '暂时无法预览训练方案。');
    }
  };

  const openOriginalPreview = (availableMinutes?: number) => {
    if (!plan || !session || hasDraft || expired) return;
    Keyboard.dismiss();
    try {
      const built = buildOriginalTrainingAdjustment({ plan, profile, customExercises, ...conditions,
        availableMinutes, ...(venue ? { venue } : {}) });
      setTodayMinutes(availableMinutes);
      setPreview(built);
      setOriginalPreview(true);
      setSuggestion(undefined);
      setAcceptedPreview(undefined);
      setError(null);
      showTop();
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : '暂时无法预览原计划。');
    }
  };

  const openShortForm = (minutes?: number) => {
    if (minutes !== undefined && minutes !== trainingMinutes(minutesText)) {
      setShortPreset(undefined);
      setMinutesText(String(minutes));
      setCustomTime(!quickMinutes.includes(String(minutes)));
    }
    setTodayMinutes(minutes);
    setChoicePage(false);
    setTimeError(false);
    setError(null);
    showTop();
  };

  const askAI = () => {
    if (!preview?.canApply || !canUseAI || savingRef.current || !isTrainingAdjustmentCurrent(preview)) return;
    setSuggestion(undefined);
    setError(null);
    const context = buildAIContext(profile, null, [], allExercises);
    request.open({ scenario: 'plan', context, adjustment: preview });
  };

  const handleConfirmSend = async () => {
    const response = await request.confirm();
    if (!focusedRef.current || response?.result.scenario !== 'plan' || response.result.mode !== 'adjustment') return;
    const { base, preview: proposed, explanation } = response.result;
    const settings = currentAISettings();
    if (base !== preview || !isTrainingAdjustmentCurrent(base) || !isAIScenarioAuthorized(settings, 'plan')
      || !trainingAdjustmentSuggestions(base, proposed)) {
      setError('方案或授权已变化，请重新预览。');
      return;
    }
    setSuggestion({ status: 'checking', base, proposed, explanation, settings, credentialRevision: response.credentialRevision, previous: manualChoices.current, count: 0 });
  };

  const adopt = (chosen: TrainingAdjustmentPreview, slots: readonly string[], event?: GestureResponderEvent) => {
    if (!suggestion || suggestion.status !== 'checking' || preview !== suggestion.base || !slots.length
      || suggestion.credentialRevision !== request.credential.revision
      || !trainingAdjustmentSuggestions(suggestion.base, suggestion.proposed) || suggestion.settings !== currentAISettings()
      || !isTrainingAdjustmentCurrent(suggestion.base) || !isTrainingAdjustmentCurrent(chosen)) {
      return '训练条件或授权已变化，请重新预览。';
    }
    // 采用后底栏会切换为保存或开练，第二次物理点按不应触发新的动作。
    void footerTap.hold(event);
    const previous = suggestion.previous;
    const choices = { ...(previous && previous.source === source ? previous.choices : {}) };
    for (const { rows } of chosen.sessions) {
      for (const row of rows) if (slots.includes(row.slotId)) choices[row.slotId] = row.exerciseId;
    }
    manualChoices.current = { source, choices };
    setSuggestion({ ...suggestion, status: 'adopted', count: slots.length });
    setPreview(chosen);
    setAcceptedPreview(undefined);
    setError(null);
    requestAnimationFrame(showTop);
    return undefined;
  };

  const coverage = preview && !originalPreview && trainingAdjustmentCoverage(preview, keepCount);
  const needsAcceptance = !!coverage && !coverage.met && acceptedPreview !== preview;
  const persistPreview = async (event?: GestureResponderEvent) => {
    if (!preview?.canApply || savingRef.current || loading || needsAcceptance || (event && footerTap.isRepeat(event))) return;
    if (shortPreset && !isTrainingShortPresetSelectionCurrent(shortPreset)) {
      setError('短练预设或其场地已变化，请重新选择或改为手动设置。');
      return;
    }
    savingRef.current = true;
    // 写入与防连点同时开始，避免第二下落到下一页的确认组或动作上。
    const tapReleased = footerTap.hold(event);
    setSaving(true);
    setError(null);
    try {
      const store = useUserStore.getState();
      if (preview.kind === 'session') {
        const result = await store.startAdjustedWorkout(preview);
        if (result.status === 'blocked') setError(result.message);
        else {
          await tapReleased;
          if (focusedRef.current) router.replace('/workout/active');
        }
      } else {
        const result = await store.saveAdjustedPlan(preview, preview.name);
        if (result.status === 'blocked') setError(result.message);
        else {
          await tapReleased;
          if (focusedRef.current) router.replace({ pathname: '/plans/[id]', params: { id: result.plan.id } });
        }
      }
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : '保存失败，请重试。');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const busy = loading || saving;
  const venueTitle = venue?.name ?? '沿用训练偏好';
  const sessionName = session ? session.name.trim() || `第 ${session.order + 1} 练` : '';
  const lockCount = scope === 'session' ? lockedRowIds.length : Object.keys(handoff?.lockedChoices ?? {}).length;
  const chooseTemplate = (item: typeof template) => {
    setChoosingTemplate(false);
    if (item.id === template.id && !templateChoice.expired) return;
    const reset = !!handoff || manualChoices.current?.source === template;
    manualChoices.current = null;
    setTemplateChoice({ template: item, handoff: undefined, expired: false, reset });
    setError(null);
  };
  const conflict = scope === 'session' && hasDraft && !saving;
  const outdated = !!preview?.canApply && !saving && !conflict && !expired && !isTrainingAdjustmentCurrent(preview);
  const controlsDisabled = busy || expired || outdated || conflict;
  if (!conflict && suggestion?.status === 'checking') {
    return <TrainingAdjustmentSuggestions base={suggestion.base} proposed={suggestion.proposed} explanation={suggestion.explanation}
      stale={suggestion.base !== preview || conflict || expired || outdated || aiSettings !== suggestion.settings || suggestion.credentialRevision !== request.credential.revision}
      onClose={(event) => { void footerTap.hold(event); closeSuggestions(); }} onAdopt={adopt} />;
  }
  const currentForm: TrainingIntentForm = { conditions, minutesText, strategy, lockedRowIds, ...(keepCount ? { keepCount } : {}) };
  const fillForm = (form: TrainingIntentForm) => {
    setShortPreset(undefined);
    if (form.minutesText !== minutesText) setTodayMinutes(trainingMinutes(form.minutesText) || undefined);
    setConditions(form.conditions);
    setMinutesText(form.minutesText);
    setCustomTime(!!form.minutesText && !quickMinutes.includes(form.minutesText));
    setStrategy(form.strategy);
    setLockedRowIds([...form.lockedRowIds]);
    setKeepCount(form.keepCount);
    setTimeError(false);
    setError(null);
  };
  const useShortPreset = (selection: TrainingShortPresetSelection) => {
    if (!session || hasDraft || !isTrainingShortPresetSelectionCurrent(selection)) return '短练预设或其场地已变化，请重新选择。';
    returnToForm();
    manualChoices.current = null;
    setSentence('');
    setUndoIntent(undefined);
    setVenue(selection.venue);
    fillForm({ conditions: selection.conditions, strategy: selection.strategy, minutesText: String(selection.minutes),
      lockedRowIds: lockedRowIds.filter((id) => session.exercises.some((row) => row.id === id)) });
    setTodayMinutes(selection.minutes);
    setShortPreset(selection);
  };
  const useManualConditions = () => {
    returnToForm();
    setShortPreset(undefined);
    if (venueExpired) selectVenue(null);
    setChoicePage(false);
  };
  const openPlanManagement = (manage: 'next' | 'edit') => {
    if (plan && session && !hasDraft) router.push({ pathname: '/plans/[id]', params: { id: plan.id, manage } });
  };
  if (!conflict && dialog === 'intent' && session && plan) {
    return <TrainingIntentEditor session={session} plan={plan} now={referenceTime} venue={venue} initial={currentForm} priority={priority}
      text={sentence} onChangeText={setSentence} onCancel={closeDialog} onConfirm={(value) => {
        setUndoIntent(currentForm);
        fillForm(value);
        closeDialog();
      }} />;
  }

  const footer = conflict ? (
    <PlanAction tone="primary" disabled={busy} onPress={() => router.replace('/workout/active')}>{pendingSave ? '处理待保存的打卡' : '继续原训练'}</PlanAction>
  ) : preview ? (
    <PlanAction tone="primary" disabled={controlsDisabled || needsAcceptance || !preview.canApply} onPress={persistPreview}>
      {saving ? '正在保存…' : originalPreview ? '确认按原计划开练' : preview.kind === 'session' ? '应用本次并开练' : '另存计划'}
    </PlanAction>
  ) : !choicePage && (scope === 'template' || session) ? (
    <PlanAction tone="primary" disabled={expired || (scope === 'template' && templateChoice.expired)}
      onPress={() => previewLocally()}>{scope === 'session' ? '预览本次' : '预览本地方案'}</PlanAction>
  ) : null;
  const originalPlan = originalPreview ? preview?.basePlan : undefined;
  const originalSession = originalPlan?.sessions[originalPlan.currentSessionIndex];
  const originalNotice = originalPreview && preview?.sessions[0];
  const originalTooLong = !!originalNotice && todayMinutes !== undefined && originalNotice.originalSeconds > todayMinutes * 60;
  const pageTitle = originalPreview ? '原计划预览' : preview ? '训练方案预览' : choicePage ? '今日训练'
    : directSession && sessionName ? `只改本次 · ${sessionName}` : scope === 'session' ? '调整本次训练' : fromTemplate ? '按时间调整模板' : '生成训练计划';

  return (
    <Screen scroll layout="standard" scrollRef={scrollRef} style={{ marginBottom: keyboardInset }} contentStyle={styles.content}
      footer={footer ? <View style={[styles.footer, { backgroundColor: colors.page, borderColor: colors.divider,
        paddingHorizontal: width <= layout.compactWidth ? spacing.lg : spacing.page }]}>
        {conflict ? <PlanFeedback error message="已有训练草稿，请先继续原训练或处理待保存的打卡。" /> : null}
        {error ? <PlanFeedback error message={error} /> : null}
        {footer}
      </View> : null}>
      <View ref={heading} tabIndex={Platform.OS === 'web' ? -1 : undefined}>
        <PageHeader style={styles.heading} title={pageTitle} onBack={goBack} />
      </View>
      {!footer && error ? <PlanFeedback error message={error} /> : null}
      {!conflict && (expired ? <>
        <PlanFeedback error message={venueExpired ? '场地已修改或删除，请重新选择场地并预览。' : '短练预设或关联场地已变化，请重新选择或手动设置。'} />
        <PlanAction disabled={busy} onPress={useManualConditions}>改为手动设置</PlanAction>
      </> : outdated ? <PlanFeedback error message="原计划或可用条件已变化，请返回修改并重新预览。" /> : null)}
      {conflict ? null : originalPlan && originalSession && preview ? (
        <>
          <View style={styles.field}>
            <View style={styles.flex}>
              <Text style={[typography.supporting, { color: colors.textPrimary }]}>{shortPreset ? `${shortPreset.preset.name} · ` : ''}{venueTitle}</Text>
              <Text style={[typography.supporting, { color: colors.textSecondary }]}>{conditionSummary(preview)}</Text>
              {!!originalNotice && <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                预计约 {Math.ceil(originalNotice.originalSeconds / 60)} 分钟{todayMinutes !== undefined ? ` · 本次可用 ${todayMinutes} 分钟` : ''}
              </Text>}
            </View>
            <Pressable accessibilityRole="button" disabled={busy} onPress={returnToForm} style={styles.edit}>
              <Text style={[typography.supporting, { color: colors.actionPrimary }]}>返回今日选择</Text>
            </Pressable>
          </View>
          <PlanSessionOverview sessions={originalPlan.sessions} nextIndex={originalPlan.currentSessionIndex} visibleSessionIds={[originalSession.id]} />
          {originalTooLong ? <PlanFeedback error message="原计划超过本次可用时间，请改选短练或稍后再练。" /> : null}
          {!preview.canApply && !originalTooLong ? <>
            <PlanFeedback error message="原动作或器械尚不满足本次条件。请核对实际场地和器械，或选择短练。" />
            {originalNotice && originalNotice.omittedRows.map(({ slotId, label, reason }) => (
              <Text key={slotId} style={[typography.supporting, { color: colors.textSecondary }]}>{label} · {reason}</Text>
            ))}
            <PlanAction disabled={busy || expired} onPress={() => { returnToForm(); setChoicePage(false); setDialog('conditions'); }}>核对本次场地和器械</PlanAction>
          </> : null}
          {preview.canApply ? preview.sessions[0]?.rows.filter(({ notice }) => notice).map(({ slotId, exerciseId, notice }) => (
            <Text key={slotId} style={[typography.supporting, { color: colors.textSecondary }]}>{exerciseById.get(exerciseId)?.chineseName ?? '自建动作'} · {notice}</Text>
          )) : null}
          <PlanAction disabled={busy} onPress={() => { returnToForm(); openShortForm(todayMinutes); }}>改为短练</PlanAction>
        </>
      ) : preview ? (
        <>
          <View style={styles.field}>
            <View style={styles.flex}>
              <Text style={[typography.supporting, { color: colors.textPrimary }]}>{venueTitle}</Text>
              <Text style={[typography.supporting, { color: colors.textSecondary }]}>{conditionSummary(preview)}</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={returnToForm} style={styles.edit}>
              <Text style={[typography.supporting, { color: busy ? colors.textDisabled : colors.actionPrimary }]}>返回修改</Text>
            </Pressable>
          </View>
          {suggestion?.status === 'adopted' ? <View style={styles.field}>
            <Text accessibilityLiveRegion="polite" style={[typography.supporting, styles.flex, { color: colors.textPrimary }]}>
              已采用 {suggestion.count} 项建议 · 仅更新预览
            </Text>
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: controlsDisabled }} disabled={controlsDisabled}
              style={styles.edit} onPress={() => {
                manualChoices.current = suggestion.previous;
                setPreview(suggestion.base);
                setSuggestion({ ...suggestion, status: 'restored' });
                setAcceptedPreview(undefined);
                setError(null);
              }}>
              <Text style={[typography.supporting, { color: colors.actionPrimary }]}>撤销采用</Text>
            </Pressable>
          </View> : suggestion?.status === 'restored' ? <View style={styles.field}>
            <Text accessibilityLiveRegion="polite" style={[typography.supporting, styles.flex, { color: colors.textPrimary }]}>已恢复我的选择</Text>
            {suggestion.settings === aiSettings && suggestion.credentialRevision === request.credential.revision ? <Pressable accessibilityRole="button" disabled={controlsDisabled} style={styles.edit}
              onPress={() => setSuggestion({ ...suggestion, status: 'checking' })}>
              <Text style={[typography.supporting, { color: colors.actionPrimary }]}>查看 AI 建议</Text>
            </Pressable> : null}
          </View> : null}
          <TrainingShortStrategyChoice value={preview.strategy} disabled={controlsDisabled}
            onChange={(next) => { if (next !== preview.strategy) previewLocally(next, false); }} />
          {coverage ? <View accessibilityLiveRegion="polite" style={[styles.coverage, { backgroundColor: colors.surfaceInset }]}>
            <Text style={[typography.body, { color: colors.textPrimary }]}>
              想保留 {coverage.requested} 项 · 实际安排 {coverage.actual} 项
            </Text>
            {coverage.reasons.map((reason, index) => <Text key={index} style={[typography.supporting, { color: colors.textSecondary }]}>{reason}</Text>)}
            {!coverage.met && preview.canApply ? (needsAcceptance ? <>
              <Text style={[typography.supporting, { color: colors.textSecondary }]}>可改时间、器械或取舍，也可以接受当前项数。</Text>
              <PlanAction disabled={controlsDisabled} onPress={() => setAcceptedPreview(preview)}>{`接受保留 ${coverage.actual} 项`}</PlanAction>
            </> : <PlanFeedback message={`已接受保留 ${coverage.actual} 项。`} />) : null}
          </View> : null}
          <TrainingAdjustmentReview key={preview.strategy} preview={preview} disabled={controlsDisabled}
            now={preview.canApply && !expired && !outdated && !conflict ? referenceTime : undefined} onChoose={(slotId, exerciseId) => {
            const updated = chooseTrainingAdjustmentExercise(preview, slotId, exerciseId);
            if (updated === preview) return '该候选与当前条件不符，请选其他动作。';
            const previous = manualChoices.current;
            manualChoices.current = { source, choices: { ...(previous && previous.source === source ? previous.choices : {}), [slotId]: exerciseId } };
            setPreview(updated);
            setSuggestion(undefined);
            setError(null);
            return undefined;
          }} />
          {loading ? <PlanAction onPress={cancelPending}>取消 AI 调整</PlanAction>
            : preview.canApply && canUseAI && !expired && !outdated ? <PlanAction disabled={busy} icon={Sparkles} onPress={askAI}>请 AI 调整候选</PlanAction> : null}
          {fromTemplate ? <PlanAction disabled={busy} onPress={returnToTemplate}>返回原模板预览</PlanAction> : null}
        </>
      ) : choicePage && session && plan ? (
        <>
          <TodayTrainingDecision facts={todayTrainingFacts({ history, plan, session, now: referenceTime, activeWorkout, pendingSave })}
            availableMinutes={todayMinutes} onChooseOriginal={openOriginalPreview} onChooseShort={openShortForm}
            onChooseLater={() => { if (!savingRef.current) router.dismissTo('/'); }} />
          <SurfaceGroup>
            <SimpleMenuRow icon={ListRestart} label="调整下一练" onPress={() => openPlanManagement('next')} />
            <SimpleMenuRow icon={Pencil} label="编辑原计划" onPress={() => openPlanManagement('edit')} last />
          </SurfaceGroup>
        </>
      ) : (
        <>
          {!directSession && !fromTemplate && (session || scope === 'session') ? (
            <View style={styles.choices}>
              {session ? (
                <AdjustmentChoice role="radio" checked={scope === 'session'} onPress={() => { setScope('session'); setError(null); }}>本次训练</AdjustmentChoice>
              ) : null}
              <AdjustmentChoice role="radio" checked={scope === 'template'} onPress={() => { setScope('template'); setError(null); }}>从模板建计划</AdjustmentChoice>
            </View>
          ) : null}
          {scope === 'session' && !session ? (
            <PlanFeedback error message="当前计划的下一练不可用，请返回并重新选择训练。" />
          ) : (
            <>
              {scope === 'session' ? (
                <View style={styles.field}>
                  <Text style={[typography.supporting, styles.flex, { color: colors.textSecondary }]}>
                    {directSession ? '不改原计划和训练偏好' : `${plan?.name} · ${sessionName}`}{session?.isDeload ? ' · 减量' : ''}
                  </Text>
                  <Pressable ref={sentenceTrigger} accessibilityRole="button" accessibilityState={{ disabled: expired || conflict }} disabled={expired || conflict}
                    onPress={() => { Keyboard.dismiss(); setDialog('intent'); }} style={[styles.sentence, { backgroundColor: colors.surfaceInset }]}>
                    <Text style={[typography.body, { color: expired || conflict ? colors.textDisabled : colors.actionPrimary }]}>用一句话</Text>
                  </Pressable>
                </View>
              ) : (
                <View style={styles.section}>
                  <Pressable accessibilityRole="button" accessibilityState={{ expanded: choosingTemplate }} aria-expanded={choosingTemplate}
                    accessibilityLabel={`选择本地模板，当前是${template.name}`}
                    onPress={() => setChoosingTemplate(!choosingTemplate)}
                    style={[styles.templateButton, { backgroundColor: colors.surfaceRaised }]}>
                    <View style={styles.flex}>
                      <Text style={[typography.supporting, { color: colors.textSecondary }]}>本地模板</Text>
                      <Text style={[typography.body, { color: colors.textPrimary }]}>{template.name}</Text>
                    </View>
                    {choosingTemplate ? <ChevronUp color={colors.actionPrimary} size={18} /> : <ChevronDown color={colors.actionPrimary} size={18} />}
                  </Pressable>
                  {choosingTemplate ? (
                    <View style={styles.choices}>
                      {PLAN_TEMPLATES.map((item) => (
                        <AdjustmentChoice key={item.id} role="radio" checked={item.id === template.id} onPress={() => chooseTemplate(item)}>{item.name}</AdjustmentChoice>
                      ))}
                    </View>
                  ) : null}
                  {handoff ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                    沿用模板预览的动作{lockCount ? `，已锁定 ${lockCount} 项` : ''}。
                  </Text> : null}
                  {templateChoice.reset ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>已清除上一个模板的手选和锁定。</Text> : null}
                  {templateChoice.expired ? <>
                    <PlanFeedback error message="原模板的本次手选和锁定已失效。请返回模板预览重开，或从当前模板重新估算。" />
                    <PlanAction onPress={returnToTemplate}>返回原模板预览</PlanAction>
                    <PlanAction onPress={() => chooseTemplate(template)}>从当前模板重新估算</PlanAction>
                  </> : null}
                </View>
              )}
              {decisionEntry && <Pressable accessibilityRole="button" onPress={() => { setChoicePage(true); setError(null); showTop(); }} style={styles.edit}>
                <Text style={[typography.supporting, { color: colors.actionPrimary }]}>返回今日选择</Text>
              </Pressable>}
              {scope === 'session' && (undoIntent || keepCount) ? <View style={styles.field}>
                <Text accessibilityLiveRegion="polite" style={[typography.supporting, styles.flex, { color: colors.textPrimary }]}>
                  {undoIntent ? '已填入本次' : '本次'}{keepCount ? ` · 想保留 ${keepCount} 项` : ''}
                </Text>
                <Pressable accessibilityRole="button" style={styles.edit} onPress={() => {
                  if (undoIntent) { fillForm(undoIntent); setUndoIntent(undefined); }
                  else setKeepCount(undefined);
                }}>
                  <Text style={[typography.supporting, { color: colors.actionPrimary }]}>{undoIntent ? '撤销填入' : '取消项数要求'}</Text>
                </Pressable>
              </View> : null}
              <SurfaceGroup style={styles.timeGroup}>
                <Text style={[typography.section, { color: colors.textPrimary }]}>{scope === 'session' ? '本次可用时间' : '每练可用时间'}</Text>
                <View style={styles.field}>
                  {quickMinutes.map((minutes) => <AdjustmentChoice compact key={minutes} role="radio"
                    accessibilityLabel={`${minutes} 分钟`} checked={!customTime && minutesText === minutes} onPress={() => {
                      Keyboard.dismiss(); setShortPreset(undefined); setUndoIntent(undefined); setCustomTime(false);
                      setMinutesText(minutes); setTodayMinutes(Number(minutes)); setTimeError(false); setError(null);
                    }}>
                    {`${minutes} 分钟`}
                  </AdjustmentChoice>)}
                  <AdjustmentChoice compact role="radio" checked={customTime} onPress={() => {
                    setCustomTime(true);
                    requestAnimationFrame(() => minutesInput.current?.focus());
                  }}>自填</AdjustmentChoice>
                </View>
                {customTime ? <View style={styles.field}>
                  <TextInput ref={minutesInput} accessibilityLabel="可用时间（分钟）" inputMode="numeric" keyboardAppearance={scheme}
                    onSubmitEditing={() => { if (!conflict) previewLocally(); }} selectTextOnFocus
                    placeholder="1–240" placeholderTextColor={colors.textTertiary} value={minutesText}
                    onBlur={() => setMinutesFocused(false)} onFocus={() => setMinutesFocused(true)}
                    selectionColor={colors.actionPrimary} onChangeText={(value) => {
                      setShortPreset(undefined); setUndoIntent(undefined); setMinutesText(value);
                      setTodayMinutes(trainingMinutes(value) || undefined); setTimeError(false); setError(null);
                    }}
                    style={[styles.input, { backgroundColor: colors.surfaceRaised,
                      borderColor: timeError ? colors.danger : minutesFocused ? colors.focusRing : colors.controlBorder, color: colors.textPrimary }]} />
                  <Text style={[typography.body, { color: colors.textSecondary }]}>分钟</Text>
                </View> : null}
                {timeError ? <PlanFeedback error message="请填写 1–240 的整数分钟。" /> : null}
              </SurfaceGroup>
              <SurfaceGroup>
                <Pressable ref={venueTrigger} accessibilityRole="button" accessibilityLabel={`选择场地，当前${venueTitle}`}
                  onPress={() => { Keyboard.dismiss(); setDialog('venue'); }} style={styles.templateButton}>
                  <View style={styles.flex}>
                    <Text style={[typography.body, { color: colors.textPrimary }]}>选择场地</Text>
                    <Text style={[typography.supporting, { color: colors.textSecondary }]}>{venueTitle}</Text>
                  </View>
                  <ChevronRight color={colors.textTertiary} size={18} accessible={false} />
                </Pressable>
                <Pressable ref={conditionsTrigger} accessibilityRole="button"
                  onPress={() => { Keyboard.dismiss(); setDialog('conditions'); }}
                  style={[styles.templateButton, styles.divided, { borderColor: colors.divider }]}>
                  <View style={styles.flex}>
                    <Text style={[typography.body, { color: colors.textPrimary }]}>{scope === 'session' ? '器械与锁定' : '可用器械'}</Text>
                    <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                      {conditionSummary(conditions)}{lockCount ? ` · 锁定 ${lockCount} 项` : ''}
                    </Text>
                  </View>
                  <ChevronRight color={colors.textTertiary} size={18} accessible={false} />
                </Pressable>
              </SurfaceGroup>
              {changes.length ? <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.actionPrimary }]}>
                {changes.join(' · ')}
              </Text> : null}
              {scope === 'session' && <TrainingShortPresetPanel minutesText={minutesText} strategy={strategy} conditions={conditions}
                venue={venue} lockedCount={lockedRowIds.length} disabled={busy || conflict} onUse={useShortPreset} />}
            </>
          )}
        </>
      )}
      {!conflict && dialog === 'venue' ? <TrainingVenueDialog priority={priority} onClose={closeDialog} selection={{
        venue, conditions, minutes: minutesText, changed: timeChanged || changes.length > 0, onSelect: selectVenue,
      }} /> : null}
      {!conflict && dialog === 'conditions' ? <TrainingConditionsEditor initial={conditions} baseline={venue ?? preference} priority={priority}
        now={referenceTime} plan={plan}
        session={scope === 'session' ? session : undefined} lockedRowIds={lockedRowIds} onClose={closeDialog}
        onSave={(next, locked) => {
          setShortPreset(undefined); setUndoIntent(undefined); setConditions(next); setLockedRowIds(locked); setError(null); closeDialog();
        }} /> : null}
      {!conflict && request.review ? (
        <AIConsentModal {...request.review} onAccept={handleConfirmSend} onDecline={request.cancel} />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { marginBottom: 0 },
  content: { gap: spacing.md },
  footer: { width: '100%', maxWidth: layout.contentWidth, alignSelf: 'center', gap: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: spacing.sm },
  section: { gap: spacing.sm },
  timeGroup: { gap: spacing.sm, padding: spacing.lg },
  flex: { flex: 1, minWidth: 0 },
  field: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  edit: { minHeight: touchTargets.minimum, justifyContent: 'center', paddingHorizontal: spacing.xs },
  sentence: { minHeight: touchTargets.minimum, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radii.control },
  coverage: { gap: spacing.sm, padding: spacing.md, borderRadius: radii.control },
  templateButton: { minHeight: layout.menuRowHeight, flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderRadius: radii.panel },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, borderRadius: 0 },
  input: { ...typography.body, flex: 1, minHeight: touchTargets.android, borderRadius: radii.control, borderWidth: 1, paddingHorizontal: spacing.md },
});
