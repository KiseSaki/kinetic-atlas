import { useRouter } from 'expo-router';
import { Archive, ChevronDown, ChevronRight, FileUp, Plus } from 'lucide-react-native';
import { useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { PlanAction, PlanFeedback, PlanPageHeading } from '@/components/plans/PlanPage';
import { Screen } from '@/components/Screen';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { useDraftPlanGuard } from '@/components/training/useDraftPlanGuard';
import { planReminderSettings, supportsPlanReminders } from '@/services/notification-service';
import { planSections } from '@/services/plan-editor-service';
import { reminderScheduleLabel } from '@/services/plan-reminder-state';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { TrainingPlan } from '@/types/training';

const { layout, spacing, touchTargets, typography } = appearanceTokens;

export default function PlansScreen() {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const plans = useUserStore((state) => state.plans);
  const activePlanId = useUserStore((state) => state.activePlanId);
  const activatePlan = useUserStore((state) => state.activatePlan);
  const restorePlan = useUserStore((state) => state.restorePlan);
  const reminder = useSyncExternalStore(planReminderSettings.subscribe, planReminderSettings.getSnapshot, planReminderSettings.getServerSnapshot);
  const [showArchived, setShowArchived] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { changePlan, draftConflictDialog } = useDraftPlanGuard(setError);
  const { active, other, archived } = planSections(plans, activePlanId);
  const reminderProblem = reminder.config || reminder.scheduled?.length ? reminder.issue : null;

  const openPlan = (id: string) => router.push({ pathname: '/plans/[id]', params: { id } });
  const renderPlan = (plan: TrainingPlan, index = 0) => (
    <PlanCard key={plan.id} plan={plan} current={plan.id === activePlanId} divided={index > 0}
      reminderLabel={supportsPlanReminders() && plan.reminderEnabled ? reminderScheduleLabel(reminder, plan.id) : undefined}
      onOpen={() => openPlan(plan.id)} onChange={() => {
      if (plan.archivedAt) {
        setError(null);
        restorePlan(plan.id);
      } else {
        changePlan((draftId) => activatePlan(plan.id === activePlanId ? null : plan.id, draftId));
      }
    }} />
  );

  return (
    <Screen scroll layout="standard" contentStyle={styles.content}>
      {draftConflictDialog}
      <PlanPageHeading title="我的计划"
        onBack={() => router.canGoBack() ? router.back() : router.replace('/(tabs)/training')}
      />
      <View style={styles.entryActions}>
        <View style={styles.entryAction}><PlanAction icon={Plus} tone="primary" onPress={() => router.push('/plans/create')}>创建计划</PlanAction></View>
        <View style={styles.entryAction}><PlanAction icon={FileUp} onPress={() => router.push('/plans/import')}>导入计划</PlanAction></View>
      </View>
      {error ? <PlanFeedback message={error} error /> : null}
      {reminderProblem ? <View>
        <PlanFeedback message={reminderProblem} error />
        <PlanAction onPress={() => router.push('/settings/reminders')}>核对本机提醒</PlanAction>
      </View> : null}

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionLabel, { color: colors.textSecondary }]}>当前计划</Text>
        {active ? <SurfaceGroup>{renderPlan(active)}</SurfaceGroup>
          : <Text style={[styles.description, { color: colors.textSecondary }]}>还未启用计划。</Text>}
      </View>
      {other.length ? <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionLabel, { color: colors.textSecondary }]}>其他计划</Text>
        <SurfaceGroup>{other.map(renderPlan)}</SurfaceGroup>
      </View> : null}

      <SurfaceGroup>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: showArchived }} aria-expanded={showArchived} onPress={() => setShowArchived(!showArchived)}
          style={({ pressed }) => [styles.archiveHeader, pressed && { backgroundColor: colors.surfaceInset }]}>
          <Archive color={colors.textSecondary} size={20} accessible={false} />
          <Text style={[styles.sectionTitle, styles.grow, { color: colors.textPrimary }]}>已归档 · {archived.length}</Text>
          {showArchived ? <ChevronDown color={colors.textSecondary} size={18} /> : <ChevronRight color={colors.textSecondary} size={18} />}
        </Pressable>
        {showArchived ? (
          archived.length ? archived.map((plan, index) => renderPlan(plan, index + 1))
            : <Text style={[styles.description, styles.archiveEmpty, { color: colors.textSecondary }]}>暂无已归档的计划。</Text>
        ) : null}
      </SurfaceGroup>
    </Screen>
  );
}

function PlanCard({ plan, current, divided, reminderLabel, onOpen, onChange }: {
  plan: TrainingPlan; current: boolean; divided: boolean; reminderLabel: string | undefined; onOpen: () => void; onChange: () => void;
}) {
  const { theme: { colors } } = useAppearance();
  const session = plan.sessions[plan.currentSessionIndex];
  const next = session?.name.trim() || `第 ${plan.currentSessionIndex + 1} 练`;
  const label = plan.archivedAt ? '恢复计划' : current ? '停用当前计划' : '启用计划';
  return (
    <View style={[styles.card, divided && styles.divided, { borderColor: colors.divider }]}>
      <Pressable accessibilityRole="button" onPress={onOpen} style={({ pressed }) => [styles.cardOpen, pressed && styles.pressed]}>
        <View style={styles.grow}>
          <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>{plan.name}</Text>
          <Text style={[styles.description, { color: colors.textSecondary }]}>
            {plan.splitCount} 分化 · 第 {plan.cycleNumber} 轮
            {session && !plan.archivedAt ? ` · 下一练 ${next}${session.isDeload ? ' · 减量' : ''}` : ''}
          </Text>
          {reminderLabel && <Text style={[styles.description, { color: colors.textSecondary }]}>{reminderLabel}</Text>}
        </View>
        <ChevronRight color={colors.textSecondary} size={20} />
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={`${label}，${plan.name}`} onPress={onChange}
        style={({ pressed }) => [styles.inlineAction, { borderColor: colors.divider }, pressed && styles.pressed]}>
        <Text style={[styles.inlineLabel, { color: colors.actionPrimary }]}>{label}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  entryActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  entryAction: { flexGrow: 1, flexBasis: 128 },
  section: { gap: spacing.xs },
  sectionTitle: { ...typography.body, fontWeight: '600' },
  sectionLabel: { ...typography.supporting, fontWeight: '600', paddingHorizontal: spacing.xs },
  description: typography.supporting,
  archiveHeader: { minHeight: layout.menuRowHeight, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  archiveEmpty: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md },
  grow: { flex: 1, minWidth: 0 },
  card: { paddingHorizontal: spacing.lg },
  divided: { borderTopWidth: StyleSheet.hairlineWidth },
  cardOpen: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md },
  inlineAction: { minHeight: touchTargets.android, borderTopWidth: StyleSheet.hairlineWidth, alignItems: 'flex-start', justifyContent: 'center', paddingVertical: spacing.sm },
  inlineLabel: { ...typography.supporting, fontWeight: '600' },
  pressed: { opacity: 0.72 },
});
