import { useRouter } from 'expo-router';
import { BarChart3, ChevronRight, ClipboardCheck, History, MessageCircle, Pause, Play, Wrench } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { StatePanel } from '@/components/StatePanel';
import { SimpleMenuRow } from '@/components/shared/SimpleMenuRow';
import { WorkoutEntryButton } from '@/components/training/WorkoutEntryButton';
import { WorkoutEntryDialog } from '@/components/training/WorkoutEntryDialog';
import { goalDescription } from '@/components/training/WorkoutGoalProgress';
import { useWorkoutEntry } from '@/hooks/use-workout-entry';
import { countConfirmedWorkoutSets } from '@/services/training-cycle-service';
import { findWorkoutPlan, workoutSessionForPlan } from '@/services/workout-entry-service';
import { projectWorkoutGoals } from '@/services/workout-goal-service';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { radii, spacing, touchTargets, typography } = appearanceTokens;
const setupActions = [
  { label: '创建计划', path: '/plans/create' },
  { label: '挑选模板', path: '/templates' },
  { label: '导入计划', path: '/plans/import' },
] as const;

export default function TrainingScreen() {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const { width } = useWindowDimensions();
  const { entry, beginWorkout, beginFreeWorkout, beginPlanWorkout, startablePlanId, dialog, begin, closeDialog, startError } = useWorkoutEntry();

  const currentPlan = useUserStore((state) => findWorkoutPlan(state.plans, state.activePlanId));
  const nextSession = currentPlan && workoutSessionForPlan(currentPlan);
  const resuming = entry.kind === 'resume' ? entry : undefined;
  const planDraft = resuming?.draft.source === 'plan' ? resuming.draft : undefined;
  const sameSession = !!(planDraft && planDraft.planId === currentPlan?.id && planDraft.planSessionId === nextSession?.id);
  const goals = planDraft && projectWorkoutGoals(planDraft);
  const paused = !!resuming?.draft.pausedAt;
  const canSwitchDraft = resuming && !resuming.pendingSave && !paused;
  const showFreeEntry = entry.kind === 'start' || entry.kind === 'start-free' || (canSwitchDraft && !!planDraft);
  const switchPlanId = canSwitchDraft && resuming.draft.source === 'free' ? startablePlanId : undefined;
  const draftTitle = planDraft
    ? planDraft.planSnapshot?.sessionName.trim() || resuming?.session?.name.trim() || '计划训练'
    : '自由训练';
  const draftNote = resuming?.pendingSave ? ''
    : planDraft && (!resuming?.plan || resuming.plan.archivedAt || !resuming.session) ? '原计划不可用，仍可查看草稿'
      : goals ? goalDescription(goals)
        : resuming ? `草稿已确认 ${countConfirmedWorkoutSets(resuming.draft.exercises)} 组${planDraft ? ' · 开练目标未记录' : ''}` : '';
  const draftStatus = resuming?.pendingSave ? '待保存打卡' : paused ? '已暂停' : '训练中';
  const ResumeIcon = resuming?.pendingSave ? ClipboardCheck : paused ? Pause : Play;
  const planTitle = currentPlan?.name.trim() || (entry.kind === 'start-free' && entry.reason === 'archived' ? '计划已归档' : '还未启用计划');
  const raised = { backgroundColor: colors.surfaceRaised };
  const supporting = [typography.supporting, { color: colors.textSecondary }];

  return (
    <Screen scroll contentStyle={{ ...styles.content, paddingHorizontal: width <= 344 ? spacing.lg : spacing.page }}>
      <WorkoutEntryDialog state={dialog} error={startError} onClose={closeDialog} onBegin={begin} />
      <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>训练</Text>

      {entry.kind === 'restoring' ? <StatePanel kind="loading" title={entry.label} message="正在读取本机的计划和草稿。" /> : (
        <View style={[styles.plan, raised]}>
          <View style={styles.planHeading}>
            <Text accessibilityRole="header" style={[styles.planTitle, { color: colors.textPrimary }]}>{planTitle}</Text>
            <Pressable accessibilityRole="button" onPress={() => router.push('/plans')}
              style={({ pressed }) => [styles.manage, pressed && styles.pressed]}>
              <Text style={[styles.linkLabel, { color: colors.actionPrimary }]}>我的计划</Text>
              <ChevronRight size={16} color={colors.actionPrimary} accessible={false} />
            </Pressable>
          </View>
          {currentPlan && nextSession ? (
            !sameSession && <View style={styles.entryRow}>
              <View style={styles.entryCopy}>
                <Text style={[typography.label, { color: colors.textSecondary }]}>
                  下一练 · 第 {currentPlan.cycleNumber} 轮{nextSession.isDeload ? ' · 减量' : ''}
                </Text>
                <Text style={[styles.sessionName, { color: colors.textPrimary }]}>
                  {nextSession.name.trim() || `第 ${currentPlan.currentSessionIndex + 1} 练`}
                </Text>
              </View>
              {entry.kind === 'start' && <WorkoutEntryButton compact label={entry.label} icon={Play} onPress={beginWorkout} />}
            </View>
          ) : (
            <>
              {currentPlan && <Text style={supporting}>当前计划没有可用的下一练。</Text>}
              <View style={styles.setup}>
                {setupActions.map(({ label, path }, index) => (
                  <Pressable key={path} accessibilityRole="button" onPress={() => router.push(path)}
                    style={({ pressed }) => [
                      styles.setupAction,
                      index === 0 && { backgroundColor: colors.surfaceInset },
                      pressed && styles.pressed,
                    ]}>
                    <Text style={[styles.linkLabel, { color: colors.actionPrimary }]}>{label}</Text>
                  </Pressable>
                ))}
              </View>
            </>
          )}
          {resuming && (
            <View style={[styles.entryRow, styles.draft, { borderTopColor: colors.divider }]}>
              <View style={styles.entryCopy}>
                <Text style={[typography.label, { color: colors.textSecondary }]}>{draftStatus}</Text>
                <Text style={[styles.sessionName, { color: colors.textPrimary }]}>{draftTitle}</Text>
                {draftNote && <Text style={supporting}>{draftNote}</Text>}
              </View>
              <WorkoutEntryButton compact label={resuming.label} icon={ResumeIcon} onPress={beginWorkout} />
            </View>
          )}
          {startError && !dialog && <Text accessibilityRole="alert" accessibilityLiveRegion="polite"
            style={[typography.supporting, { color: colors.danger }]}>{startError}</Text>}
        </View>
      )}

      <View style={[styles.menu, raised]}>
        <SimpleMenuRow icon={BarChart3} label="训练复盘" onPress={() => router.push('/ai/analysis')} />
        <SimpleMenuRow icon={History} label="训练数据" onPress={() => router.push('/progress')} last />
      </View>
      <View style={[styles.menu, raised]}>
        {showFreeEntry && <SimpleMenuRow icon={Play} label="自由训练" onPress={beginFreeWorkout} />}
        {switchPlanId && <SimpleMenuRow icon={Play} label="开始计划训练" onPress={() => beginPlanWorkout(switchPlanId)} />}
        <SimpleMenuRow icon={MessageCircle} label="AI 健身问答" onPress={() => router.push('/ai/chat')} />
        <SimpleMenuRow icon={Wrench} label="训练工具" onPress={() => router.push('/training-tools')} last />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { alignSelf: 'center', width: '100%', maxWidth: 640, paddingTop: spacing.lg, gap: spacing.lg },
  title: { ...typography.title, fontWeight: '800' },
  plan: { borderRadius: radii.panel, paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.lg, gap: spacing.sm },
  planHeading: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  planTitle: { ...typography.section, fontSize: 22, lineHeight: 30, fontWeight: '700', flex: 1, minWidth: 0 },
  manage: { minHeight: touchTargets.minimum, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, maxWidth: '44%' },
  linkLabel: { ...typography.supporting, fontWeight: '600', flexShrink: 1 },
  entryRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.md },
  entryCopy: { flexGrow: 1, flexShrink: 1, flexBasis: 104, gap: spacing.xs },
  sessionName: { ...typography.body, fontWeight: '600' },
  draft: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.md },
  setup: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  setupAction: {
    minHeight: touchTargets.minimum, maxWidth: '100%', justifyContent: 'center',
    paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radii.control,
  },
  menu: { borderRadius: radii.panel, overflow: 'hidden' },
  pressed: { opacity: 0.72 },
});
