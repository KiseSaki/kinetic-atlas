import { Bot, Sparkles, X } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { AIConsentModal } from '@/components/ai/AIConsentModal';
import { currentAISettings, useActiveAISettings } from '@/hooks/use-ai-credential';
import { useAIRequestPreview } from '@/hooks/use-ai-request-preview';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { buildAIContext, isAIScenarioAuthorized } from '@/services/ai-service';
import type { WorkoutExerciseReference } from '@/services/training-cycle-service';
import {
  isWorkoutAssistantReplyCurrent, localWorkoutAssistant, previewWorkoutAssistant, type WorkoutAssistantScope,
} from '@/services/workout-assistant-service';
import { draftWorkoutTargetBasis, type WorkoutTargetAssessment } from '@/services/workout-target-service';
import { selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import { selectWorkoutTargetRule, useWorkoutTargetRules, workoutTargetRuleSource } from '@/stores/workout-target-rules';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutDraft, WorkoutDraftExercise, WorkoutLog } from '@/types/training';
import { conditionSummary } from './workout-condition-display';
import { WorkoutReferenceLink, workoutSourceLabel, workoutSummaryText } from './WorkoutReferenceLink';
import { TargetEvidence } from './WorkoutTargetReference';

const { radii, spacing, touchTargets, typography } = appearanceTokens;

