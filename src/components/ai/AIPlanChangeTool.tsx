import { useFocusEffect } from 'expo-router';
import { Sparkles } from 'lucide-react-native';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { AIConsentModal } from '@/components/ai/AIConsentModal';
import { PlanAction, PlanFeedback } from '@/components/plans/PlanPage';
import { PlanSessionOverview } from '@/components/plans/PlanSessionOverview';
import { currentAISettings, useActiveAISettings } from '@/hooks/use-ai-credential';
import { useAIRequestPreview } from '@/hooks/use-ai-request-preview';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { confirmPlanAction } from '@/hooks/use-plan-editor-navigation';
import {
  AI_PLAN_CHANGE_PURPOSE_LIMIT, DEFAULT_AI_PLAN_CHANGE_PURPOSE, aiPlanChangeLockKey, buildAIPlanChangeIntent, reviewAIPlanChanges, type AIPlanChangeProposal,
} from '@/services/ai-plan-change-service';
import { buildAIContext } from '@/services/ai-service';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { TrainingPlan } from '@/types/training';

const { radii, spacing, touchTargets, typography } = appearanceTokens;

function sessionLabel(number: number, name: string) {
  const order = `第 ${number} 练`;
  const title = name.trim();
  return title && title !== order ? `${order} · ${title}` : order;
}

