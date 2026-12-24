import { Sparkles } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { PlanAction, PlanFeedback } from '@/components/plans/PlanPage';
import { currentAISettings, redactCurrentAISecret, useAICredential, useActiveAISettings } from '@/hooks/use-ai-credential';
import { useAIRequestPreview } from '@/hooks/use-ai-request-preview';
import { isAIScenarioAuthorized } from '@/services/ai-service';
import { staleWorkoutQuestion } from '@/services/ai-workout-question';
import type { WorkoutQuestionEvidence, WorkoutQuestionResult, WorkoutQuestionSelection } from '@/services/workout-question-service';
import { selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import { AIConsentModal, PreviewCheckbox } from './AIConsentModal';

const { radii, spacing, typography } = appearanceTokens;

export function AIWorkoutQuestion({ query, result }: { query: WorkoutQuestionSelection; result: WorkoutQuestionResult }) {
  const enabled = useUserStore((state) => state.aiSettings.enabled);
  const credential = useAICredential();
  if (!enabled || !credential.available) return null;
  const choices = result.evidence.filter((item) => item.canExplain);
  if (!choices.length) return null;
  return <QuestionExplanation key={credential.revision} query={query} choices={choices} />;
}

function QuestionExplanation({ query, choices }: { query: WorkoutQuestionSelection; choices: WorkoutQuestionEvidence[] }) {
  const { theme: { colors } } = useAppearance();
  const settings = useActiveAISettings();
  const { byLog } = useUserStore(selectWorkoutLogHistory);
  const [error, setError] = useState<string | null>(null);
  const request = useAIRequestPreview(setError);
  const [selected, setSelected] = useState<{ id: string; version: string }[] | null>(null);
  const [answer, setAnswer] = useState<{ text: string; approved: typeof settings } | null>(null);

  // 同一条记录在更正后仍有原 ID。只保留所选证据对应的版本，避免旧解释套到新数字上。
  const version = (item: WorkoutQuestionEvidence) => JSON.stringify([item.metrics, byLog.get(item.logId)?.headId]);
  const changed = selected?.some((item) => {
    const current = choices.find((choice) => choice.id === item.id);
    return !current || item.version !== version(current);
  });
  const expired = changed || (answer && (answer.approved !== settings || !isAIScenarioAuthorized(settings, 'analysis')));
  const reset = (choose: boolean) => {
    request.cancelPending();
    setError(null);
    setAnswer(null);
    setSelected(choose ? [] : null);
  };
  const confirm = async () => {
    const response = await request.confirm();
    if (response?.result.scenario === 'analysis') {
      setAnswer({ text: response.result.text, approved: currentAISettings() });
    }
  };
  if (!selected) return (
    <PlanAction icon={Sparkles} onPress={() => reset(true)}>请 AI 解释所选证据</PlanAction>
  );

  return (
    <View style={[styles.panel, { backgroundColor: colors.surfaceInset }]}>
      {expired ? (
        <>
          <PlanFeedback error message={changed ? staleWorkoutQuestion : '授权或模型设置已变化，请重新选择证据。'} />
          <PlanAction onPress={() => reset(true)}>重新选择证据</PlanAction>
        </>
      ) : answer ? (
        <>
          <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>AI 解释 · 所选 {selected.length} 条证据</Text>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>AI 可能夸大或误读结果，请以本机记录为准。</Text>
          <Text selectable style={[typography.body, { color: colors.textPrimary }]}>{answer.text}</Text>
          <Text style={[typography.body, { color: colors.textPrimary }]}>本机证据来源</Text>
          {choices.filter((item) => selected.some(({ id }) => id === item.id)).map((item, index) => (
            <Text key={item.id} style={[typography.supporting, { color: colors.textSecondary }]}>
              证据 {index + 1} · {redactCurrentAISecret([item.localDate, item.sessionLabel, item.title].join(' · '))}
            </Text>
          ))}
          <PlanAction onPress={() => reset(true)}>重新选择证据</PlanAction>
        </>
      ) : request.loading ? (
        <Text accessibilityLiveRegion="polite" style={[typography.body, { color: colors.textPrimary }]}>正在解释所选证据…</Text>
      ) : (
        <>
          <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>选择要解释的证据</Text>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>日期和名称仅供本机核对。确认前可查看将发给所选 AI 服务 的匿名内容。</Text>
          {choices.map((item) => {
            const checked = selected.some(({ id }) => id === item.id);
            const label = redactCurrentAISecret(item.localDate + ' · ' + item.sessionLabel);
            const detail = redactCurrentAISecret([item.title, item.facts[0]].filter(Boolean).join(' · '));
            return (
              <PreviewCheckbox key={item.id} label={label + '，' + detail} checked={checked} onToggle={() => {
                setError(null);
                setSelected(checked ? selected.filter(({ id }) => id !== item.id) : [...selected, { id: item.id, version: version(item) }]);
              }}>
                <View style={styles.choice}>
                  <Text style={[typography.body, { color: colors.textPrimary }]}>{detail}</Text>
                  <Text style={[typography.supporting, { color: colors.textSecondary }]}>{label}</Text>
                </View>
              </PreviewCheckbox>
            );
          })}
          {error && <PlanFeedback error message={error} />}
          <PlanAction tone="primary" disabled={!selected.length} onPress={() => {
            setError(null);
            request.open({ scenario: 'analysis', workoutQuestion: { selection: query, evidenceIds: selected.map(({ id }) => id) } });
          }}>{`预览发送内容（${selected.length} 条）`}</PlanAction>
        </>
      )}
      <PlanAction onPress={() => reset(false)}>{request.loading ? '取消解释' : '仅看本机记录'}</PlanAction>
      {request.review && <AIConsentModal {...request.review} onAccept={() => void confirm()} onDecline={() => reset(true)} />}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { padding: spacing.md, gap: spacing.sm, borderRadius: radii.panel },
  choice: { flex: 1, minWidth: 0, gap: spacing.xs },
});
