import { useFocusEffect } from 'expo-router';
import { Sparkles } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Keyboard, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { AIConsentModal } from '@/components/ai/AIConsentModal';
import { AdjustmentChoice, TrainingConditionsEditor } from '@/components/ai/TrainingConditionFields';
import { TrainingShortStrategyChoice } from '@/components/ai/TrainingShortStrategyChoice';
import { PageHeader } from '@/components/PageHeader';
import { PlanAction, PlanFeedback } from '@/components/plans/PlanPage';
import { Screen } from '@/components/Screen';
import { useWorkoutKeyboardInset } from '@/components/training/use-workout-position';
import { conditionSummary, locationLabels, trainingMinutes } from '@/components/training/workout-condition-display';
import { currentAISettings, useActiveAISettings } from '@/hooks/use-ai-credential';
import { useAIRequestPreview } from '@/hooks/use-ai-request-preview';
import type { ExerciseFacility } from '@/services/exercise-facility-service';
import {
  mergeTrainingAdjustmentIntent, parseTrainingAdjustmentIntent, TRAINING_INTENT_MAX_LENGTH, trainingIntentChanges,
  type TrainingIntentChange, type TrainingIntentField, type TrainingIntentForm, type TrainingIntentIssue,
} from '@/services/training-adjustment-intent';
import { isTrainingVenueCurrent, useTrainingVenueStore, type TrainingVenue } from '@/stores/training-venue-store';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { AISettings } from '@/types/ai';
import type { PlanSession, TrainingPlan } from '@/types/training';

const { radii, spacing, typography, touchTargets } = appearanceTokens;

interface Review {
  value: TrainingIntentForm;
  changes: readonly TrainingIntentChange[];
  issues: readonly TrainingIntentIssue[];
  authorized?: { settings: AISettings; revision: number };
}

function restoreField(value: TrainingIntentForm, base: TrainingIntentForm, field: TrainingIntentField): TrainingIntentForm {
  switch (field) {
    case 'minutes': return { ...value, minutesText: base.minutesText };
    case 'strategy': return { ...value, strategy: base.strategy };
    case 'locks': return { ...value, lockedRowIds: base.lockedRowIds };
    case 'equipment':
    case 'facilities': return { ...value, conditions: { ...value.conditions, [field]: base.conditions[field] } };
    case 'keepCount': {
      const next = { ...value };
      if (base.keepCount === undefined) delete next.keepCount;
      else next.keepCount = base.keepCount;
      return next;
    }
  }
}

