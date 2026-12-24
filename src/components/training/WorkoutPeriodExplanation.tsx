import { useFocusEffect } from 'expo-router';
import { Sparkles } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { AIConsentModal, PreviewCheckbox } from '@/components/ai/AIConsentModal';
import { PlanAction, PlanFeedback } from '@/components/plans/PlanPage';
import { currentAIRequestSettings, setCurrentAIScenarioConsent, subscribeAIAccess, useAICredential, useActiveAISettings } from '@/hooks/use-ai-credential';
import {
  aiRequestIntentError, aiRequestWorkoutError, discardAIRequest, isAIScenarioAuthorized, prepareAIWorkoutPeriodRequest, sendAIRequest,
  type AIWorkoutPeriodPreview,
} from '@/services/ai-service';
import {
  canExplainWorkoutPeriodFact, staleWorkoutPeriodExplanation, workoutPeriodExplanationLimit, workoutPeriodMeaning,
  type WorkoutPeriodInterpretation,
} from '@/services/ai-workout-period-explanation';
import type { WorkoutPeriodFact, WorkoutPeriodReport } from '@/services/workout-period-service';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { AISettings } from '@/types/ai';

interface Choice {
  revision: string;
  ids: readonly string[];
}

interface Review {
  preview: AIWorkoutPeriodPreview;
  authorized: boolean;
  localLabels: readonly string[];
}

interface Answer {
  items: readonly WorkoutPeriodInterpretation[];
  settings: AISettings;
  credentialRevision: number;
}

type Operation = { review: Review } | { controller: AbortController };

const { spacing, typography, radii } = appearanceTokens;
const settingsChanged = '训练分析授权、模型或本机凭据已变化，请重新预览。';

function subscribeToAuthority(listener: () => void) {
  const stopUser = useUserStore.subscribe(listener);
  const stopCredential = subscribeAIAccess(listener);
  return () => { stopUser(); stopCredential(); };
}

