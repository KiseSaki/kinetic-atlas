import { SlidersHorizontal } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { MenuRow } from '@/components/shared/MenuRow';
import { PlanAction } from '@/components/plans/PlanPage';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { useUserStore } from '@/stores/user-store';
import { matchesWorkoutTargetRulePrescription, useWorkoutTargetRules, workoutTargetRuleKey, type WorkoutTargetRuleMemory } from '@/stores/workout-target-rules';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { radii, spacing, typography } = appearanceTokens;

export function WorkoutTargetMemoryManager() {
  const [open, setOpen] = useState(false);
  return <>
    <MenuRow icon={SlidersHorizontal} label="本机进阶记忆" meta="按计划动作关闭或清除" expanded={open} onPress={() => setOpen(!open)} />
    {open && <MemoryList />}
  </>;
}

function MemoryList() {
  const { theme: { colors } } = useAppearance();
  const { byId } = useExerciseCatalog();
  const plans = useUserStore((state) => state.plans);
  const { remembered, status, error, saving, disable, clear, load } = useWorkoutTargetRules();
  const [feedback, setFeedback] = useState<{ message: string; failure: boolean }>();
  const entries = Object.values(remembered).filter((entry): entry is WorkoutTargetRuleMemory => entry !== undefined);
  const supporting = [typography.supporting, { color: colors.textSecondary }];
  const disabled = status !== 'ready' || saving;
  const change = async (entry: WorkoutTargetRuleMemory, action: 'disable' | 'clear') => {
    setFeedback(undefined);
    const result = await (action === 'disable' ? disable(entry) : clear(entry));
    setFeedback(result.status === 'blocked' ? { message: result.message, failure: true }
      : { message: action === 'disable' ? '已关闭该规则。' : '已清除该规则。', failure: false });
  };

  return <View style={[styles.panel, { backgroundColor: colors.surfaceInset }]}>
    {status === 'loading' || status === 'idle' ? <Text style={supporting} accessibilityLiveRegion="polite">正在读取本机进阶记忆…</Text> : null}
    {error && <>
      <Text style={supporting} accessibilityLiveRegion="polite">{error}</Text>
      <PlanAction disabled={saving} onPress={() => { setFeedback(undefined); void load(); }}>重新读取</PlanAction>
    </>}
    {status === 'ready' && !entries.length && <Text style={supporting}>还没有记住的进阶规则。</Text>}
    {entries.map((entry) => {
      const plan = plans.find(({ id }) => id === entry.planId);
      const session = plan?.sessions.find(({ id }) => id === entry.planSessionId);
      const row = session?.exercises.find(({ id }) => id === entry.planExerciseId);
      const current = !!(row?.exerciseId === entry.exerciseId && !session?.isDeload && !plan?.archivedAt);
      const changed = current && !matchesWorkoutTargetRulePrescription(entry, row?.prescription);
      const name = byId.get(entry.exerciseId)?.chineseName ?? entry.exerciseId;
      return <View key={workoutTargetRuleKey(entry)} style={[styles.row, { borderColor: colors.divider }]}>
        <Text style={[typography.body, { color: colors.textPrimary }]}>{name}</Text>
        <Text style={supporting}>{plan?.name ?? '原计划不可用'} · {session?.name ?? '原单元不可用'}{current && session && row ? ` · 第 ${session.exercises.indexOf(row) + 1} 项` : ' · 原动作暂不可用'}</Text>
        <Text style={supporting}>
          {entry.rule.enabled ? (changed ? '原处方已变化' : current ? '已启用' : '来源不可用') : '已关闭'}
          {' · '}{entry.rule.repMin}–{entry.rule.repMax} 次 · 每步 +{entry.rule.incrementKg} kg
        </Text>
        {changed && <Text style={supporting}>当前计划 {row?.prescription.repMin ?? '—'}–{row?.prescription.repMax ?? '—'} 次。请回到原计划核对处方。</Text>}
        <View style={styles.actions}>
          {entry.rule.enabled && <PlanAction disabled={disabled} onPress={() => void change(entry, 'disable')}>关闭规则</PlanAction>}
          <PlanAction tone="danger" disabled={disabled} onPress={() => void change(entry, 'clear')}>清除规则</PlanAction>
        </View>
      </View>;
    })}
    {feedback && <Text accessibilityRole={feedback.failure ? 'alert' : undefined} accessibilityLiveRegion="polite"
      style={[supporting, feedback.failure && { color: colors.danger }]}>{feedback.message}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  panel: { borderRadius: radii.control, padding: spacing.sm, gap: spacing.sm },
  row: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.sm, gap: spacing.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
});