export function TrainingIntentEditor({ plan, session, now, venue, initial, priority, text, onChangeText, onCancel, onConfirm }: {
  plan: TrainingPlan;
  session: PlanSession;
  now: string;
  venue: TrainingVenue | null;
  initial: TrainingIntentForm;
  priority: readonly ExerciseFacility[];
  text: string;
  onChangeText: (next: string) => void;
  onCancel: () => void;
  onConfirm: (next: TrainingIntentForm) => void;
}) {
  const { theme: { colors, scheme } } = useAppearance();
  const keyboardInset = useWorkoutKeyboardInset();
  const [base] = useState(initial);
  const [originalSession] = useState(session);
  const [review, setReview] = useState<Review>();
  const [editing, setEditing] = useState(false);
  const [showConditions, setShowConditions] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<TextInput>(null);
  const heading = useRef<View>(null);
  const revision = useRef(0);
  const request = useAIRequestPreview(setError);
  const { cancelPending, loading } = request;
  const ai = useActiveAISettings();
  const conflict = useUserStore((state) => !!state.activeWorkout || !!state.pendingWorkoutSave);
  const load = useTrainingVenueStore((state) => state.load);
  const venueExpired = useTrainingVenueStore((state) => !!venue && (state.editing === venue || !state.venues.includes(venue)));
  const stale = session !== originalSession || conflict || venueExpired;
  const revoked = !!review?.authorized && (review.authorized.settings !== ai || review.authorized.revision !== request.credential.revision);
  const tooLong = text.length > TRAINING_INTENT_MAX_LENGTH;
  const invalidTime = !!review && !!review.value.minutesText.trim() && !trainingMinutes(review.value.minutesText);
  const reviewing = !!review;

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const frame = requestAnimationFrame(() => heading.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [reviewing, editing]);

  const cancel = useCallback(() => {
    revision.current += 1;
    cancelPending();
    Keyboard.dismiss();
    onCancel();
  }, [cancelPending, onCancel]);

  useFocusEffect(useCallback(() => {
    const handler = BackHandler.addEventListener('hardwareBackPress', () => {
      if (loading) cancelPending();
      else if (editing) setEditing(false);
      else if (review) setReview(undefined);
      else cancel();
      return true;
    });
    return () => handler.remove();
  }, [cancel, cancelPending, editing, loading, review]));

  const identify = (useAI: boolean) => {
    Keyboard.dismiss();
    setError(null);
    if (stale || loading) return;
    if (tooLong || !text.trim()) {
      if (!text.trim()) setError('先写下今天有什么变化。');
      input.current?.focus();
      return;
    }
    if (useAI) {
      const id = ++revision.current;
      request.open({ scenario: 'plan', intent: {
        text, session, ...(venue ? { venue } : {}),
        isCurrent: () => revision.current === id && (!venue || isTrainingVenueCurrent(venue)),
      } });
      return;
    }
    const { intent, unresolved } = parseTrainingAdjustmentIntent(text, session.exercises.length);
    const value = mergeTrainingAdjustmentIntent(base, intent, session);
    setReview({ value, changes: value.changes, issues: unresolved });
  };

  const confirmSend = async () => {
    if (stale) { cancelPending(); return; }
    const id = revision.current;
    const response = await request.confirm();
    if (id !== revision.current || response?.result.scenario !== 'plan' || response.result.mode !== 'intent') return;
    const value = mergeTrainingAdjustmentIntent(base, response.result.intent, session);
    setReview({ value, changes: value.changes, issues: [], authorized: { settings: currentAISettings(), revision: response.credentialRevision } });
  };

  const replace = (value: TrainingIntentForm, resolved?: TrainingIntentIssue) => {
    if (!review) return;
    const edited = editing ? trainingIntentChanges(review.value, value, session).map(({ field }) => field) : [];
    setReview({ ...review, value, changes: trainingIntentChanges(base, value, session),
      issues: review.issues.filter((item) => item !== resolved && !(item.field && edited.includes(item.field))) });
  };
  const rewrite = () => {
    setReview(undefined);
    setEditing(false);
    setError(null);
    requestAnimationFrame(() => input.current?.focus());
  };
  const manual = () => {
    if (!review) setReview({ value: base, changes: [], issues: [] });
    Keyboard.dismiss();
    setError(null);
    setEditing(true);
  };
  const accept = () => {
    if (!review || review.issues.length || stale || revoked || invalidTime || (venue && !isTrainingVenueCurrent(venue))) return;
    Keyboard.dismiss();
    onConfirm(review.value);
  };
  const title = editing ? '手动修改' : review ? '核对本次条件' : '用一句话';
  const footer = loading ? <PlanAction onPress={cancelPending}>取消 AI 识别</PlanAction>
    : stale ? <PlanAction onPress={cancel}>返回本次设置</PlanAction>
    : revoked ? <PlanAction onPress={rewrite}>重新识别</PlanAction>
    : editing ? <PlanAction tone="primary" disabled={invalidTime} onPress={() => { Keyboard.dismiss(); setEditing(false); }}>返回核对</PlanAction>
    : review ? <PlanAction tone="primary" disabled={!!review.issues.length || invalidTime} onPress={accept}>确认填入本次</PlanAction>
    : <PlanAction tone="primary" disabled={tooLong} onPress={() => identify(false)}>识别条件</PlanAction>;
  const inputStyle = [styles.input, { backgroundColor: colors.surfaceRaised, color: colors.textPrimary, borderColor: colors.controlBorder }];
  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen key={title} scroll style={{ marginBottom: keyboardInset }} contentStyle={styles.content}
        footer={<View style={[styles.footer, { borderColor: colors.divider }]}>
          <View style={styles.cancel}><PlanAction onPress={cancel}>取消</PlanAction></View>
          <View style={styles.flex}>{footer}</View>
        </View>}>
        <View ref={heading} tabIndex={Platform.OS === 'web' ? -1 : undefined}>
          <PageHeader title={title} style={styles.heading} onBack={editing ? () => setEditing(false) : review ? rewrite : cancel} />
        </View>
        {stale ? <PlanFeedback error message="当前练次、草稿或场地已变化，请返回重新选择。" />
          : revoked ? <PlanFeedback error message="AI 设置或授权已变化，请重新识别。" /> : null}
        {!review ? <>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>
            只改本次 · {venue?.name ?? '沿用训练偏好'}。没提到的条件保持原值。
          </Text>
          <View style={styles.group}>
            <Text style={[typography.body, { color: colors.textPrimary }]}>本次变化</Text>
            <TextInput ref={input} multiline keyboardAppearance={scheme} accessibilityLabel="本次变化" value={text}
              placeholder="只有十五分钟，三项都留，今天没凳子" placeholderTextColor={colors.textTertiary}
              onChangeText={(value) => {
                revision.current += 1;
                cancelPending();
                setError(null);
                onChangeText(value);
              }} style={[...inputStyle, styles.sentence, tooLong && { borderColor: colors.danger }]} />
            {tooLong ? <PlanFeedback error message={`最多 ${TRAINING_INTENT_MAX_LENGTH} 字，请缩短后再识别。不会截断发送。`} />
              : <Text style={[typography.supporting, { color: colors.textSecondary }]}>默认在本机识别 · {text.length}/{TRAINING_INTENT_MAX_LENGTH} 字</Text>}
          </View>
          {error ? <PlanFeedback error message={error} /> : null}
          {loading ? <Text accessibilityLiveRegion="polite" style={[typography.body, { color: colors.textPrimary }]}>正在识别，改写将取消本次请求…</Text>
            : <>
              <PlanAction icon={Sparkles} disabled={stale || tooLong} onPress={() => identify(true)}>请 AI 帮我识别</PlanAction>
              <Text style={[typography.supporting, { color: colors.textSecondary }]}>发送前逐次核对。请省略地点名称，用「第一项」等序号代替私人动作名。</Text>
              <PlanAction disabled={stale} onPress={manual}>手动修改</PlanAction>
            </>}
        </> : editing ? <>
          <View style={styles.group}>
            <Text style={[typography.body, { color: colors.textPrimary }]}>可用时间（分钟）</Text>
            <TextInput inputMode="numeric" keyboardAppearance={scheme} accessibilityLabel="可用时间（分钟）" value={review.value.minutesText}
              onChangeText={(value) => replace({ ...review.value, minutesText: value })} style={inputStyle} />
            {invalidTime ? <PlanFeedback error message="请填写 1–240 的整数分钟。" /> : null}
          </View>
          <TrainingShortStrategyChoice value={review.value.strategy} onChange={(strategy) => replace({ ...review.value, strategy })} />
          <View style={styles.group}>
            <Text style={[typography.body, { color: colors.textPrimary }]}>想保留几项</Text>
            <View style={styles.choices}>
              <AdjustmentChoice role="radio" checked={!review.value.keepCount} onPress={() => {
                const next = { ...review.value };
                delete next.keepCount;
                replace(next);
              }}>不指定</AdjustmentChoice>
              {session.exercises.map(({ id }, index) => <AdjustmentChoice key={id} role="radio" checked={review.value.keepCount === index + 1}
                onPress={() => replace({ ...review.value, keepCount: index + 1 })}>{`${index + 1} 项`}</AdjustmentChoice>)}
            </View>
          </View>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>
            {conditionSummary(review.value.conditions)} · 锁定 {review.value.lockedRowIds.length} 项
          </Text>
          <PlanAction onPress={() => setShowConditions(true)}>器械与锁定</PlanAction>
          {showConditions ? <TrainingConditionsEditor initial={review.value.conditions} baseline={base.conditions} priority={priority}
            plan={plan} now={now}
            lockedRowIds={[...review.value.lockedRowIds]} session={session} onClose={() => setShowConditions(false)}
            onSave={(conditions, lockedRowIds) => { replace({ ...review.value, conditions, lockedRowIds }); setShowConditions(false); }} /> : null}
        </> : <>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>
            {review.authorized ? 'AI 识别' : '本次修改'} · 确认后填入表单，预览后再开练。
          </Text>
          {text ? <Text style={[typography.body, { color: colors.textPrimary }]}>{text}</Text> : null}
          {review.issues.map((issue, index) => <View key={index} style={[styles.issue, { backgroundColor: colors.surfaceInset }]}>
            <Text style={[typography.body, { color: colors.textPrimary }]}>待选择 · {issue.phrase}</Text>
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>{issue.reason}</Text>
            <View style={styles.choices}>
              {issue.minutes?.map((time) => <AdjustmentChoice key={time} role="radio" checked={false}
                onPress={() => replace({ ...review.value, minutesText: String(time) }, issue)}>{`${time} 分钟`}</AdjustmentChoice>)}
              <Pressable accessibilityRole="button" style={styles.undo} onPress={() => replace(review.value, issue)}>
                <Text style={[typography.supporting, { color: colors.actionPrimary }]}>忽略这句</Text>
              </Pressable>
            </View>
          </View>)}
          {review.changes.length ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>原值 → 本次条件</Text> : null}
          {review.changes.map(({ field, label, before, after }) => <View key={field} style={[styles.item, { borderColor: colors.divider }]}>
            <View style={styles.flex}>
              <Text style={[typography.supporting, { color: colors.textSecondary }]}>{label}</Text>
              <Text style={[typography.body, { color: colors.textPrimary }]}>{before} → <Text style={{ color: colors.actionPrimary }}>{after}</Text></Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel={`撤销${label}`} style={styles.undo}
              onPress={() => replace(restoreField(review.value, base, field))}>
              <Text style={[typography.supporting, { color: colors.actionPrimary }]}>撤销</Text>
            </Pressable>
          </View>)}
          {review.value.conditions.location !== base.conditions.location ?
            <Text style={[typography.body, { color: colors.textPrimary }]}>场地类型 · {locationLabels[base.conditions.location]} → {locationLabels[review.value.conditions.location]}</Text>
            : !review.changes.length && !review.issues.length ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>与原手选一致，可继续手动修改。</Text> : null}
          {review.value.keepCount ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>
            保留项数不锁定动作或组数。实际能安排几项，以预览为准。
          </Text> : null}
          {invalidTime ? <PlanFeedback error message="请手动修正可用时间。" /> : null}
          <View style={styles.item}>
            <View style={styles.flex}><PlanAction onPress={manual}>手动修改</PlanAction></View>
            <View style={styles.flex}><PlanAction onPress={rewrite}>改写短句</PlanAction></View>
          </View>
        </>}
      </Screen>
      {request.review ? <AIConsentModal {...request.review} onAccept={confirmSend} onDecline={request.cancel} /> : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  heading: { marginBottom: 0 },
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', paddingTop: spacing.sm, paddingHorizontal: spacing.lg, gap: spacing.md },
  footer: { width: '100%', maxWidth: 640, alignSelf: 'center', flexDirection: 'row', gap: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth,
    paddingVertical: spacing.sm, paddingHorizontal: spacing.lg },
  cancel: { width: 86 },
  item: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.sm },
  choices: { flexDirection: 'row', gap: spacing.xs, flexWrap: 'wrap' },
  group: { gap: spacing.sm },
  issue: { gap: spacing.sm, padding: spacing.md, borderRadius: radii.control },
  input: { ...typography.body, borderWidth: 1, borderRadius: radii.control, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, minHeight: touchTargets.android },
  sentence: { minHeight: 88, maxHeight: 150, textAlignVertical: 'top' },
  undo: { minHeight: touchTargets.minimum, minWidth: touchTargets.minimum, alignItems: 'center', justifyContent: 'center' },
});