/** 只有已确认的结构化提示存在于本页，实现的解释和回查去向均来自本机。 */
export function WorkoutPeriodExplanation({ report, readCurrentReport, renderSources }: {
  report: WorkoutPeriodReport;
  readCurrentReport: () => WorkoutPeriodReport;
  renderSources: (sources: WorkoutPeriodFact['sources']) => ReactNode;
}) {
  const { theme: { colors } } = useAppearance();
  const settings = useActiveAISettings();
  const credential = useAICredential();
  const [choice, setChoice] = useState<Choice | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [answer, setVisibleAnswer] = useState<Answer | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const choiceRef = useRef<Choice | null>(null);
  const answerRef = useRef<Answer | null>(null);
  const operation = useRef<Operation | null>(null);
  const choiceHeading = useRef<View>(null);
  const available = report.facts.filter(canExplainWorkoutPeriodFact);
  const reportChanged = !!choice && choice.revision !== report.revision;
  const answerExpired = !!answer && (answer.settings !== settings || answer.credentialRevision !== credential.revision || !credential.available
    || !isAIScenarioAuthorized(settings, 'analysis'));

  const readSelection = useCallback(() => {
    const selected = choiceRef.current;
    if (!selected) return;
    try {
      const current = readCurrentReport();
      if (current.revision === selected.revision) return { report: current, selectedIds: selected.ids };
    } catch {
      return undefined;
    }
  }, [readCurrentReport]);

  const setAnswer = useCallback((next: Answer | null) => {
    answerRef.current = next;
    setVisibleAnswer(next);
  }, []);

  const clearExpiredAnswer = useCallback(() => {
    const completed = answerRef.current;
    if (!completed) return;
    const latest = currentAIRequestSettings();
    const issue = completed.settings !== latest.origin || completed.credentialRevision !== latest.credentialRevision
      || !latest.apiKey.trim() || !isAIScenarioAuthorized(latest, 'analysis') ? settingsChanged
      : readSelection() ? null : staleWorkoutPeriodExplanation;
    if (issue) {
      setAnswer(null);
      setError(issue);
    }
  }, [readSelection, setAnswer]);

  const cancelRequest = useCallback(() => {
    const current = operation.current;
    operation.current = null;
    if (current && 'review' in current) discardAIRequest(current.review.preview);
    if (current && 'controller' in current) current.controller.abort();
    setReview(null);
    setLoading(false);
  }, []);
  const reset = useCallback((next: Choice | null) => {
    cancelRequest();
    choiceRef.current = next;
    setChoice(next);
    setAnswer(null);
    setError(null);
  }, [cancelRequest, setAnswer]);
  const beginChoosing = () => {
    reset({ revision: report.revision, ids: [] });
    if (Platform.OS === 'web') requestAnimationFrame(() => choiceHeading.current?.focus());
  };

  useFocusEffect(useCallback(() => {
    clearExpiredAnswer();
    return () => {
      // 已完成的解释可随报告页返回，预览和未完成的请求仍随离页作废。
      if (answerRef.current) cancelRequest();
      else reset(null);
    };
  }, [cancelRequest, clearExpiredAnswer, reset]));
  useEffect(() => {
    if (reportChanged) {
      const current = operation.current;
      if (current && 'review' in current) discardAIRequest(current.review.preview);
      if (current && 'controller' in current) current.controller.abort();
    }
    if (!reportChanged && !answerExpired) return;
    const frame = requestAnimationFrame(clearExpiredAnswer);
    return () => cancelAnimationFrame(frame);
  }, [answerExpired, clearExpiredAnswer, reportChanged]);

  const openPreview = () => {
    if (operation.current) return;
    setError(null);
    setAnswer(null);
    try {
      const selected = readSelection();
      if (!selected) throw new Error(staleWorkoutPeriodExplanation);
      const current = currentAIRequestSettings();
      const next = {
        preview: prepareAIWorkoutPeriodRequest(selected, current), authorized: isAIScenarioAuthorized(current, 'analysis'),
        localLabels: selected.report.facts.filter(({ id }) => selected.selectedIds.includes(id)).map(({ title }) => title),
      };
      operation.current = { review: next };
      setReview(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '暂时无法预览发送内容。');
    }
  };

  const confirm = async () => {
    const active = operation.current;
    if (!review || !active || !('review' in active) || active.review !== review) return;
    let { preview } = review;
    const controller = new AbortController();
    const sending = { controller };
    operation.current = sending;
    setReview(null);
    setLoading(true);
    setError(null);
    try {
      const issue = aiRequestIntentError(preview, currentAIRequestSettings())
        ?? aiRequestWorkoutError(preview, undefined, undefined, readSelection);
      if (issue) throw new Error(issue);
      if (!review.authorized) {
        const selected = readSelection();
        if (!selected) throw new Error(staleWorkoutPeriodExplanation);
        const revision = currentAIRequestSettings().credentialRevision;
        if (!await setCurrentAIScenarioConsent('analysis', true)) throw new Error('无法保存场景授权，请在 AI 设置中重试。');
        if (revision !== currentAIRequestSettings().credentialRevision) throw new Error(settingsChanged);
        const approved = prepareAIWorkoutPeriodRequest(selected, currentAIRequestSettings());
        discardAIRequest(preview);
        const same = approved.model === preview.model && approved.recipient === preview.recipient && approved.messages.length === preview.messages.length
          && approved.messages.every(({ role, content }, index) => role === preview.messages[index]?.role && content === preview.messages[index]?.content);
        preview = approved;
        if (!same) throw new Error(staleWorkoutPeriodExplanation);
      }
      const approved = currentAIRequestSettings();
      const selected = choiceRef.current;
      const response = await sendAIRequest(preview, {
        getSettings: currentAIRequestSettings, getWorkoutPeriod: readSelection, subscribe: subscribeToAuthority,
      }, { signal: controller.signal });
      if (operation.current !== sending || controller.signal.aborted) return;
      const now = currentAIRequestSettings();
      if (approved.origin !== now.origin || approved.credentialRevision !== now.credentialRevision || !isAIScenarioAuthorized(now, 'analysis')) {
        throw new Error(settingsChanged);
      }
      if (selected !== choiceRef.current || !readSelection()) throw new Error(staleWorkoutPeriodExplanation);
      setAnswer({ items: response.interpretations, settings: now.origin, credentialRevision: now.credentialRevision });
    } catch (cause) {
      if (operation.current !== sending) return;
      const message = cause instanceof Error && cause.name === 'AbortError'
        ? (!readSelection() ? staleWorkoutPeriodExplanation : settingsChanged)
        : cause instanceof Error ? cause.message : '发送失败，请重新预览后重试。';
      setError(message);
    } finally {
      discardAIRequest(preview);
      if (operation.current === sending) { operation.current = null; setLoading(false); }
    }
  };

  if (!choice) {
    if (!settings.enabled || !credential.available || !available.length) return null;
    return <PlanAction icon={Sparkles} onPress={beginChoosing}>请 AI 解释所选事实</PlanAction>;
  }

  const muted = [typography.supporting, { color: colors.textSecondary }];
  const primary = [typography.body, { color: colors.textPrimary }];
  const changeChoice = (id: string) => {
    const checked = choice.ids.includes(id);
    if (!checked && choice.ids.length === workoutPeriodExplanationLimit) {
      setError('最多同时选择五条事实，可先取消一条。');
      return;
    }
    reset({ revision: choice.revision, ids: checked ? choice.ids.filter((item) => item !== id) : [...choice.ids, id] });
  };
  const currentReviewError = review ? (reportChanged ? staleWorkoutPeriodExplanation
    : aiRequestIntentError(review.preview, currentAIRequestSettings())) : null;
  const previewDisabled = !choice.ids.length || !credential.available || !settings.enabled || loading;
  const visibleError = answerExpired ? settingsChanged : error;

  return (
    <View style={[styles.panel, { backgroundColor: colors.surfaceInset }]}>
      {reportChanged ? <>
        <PlanFeedback error message={staleWorkoutPeriodExplanation} />
        <PlanAction onPress={beginChoosing}>重新选择事实</PlanAction>
      </> : answer && !answerExpired ? <>
        <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>AI 解释 · 所选 {answer.items.length} 条事实</Text>
        <Text style={muted}>AI 选择核对重点和顺序。数字、说明和记录链接由本机生成。</Text>
        {answer.items.map(({ evidence, factId, meaning }) => {
          const fact = available.find((item) => item.id === factId);
          if (!fact) return null;
          return <View key={factId} style={styles.group}>
            <Text style={primary}>证据 {evidence} · {fact.title}</Text>
            <Text style={muted}>{fact.detail}</Text>
            <Text style={primary}>{workoutPeriodMeaning[meaning]}</Text>
            {renderSources(fact.sources)}
          </View>;
        })}
        <PlanAction onPress={beginChoosing}>重新选择事实</PlanAction>
      </> : <>
        <View ref={choiceHeading} tabIndex={Platform.OS === 'web' ? -1 : undefined}>
          <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>选择要解释的事实</Text>
        </View>
        <Text style={muted}>最多选 {workoutPeriodExplanationLimit} 条。日期、名称与原记录留在本机。</Text>
        {visibleError && <PlanFeedback error message={visibleError} />}
        {loading ? <Text accessibilityLiveRegion="polite" style={primary}>正在解释所选事实…</Text> : (
          <PlanAction tone="primary" disabled={previewDisabled} onPress={openPreview}>
            {choice.ids.length ? `预览发送内容（${choice.ids.length} 条）` : '预览发送内容'}
          </PlanAction>
        )}
        {available.map((item) => (
          <PreviewCheckbox key={item.id} checked={choice.ids.includes(item.id)} label={[item.title, item.detail].join('，')}
            onToggle={() => changeChoice(item.id)}>
            <View style={styles.option}>
              <Text style={primary}>{item.title}</Text>
              <Text style={muted}>{item.detail}</Text>
            </View>
          </PreviewCheckbox>
        ))}
        {available.length > workoutPeriodExplanationLimit && !loading && <PlanAction disabled={previewDisabled} onPress={openPreview}>预览已选事实</PlanAction>}
      </>}
      <PlanAction onPress={() => reset(null)}>{loading ? '取消解释' : '仅看本机复盘'}</PlanAction>
      {review && <AIConsentModal
        scenario="analysis" onAccept={() => void confirm()} onDecline={cancelRequest}
        request={{ alreadyAuthorized: review.authorized, model: review.preview.model, recipient: review.preview.recipient, fields: review.preview.fields,
          periodEvidenceCount: review.preview.periodEvidenceCount, periodEvidenceLabels: review.localLabels,
          options: [], onToggleOption: () => {}, error: currentReviewError }}
      />}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { padding: spacing.md, borderRadius: radii.panel, gap: spacing.sm },
  group: { gap: spacing.xs, marginBottom: spacing.xs },
  option: { flex: 1, minWidth: 0, gap: spacing.xs },
});