export function AIPlanChangeTool({ plan, onClose, onManual, onSaved, onSettings }: {
  plan: TrainingPlan;
  onClose: () => void;
  onManual: () => void;
  onSaved: (plan: TrainingPlan) => void;
  onSettings: () => void;
}) {
  const { theme: { colors } } = useAppearance();
  const catalog = useExerciseCatalog();
  const settings = useActiveAISettings();
  const liveSessionId = useUserStore(({ activeWorkout }) => activeWorkout?.source === 'plan' && activeWorkout.planId === plan.id
    ? activeWorkout.planSessionId : null);
  const [purpose, setPurpose] = useState('');
  const [scopeOpen, setScopeOpen] = useState(false);
  const [sessionIds, setSessionIds] = useState(() => plan.sessions.map(({ id }) => id));
  const [locksOpen, setLocksOpen] = useState(false);
  const [locked, setLocked] = useState<string[]>([]);
  const [received, setProposal] = useState<{ value: AIPlanChangeProposal; revision: number; settings: typeof settings } | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const focused = useRef(false);
  const confirmation = useRef<symbol | null>(null);
  useFocusEffect(useCallback(() => {
    focused.current = true;
    return () => { focused.current = false; confirmation.current = null; };
  }, []));
  const request = useAIRequestPreview(setError);
  const aiAvailable = settings.enabled && request.credential.available;
  const proposal = received?.settings === settings && received.revision === request.credential.revision ? received.value : null;
  const review = useMemo(() => proposal && selected.length ? reviewAIPlanChanges(proposal, selected, catalog) : null, [proposal, selected, catalog]);
  const busy = request.loading || saving;
  const purposeLength = Array.from(purpose.trim()).length;
  const purposeTooLong = purposeLength > AI_PLAN_CHANGE_PURPOSE_LIMIT;

  const makeRequest = () => {
    if (!aiAvailable || busy || purposeTooLong || !sessionIds.length) return;
    const { activeWorkout, plans, profile, pendingWorkoutSave } = useUserStore.getState();
    if (!plans.includes(plan) || pendingWorkoutSave) { setError('当前计划或训练已变化，请重新打开这份计划。'); return; }
    const intent = buildAIPlanChangeIntent(plan, profile, activeWorkout, locked, catalog, { purpose, sessionIds });
    if (!intent) { setError('当前计划无法生成变更范围，请使用本地计划编辑器。'); return; }
    setError(null);
    request.open({ scenario: 'plan', context: buildAIContext(profile, null, [], []), planChange: intent });
  };
  const confirm = async () => {
    const response = await request.confirm();
    if (response?.result.scenario === 'plan' && response.result.mode === 'change') {
      setProposal({ value: response.result.proposal, revision: response.credentialRevision, settings: currentAISettings() });
      setSelected([]);
    }
  };
  const close = () => {
    if (savingRef.current) return;
    confirmation.current = null;
    request.cancelPending();
    onClose();
  };
  const save = async (asCopy: boolean) => {
    if (!proposal || !focused.current || savingRef.current || review?.status !== 'ready') return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const result = await useUserStore.getState().saveAIPlanChanges(proposal, selected, asCopy);
      if (result.status === 'blocked') setError(result.message);
      else if (result.status === 'unchanged') setError('选中的项目没有改变当前计划。');
      else if (focused.current) onSaved(result.plan);
    } catch {
      setError('计划未保存，请重试。');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  const confirmSave = (asCopy: boolean) => {
    const token = Symbol();
    confirmation.current = token;
    confirmPlanAction(
      asCopy ? '另存变更后的计划？' : '应用已选计划变更？',
      asCopy ? '保存独立副本，原计划与训练进度将保留。' : '只应用勾选的项目。训练记录、进行中的草稿与当前轮进度将保留。',
      asCopy ? '保存副本' : '确认应用', () => {
        if (confirmation.current !== token) return;
        confirmation.current = null;
        void save(asCopy);
      },
    );
  };
  const labelColor = { color: colors.textPrimary };
  const copyColor = { color: colors.textSecondary };

  return (
    <View style={[styles.panel, { backgroundColor: colors.surfaceInset }]}>
      <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>预览计划变更</Text>
      {proposal ? <>
        {proposal.changes.length ? proposal.changes.map((change) => (
          <Selection key={change.id} label={sessionLabel(change.sessionNumber, change.sessionName) + ' · ' + change.title} detail={change.details} reason={change.reason}
            disabled={busy} checked={selected.includes(change.id)}
            onToggle={() => {
              confirmation.current = null;
              setSelected((prior) => prior.includes(change.id) ? prior.filter((id) => id !== change.id) : [...prior, change.id]);
            }} />
        )) : <Text style={[typography.body, { color: colors.textSecondary }]}>没有收到可应用的变更。</Text>}
        {review?.status === 'blocked' && <PlanFeedback error message={review.message} />}
        {review?.status === 'ready' && <View style={styles.result}>
          <Text accessibilityRole="header" style={[typography.body, { color: colors.textPrimary }]}>选择后 · {selected.length} 项</Text>
          <PlanSessionOverview sessions={review.preview.plan.sessions} visibleSessionIds={review.preview.changes.changedSessions} />
        </View>}
        {proposal.changes.length > 0 && <>
          <PlanAction tone="primary" disabled={busy || review?.status !== 'ready'} onPress={() => confirmSave(false)}>
            {saving ? '正在保存…' : '应用选中项'}
          </PlanAction>
          <PlanAction disabled={busy || review?.status !== 'ready'} onPress={() => confirmSave(true)}>另存副本</PlanAction>
        </>}
        <PlanAction disabled={busy} onPress={() => {
          confirmation.current = null;
          setProposal(null);
          setSelected([]);
          setError(null);
        }}>修改目的或范围</PlanAction>
      </> : <>
        <View style={styles.result}>
          <Text style={[typography.body, labelColor]}>变更目的</Text>
          <TextInput accessibilityLabel="变更目的" editable={!busy} multiline value={purpose} onChangeText={setPurpose}
            placeholder="例如缩短第三练，保留现有主练动作" placeholderTextColor={colors.textTertiary}
            style={[styles.input, typography.body, labelColor, { backgroundColor: colors.surfaceRaised, borderColor: purposeTooLong ? colors.danger : colors.controlBorder }]} />
          {purposeLength ? <Text style={[typography.supporting, copyColor]}>输入将随本次请求发送 · {purposeLength}/{AI_PLAN_CHANGE_PURPOSE_LIMIT} 字</Text>
            : <Text style={[typography.supporting, copyColor]}>留空时使用默认目的「{DEFAULT_AI_PLAN_CHANGE_PURPOSE}」</Text>}
          {purposeTooLong && <PlanFeedback error message={`请把变更目的缩短到 ${AI_PLAN_CHANGE_PURPOSE_LIMIT} 字以内。`} />}
        </View>
        <PlanAction disabled={busy} onPress={() => setScopeOpen(!scopeOpen)}>
          {scopeOpen ? '收起练次选择' : `选择练次 · 已选 ${sessionIds.length} 练`}
        </PlanAction>
        {scopeOpen && plan.sessions.map((session, index) => <Selection key={session.id} label={sessionLabel(index + 1, session.name)}
          {...(liveSessionId === session.id ? { detail: '进行中，只读' } : {})} disabled={busy} checked={sessionIds.includes(session.id)}
          onToggle={() => setSessionIds((prior) => prior.includes(session.id) ? prior.filter((id) => id !== session.id) : [...prior, session.id])} />)}
        {!sessionIds.length && <Text accessibilityLiveRegion="polite" style={[typography.supporting, copyColor]}>请选择至少一练。</Text>}
        <PlanAction disabled={busy} onPress={() => setLocksOpen(!locksOpen)}>{locksOpen ? '收起锁定选项' : '锁定需要保留的动作'}</PlanAction>
        {locksOpen && <Text style={[typography.supporting, copyColor]}>进行中的练次和超级组成员会自动锁定。</Text>}
        {locksOpen && plan.sessions.flatMap((session, index) => !sessionIds.includes(session.id) ? [] : session.exercises.map((row) => {
          const key = aiPlanChangeLockKey(session.id, row.id);
          const automatic = liveSessionId === session.id || !!session.supersets?.some((group) => group.exerciseIds.includes(row.id));
          const exercise = catalog.byId.get(row.exerciseId);
          const sourceLocked = automatic || !exercise || 'source' in exercise;
          return <Selection key={key} label={sessionLabel(index + 1, session.name) + ' · ' + (exercise?.chineseName ?? '动作')}
            disabled={busy || sourceLocked} checked={sourceLocked || locked.includes(key)}
            onToggle={() => setLocked((prior) => prior.includes(key) ? prior.filter((id) => id !== key) : [...prior, key])} />;
        }))}
        {request.loading ? <PlanAction onPress={request.cancelPending}>取消 AI 请求</PlanAction>
          : !aiAvailable ? <>
            <PlanAction onPress={onManual}>进入本地编辑器</PlanAction>
            <PlanAction onPress={onSettings}>设置 AI 辅助</PlanAction>
          </> : <PlanAction icon={Sparkles} disabled={busy || purposeTooLong || !sessionIds.length} onPress={makeRequest}>预览发送变更范围</PlanAction>}
      </>}
      {error && <PlanFeedback error message={error} />}
      <PlanAction disabled={saving} onPress={close}>关闭计划变更</PlanAction>
      {request.review && <AIConsentModal {...request.review} onAccept={() => void confirm()} onDecline={request.cancel} />}
    </View>
  );
}

function Selection({ label, detail, reason, checked, disabled, onToggle }: {
  label: string; detail?: string; reason?: string; checked: boolean; disabled: boolean; onToggle: () => void;
}) {
  const { theme: { colors } } = useAppearance();
  return <Pressable accessibilityRole="checkbox" accessibilityLabel={label}
    accessibilityState={{ checked, disabled }} disabled={disabled} onPress={onToggle}
    style={[styles.choice, { backgroundColor: colors.surfaceRaised }]}>
    <Text style={[typography.body, { color: checked ? colors.actionPrimary : colors.textPrimary }]}>{checked ? '✓ ' : '□ '}{label}</Text>
    {detail && <Text style={[typography.body, { color: colors.textPrimary }]}>{detail}</Text>}
    {reason && <Text style={[typography.supporting, { color: colors.textSecondary }]}>建议理由 · {reason}</Text>}
  </Pressable>;
}

const styles = StyleSheet.create({
  panel: { padding: spacing.md, gap: spacing.md, borderRadius: radii.panel },
  input: { minHeight: 76, borderWidth: 1, borderRadius: radii.control, padding: spacing.sm, textAlignVertical: 'top' },
  choice: { minHeight: touchTargets.minimum, borderRadius: radii.control, padding: spacing.sm, gap: spacing.xs, justifyContent: 'center' },
  result: { gap: spacing.sm },
});
