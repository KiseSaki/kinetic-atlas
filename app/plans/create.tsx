import { useLocalSearchParams, useRouter } from 'expo-router';
import { LayoutTemplate, Plus, Sparkles } from 'lucide-react-native';
import { useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View, type ScrollView } from 'react-native';
import { PlanAction, PlanFeedback, PlanNameAndSplit, PlanPageHeading } from '@/components/plans/PlanPage';
import { PlanSessionEditor } from '@/components/plans/PlanSessionEditor';
import { PlanSessionOverview } from '@/components/plans/PlanSessionOverview';
import { Screen } from '@/components/Screen';
import { SimpleMenuRow } from '@/components/shared/SimpleMenuRow';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { exercises } from '@/data';
import { usePlanEditorForm } from '@/hooks/use-plan-editor-form';
import { usePlanEditorNavigation } from '@/hooks/use-plan-editor-navigation';
import { createBlankPlanEditorInput, type PlanEditorInput } from '@/services/plan-editor-service';
import { createTemplatePreview, getTemplateCandidates, PLAN_TEMPLATES, templateInputFromSelection, templateResultToCreateInput } from '@/services/template-service';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutDraft } from '@/types/training';

const { spacing, typography } = appearanceTokens;
export default function CreatePlanScreen() {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const { templateId, goal, slots } = useLocalSearchParams<{ templateId?: string; goal?: string; slots?: string }>();
  const preferredSplitCount = useUserStore((state) => state.profile.preferredSplitCount);
  const blankPlan = useMemo(() => createBlankPlanEditorInput(preferredSplitCount), [preferredSplitCount]);
  const [templateInput] = useState<PlanEditorInput | null>(() => {
    if (goal !== 'hypertrophy' && goal !== 'strength' && goal !== 'beginner') return null;
    const template = PLAN_TEMPLATES.find((item) => item.id === templateId && item.goals.includes(goal));
    if (!template) return null;
    const candidates = getTemplateCandidates(template, exercises, useUserStore.getState().profile, goal);
    const selected = slots === undefined
      ? templateResultToCreateInput(createTemplatePreview(candidates).result)
      : templateInputFromSelection(candidates, slots);
    return selected ? {
      ...selected, sessions: selected.sessions.map((session, order) => ({ ...session, id: `new-session-${order}`, order })),
    } : null;
  });
  const form = usePlanEditorForm(templateInput ?? blankPlan);
  const [editing, setEditing] = useState(templateInput !== null);
  const [preview, setPreview] = useState<{ input: PlanEditorInput; draft: WorkoutDraft | null; activePlanId: string | null; activePlanName?: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const leaveAfterSave = usePlanEditorNavigation(editing && form.dirty, saving);

  const goBack = () => {
    if (preview) {
      if (!savingRef.current) {
        setPreview(null);
        setError(null);
        scrollRef.current?.scrollTo({ y: 0, animated: false });
      }
      return;
    }
    if (router.canGoBack()) router.back();
    else router.replace('/plans');
  };

  const openPreview = () => {
    setError(null);
    const input = form.read();
    if (!input) return;
    const { activeWorkout, activePlanId, plans } = useUserStore.getState();
    const activePlanName = plans.find(({ id }) => id === activePlanId)?.name;
    setPreview({ input, draft: activeWorkout?.source === 'plan' ? activeWorkout : null, activePlanId, ...(activePlanName ? { activePlanName } : {}) });
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  const save = async () => {
    if (!preview || savingRef.current) return;
    const store = useUserStore.getState();
    if (preview.activePlanId !== store.activePlanId) {
      setError('当前计划已变化。请返回编辑，重新预览后再创建。');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const result = await store.saveNewPlan(preview.input, preview.draft ?? undefined);
      if (result.status === 'blocked') setError(result.message);
      else leaveAfterSave(() => router.dismissTo('/plans'));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Screen scroll layout="standard" scrollRef={scrollRef} contentStyle={styles.content}>
      <PlanPageHeading title={preview ? '预览新计划' : '创建计划'} onBack={goBack} />
      {!editing ? (
        <>
          {templateId && !templateInput ? <PlanFeedback error message="这份模板选择已失效。请重新选择模板，或从空白开始。" /> : null}
          <SurfaceGroup>
            <SimpleMenuRow icon={Plus} label="空白新建" value={`每轮 ${preferredSplitCount} 练`} onPress={() => {
              form.reset(blankPlan);
              setEditing(true);
            }} />
            <SimpleMenuRow icon={LayoutTemplate} label="从模板创建" onPress={() => router.push('/templates')} />
            <SimpleMenuRow icon={Sparkles} label="AI 生成计划" onPress={() => router.push('/plans/ai-generate')} last />
          </SurfaceGroup>
        </>
      ) : preview ? (
        <>
          <View style={styles.section}>
            <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>{preview.input.name.trim()}</Text>
            <Text style={[styles.description, { color: colors.textSecondary }]}>
              {preview.input.splitCount} 分化 · 保存后从第 1 练开始，{preview.activePlanName ? `当前计划将从「${preview.activePlanName}」切换到这份新计划。` : '这份计划将设为当前计划。'}
            </Text>
            <Text style={[styles.description, { color: colors.textSecondary }]}>已完成的训练记录会保留。</Text>
            {preview.draft ? <Text accessibilityLiveRegion="polite" style={[styles.description, { color: colors.danger }]}>
              还有一份计划训练草稿。启用新计划前，请继续原训练，或确认放弃该草稿。
            </Text> : null}
          </View>
          <PlanSessionOverview sessions={preview.input.sessions} nextIndex={0} />
          {error ? <PlanFeedback error message={error} /> : null}
          <View style={styles.section}>
            <PlanAction tone={preview.draft ? 'danger' : 'primary'} disabled={saving} onPress={() => void save()}>
              {saving ? '正在保存…' : preview.draft ? '放弃草稿并创建启用' : '创建并启用'}
            </PlanAction>
            {preview.draft ? <PlanAction disabled={saving} onPress={() => router.push('/workout/active')}>继续原训练</PlanAction> : null}
            <PlanAction disabled={saving} onPress={goBack}>返回编辑</PlanAction>
          </View>
        </>
      ) : (
        <>
          <PlanNameAndSplit name={form.name} splitCount={form.splitCount} nameError={form.issue?.field === 'name'}
            onChangeName={form.setName} onChangeSplit={form.changeSplitCount}
          />
          <PlanSessionEditor sessions={form.sessions} onChange={form.setSessions} expandedSessionId={form.expandedSessionId}
            onExpandedSessionChange={form.setExpandedSessionId} onInputErrorChange={form.setInputIssue}
            {...(form.issue ? { error: form.issue } : {})}
          />
          {form.issue ? <PlanFeedback error message={form.issue.message} /> : null}
          <PlanAction tone="primary" onPress={openPreview}>预览新计划</PlanAction>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  section: { gap: spacing.sm },
  title: typography.section,
  description: typography.supporting,
});