export function WorkoutAssistantPanel({ draft, exercise, recent, logs, now, hasTrial, onClose, onReplace, onHistory, onTeaching }: {
  draft: WorkoutDraft;
  exercise: WorkoutDraftExercise;
  recent: WorkoutExerciseReference | undefined;
  logs: readonly WorkoutLog[];
  now: string;
  hasTrial?: boolean;
  onClose: () => void;
  onReplace: (() => void) | undefined;
  onHistory: () => void;
  onTeaching: (() => void) | undefined;
}) {
  const { theme: { colors } } = useAppearance();
  const catalog = useExerciseCatalog();
  const profile = useUserStore((state) => state.profile);
  const settings = useActiveAISettings();
  const plans = useUserStore((state) => state.plans);
  const basis = hasTrial ? undefined : workoutTargetRuleSource(plans, draftWorkoutTargetBasis(draft, exercise, ''));
  const rule = useWorkoutTargetRules((state) => selectWorkoutTargetRule(state, basis));
  const [question, setQuestion] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [reply, setReply] = useState<{ scope: WorkoutAssistantScope; text: string; revision: number; settings: typeof settings } | null>(null);
  const [previewScope, setPreviewScope] = useState<WorkoutAssistantScope | null>(null);
  const latest = useRef<WorkoutAssistantScope | null>(null);
  const [reviewed, setReviewed] = useState<WorkoutTargetAssessment>();
  const { byLog } = useUserStore(selectWorkoutLogHistory);
  const request = useAIRequestPreview((message) => {
    if (message) latest.current = null;
    setError(message);
  });
  const { cancelPending } = request;
  const reset = useCallback((message: string | null = null) => {
    // 先作废这次提问，再取消请求。即使改回原文，迟到结果也不能重新匹配。
    latest.current = null;
    cancelPending();
    setPreviewScope(null);
    setReply(null);
    setError(message);
  }, [cancelPending]);
  useEffect(() => useUserStore.subscribe((state, previous) => {
    const scope = latest.current;
    if (!scope) return;
    // 约定只在本机判断变化，不并入模型上下文。
    if (state.workoutTrial !== previous.workoutTrial && (hasTrial || (exercise.planExerciseId
      && state.workoutTrial?.source.planExerciseId === exercise.planExerciseId))) {
      reset('本组约定已变化，请重新核对问题。');
    } else if (state.activeWorkout !== previous.activeWorkout
      && !isWorkoutAssistantReplyCurrent(scope, scope, state.activeWorkout)) {
      reset('当前动作或已确认组已变化，请重新预览。');
    }
  }), [exercise.planExerciseId, hasTrial, reset]);
  const local = useMemo(() => localWorkoutAssistant(draft, exercise, profile, recent, logs, rule, catalog, { now, reviewed, byLog }),
    [draft, exercise, profile, recent, logs, rule, catalog, now, reviewed, byLog]);
  const assessment = rule?.enabled ? local.targetAssessment : undefined;
  const canAsk = settings.enabled && request.credential.available;
  const authorized = isAIScenarioAuthorized(settings, 'chat');
  const visibleReply = reply && authorized && reply.revision === request.credential.revision && reply.settings === settings
    && isWorkoutAssistantReplyCurrent(reply.scope, previewScope, draft) ? reply.text : undefined;
  const comparable = local.comparable?.values;
  const comparableText = comparable ? [
    comparable.weightKg === undefined ? '' : `${comparable.weightKg} kg`,
    comparable.reps === undefined ? '' : `${comparable.reps} 次`,
    comparable.durationSeconds === undefined ? '' : `${comparable.durationSeconds} 秒`,
  ].filter(Boolean).join(' · ') : undefined;
  const labels = [
    { name: local.technique?.label ?? '动作提示',
      value: [local.technique?.text, local.notice].filter(Boolean).join('\n') || '暂无可直接引用的教学提示。' },
    { name: '上次表现', value: recent?.summary ? workoutSummaryText(recent) : local.last ?? '暂无同动作实际逐组记录。' },
    { name: local.reference ? '下一组参考' : '上次同组型实做', value: local.reference
      ? `${local.reference.weightKg} kg × ${local.reference.reps} 次 · 已启用的本地规则`
      : comparableText && local.comparable ? `${comparableText} · ${workoutSourceLabel(local.comparable)}`
        : '暂无同组型可比参考。' },
    { name: '本地替代', value: local.alternatives.length
      ? local.alternatives.map(({ exercise: item, reason }) => `${item.chineseName} · ${reason}`).join('\n') : '当前条件下暂无合格替代。' },
  ];
  const openPreview = () => {
    if (!canAsk || !question.trim() || request.loading || request.review) return;
    reset();
    const active = useUserStore.getState().activeWorkout;
    const scope = active?.id === draft.id ? previewWorkoutAssistant(active, exercise.exerciseInstanceId) : null;
    if (!scope) { setError('当前训练已变化，请重新打开动作助手。'); return; }
    Keyboard.dismiss();
    latest.current = scope;
    setPreviewScope(scope);
    request.open({ scenario: 'chat', context: buildAIContext(profile, null, [], []), message: question, workoutAssistant: scope });
  };
  const send = async () => {
    if (!previewScope || latest.current !== previewScope) return;
    const response = await request.confirm();
    const state = useUserStore.getState();
    if (response?.result.scenario !== 'chat' || !isWorkoutAssistantReplyCurrent(previewScope, latest.current, state.activeWorkout)) return;
    setReply({ scope: previewScope, text: response.result.text, revision: response.credentialRevision, settings: currentAISettings() });
  };

  return (
    <View style={[styles.panel, { backgroundColor: colors.surfaceInset }]}>
      <View style={styles.header}>
        <Bot size={18} color={colors.actionPrimary} />
        <Text accessibilityRole="header" style={[typography.section, styles.body, { color: colors.textPrimary }]}>训练助手</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭训练助手" style={styles.control} onPress={() => {
          reset();
          onClose();
        }}><X size={20} color={colors.textSecondary} /></Pressable>
      </View>
      {draft.conditions ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>本次条件 · {conditionSummary(draft.conditions)}</Text> : null}
      {labels.map(({ name, value }) => (
        <View key={name} style={styles.value}>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>{name}</Text>
          <Text style={[typography.body, { color: colors.textPrimary }]}>{value}</Text>
        </View>
      ))}
      {assessment && <View style={styles.value}>
        <TargetEvidence assessment={assessment} />
        {assessment.status === 'review' && <Pressable accessibilityRole="button" style={styles.control} onPress={() => setReviewed(assessment)}>
          <Text style={[typography.supporting, { color: colors.actionPrimary }]}>核对后查看参考</Text>
        </Pressable>}
      </View>}
      <View style={styles.links}>
        {recent ? <WorkoutReferenceLink name={exercise.chineseNameSnapshot} reference={recent} title="查看上次记录"
          source={local.comparable ?? undefined} /> : null}
        {onTeaching && <Pressable accessibilityRole="button" onPress={onTeaching} style={styles.control}>
          <Text style={[typography.supporting, { color: colors.actionPrimary }]}>打开教学</Text>
        </Pressable>}
        <Pressable accessibilityRole="button" onPress={onHistory} style={styles.control}>
          <Text style={[typography.supporting, { color: colors.actionPrimary }]}>查看历史</Text>
        </Pressable>
        {onReplace && <Pressable accessibilityRole="button" onPress={onReplace} style={styles.control}>
          <Text style={[typography.supporting, { color: colors.actionPrimary }]}>选择本次替换</Text>
        </Pressable>}
      </View>
      {canAsk ? (
        <View style={styles.value}>
          <TextInput accessibilityLabel="关于当前动作的问题" placeholder="问当前动作…" maxLength={500}
            value={question} onChangeText={(text) => { reset(); setQuestion(text); }} placeholderTextColor={colors.textSecondary}
            accessibilityHint={request.loading ? '修改问题会取消本次请求' : '编辑后可预览发送内容'}
            style={[typography.body, styles.input, { color: colors.textPrimary, borderColor: colors.controlBorder, backgroundColor: colors.surfaceRaised }]} />
          <View style={styles.links}>
            {request.loading ? <>
              <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.textSecondary }]}>正在等待 AI，可继续训练。改题会取消本次请求。</Text>
              <Pressable accessibilityRole="button" onPress={() => reset()} style={styles.control}>
                <Text style={[typography.supporting, { color: colors.actionPrimary }]}>取消 AI 请求</Text>
              </Pressable>
            </> : <Pressable accessibilityRole="button" disabled={!question.trim()} onPress={openPreview} style={styles.control}>
              <Sparkles size={17} color={question.trim() ? colors.actionPrimary : colors.textDisabled} />
              <Text style={[typography.supporting, { color: question.trim() ? colors.actionPrimary : colors.textDisabled }]}>预览发给 AI</Text>
            </Pressable>}
          </View>
        </View>
      ) : <Text style={[typography.supporting, { color: colors.textSecondary }]}>本地提示可直接查看。启用 AI 后可另行提问。</Text>}
      {error ? <Text accessibilityRole="alert" style={[typography.supporting, { color: colors.danger }]}>{error}</Text> : null}
      {visibleReply ? <View style={styles.value}>
        <Text accessibilityRole="header" style={[typography.supporting, { color: colors.textSecondary }]}>AI 建议</Text>
        <Text accessibilityLiveRegion="polite" style={[typography.body, { color: colors.textPrimary }]}>{visibleReply}</Text>
      </View> : null}
      {request.review && <AIConsentModal scenario="chat" request={request.review.request}
        onAccept={() => void send()} onDecline={() => reset()} />}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { borderRadius: radii.control, padding: spacing.md, gap: spacing.sm },
  header: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center' },
  body: { flex: 1, minWidth: 0 },
  value: { gap: spacing.xs },
  links: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.md },
  control: { alignItems: 'center', flexDirection: 'row', gap: spacing.xs, minHeight: touchTargets.minimum, minWidth: touchTargets.minimum },
  input: { minHeight: touchTargets.minimum, borderWidth: 1, borderRadius: radii.control, paddingHorizontal: spacing.md },
});
