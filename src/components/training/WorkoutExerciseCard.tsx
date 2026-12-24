import { useNavigation } from 'expo-router';
import { BookOpen, ChevronDown, ChevronUp, Ellipsis, Info, Plus } from 'lucide-react-native';
import { useRef, useState, type ReactNode } from 'react';
import { Keyboard, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { canApplyBarbellLoad, type BarbellLoadChoice, type BarbellPlateInput } from '@/services/barbell-plate-service';
import {
  isWorkoutDraftExerciseCompleted, workoutDraftExerciseSummary, workoutExerciseSetProgress, workoutSetSequence, WORKOUT_CLOCK_REVERSED_MESSAGE,
  type WorkoutDraftEditResult, type WorkoutSetReuse,
} from '@/services/training-cycle-service';
import type { WorkoutWarmupInput } from '@/services/workout-warmup-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutDraft, WorkoutDraftExercise, WorkoutSetDraft } from '@/types/training';
import { useWorkoutBatchEntry } from './use-workout-batch-entry';
import type { WorkoutInputNavigation } from './use-workout-input-navigation';
import { WorkoutBatchEntry } from './WorkoutBatchEntry';
import { WorkoutReferenceLink } from './WorkoutReferenceLink';
import { WorkoutExerciseOptions, type WorkoutExerciseActions } from './WorkoutExerciseOptions';
import { WorkoutSetRow, type WorkoutSetTargetReference } from './WorkoutSetRow';
import type { ActiveTrial } from './WorkoutTrialAction';
import { WorkoutSetSidesRow } from './WorkoutSetSidesRow';
import { WorkoutWarmupAssistant } from './WorkoutWarmupAssistant';

const { radii, spacing, touchTargets, typography } = appearanceTokens;

interface WorkoutExerciseCardProps extends WorkoutExerciseActions {
  expanded: boolean;
  viewedSetId: string | undefined;
  allSets: boolean;
  onViewSet: (setId: string) => void;
  onToggleSets: () => void;
  onReuse: (proposal: WorkoutSetReuse) => WorkoutDraftEditResult;
  goalDetail: string | undefined;
  onToggle: (() => void) | undefined;
  currentSetId: string | undefined;
  showFirstWorkingHelp: boolean;
  canRepeatWorkingSet: boolean;
  registerConfirm: (setId: string, confirm: (() => boolean) | null) => void;
  registerAnchor: (id: string, node: View | null) => void;
  onAnchorLayout: () => void;
  restControls: ReactNode;
  targetReference?: WorkoutSetTargetReference;
  activeTrial?: ActiveTrial | undefined;
  batchDraft: WorkoutDraft | undefined;
  inputLocked: boolean;
  inputNavigation: WorkoutInputNavigation;
  onApplyWarmups: (expected: WorkoutDraftExercise, input: WorkoutWarmupInput) => WorkoutDraftEditResult;
  onApplyBarbellLoad: (expected: WorkoutSetDraft, input: BarbellPlateInput, choice: BarbellLoadChoice) => WorkoutDraftEditResult;
}

export function WorkoutExerciseCard(props: WorkoutExerciseCardProps) {
  const {
    exercise, scope, name, expanded, showPlanSource, goalDetail, onToggle, currentSetId, viewedSetId, allSets, onViewSet,
    onToggleSets, registerConfirm, registerAnchor, onAnchorLayout, reference, targetReference, activeTrial, restControls, inputNavigation,
    onCommand, onReuse, onApplyWarmups, onApplyBarbellLoad, onOpenTeaching, customExercise, onDissolveSuperset, onAddSet, canRepeatWorkingSet,
  } = props;
  const navigation = useNavigation();
  const { theme: { colors } } = useAppearance();
  const catalog = useExerciseCatalog();
  const exerciseLinkLabel = customExercise ? '查看动作详情' : '查看教学';
  const ExerciseLinkIcon = customExercise ? Info : BookOpen;
  const [menu, setMenu] = useState<'add' | 'options' | null>(null);
  const [showWarmupAssistant, setShowWarmupAssistant] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const optionsButton = useRef<View>(null);
  const addButton = useRef<View>(null);
  const menuTrigger = useRef<'add' | 'options'>('options');
  const batch = useWorkoutBatchEntry(props.batchDraft, exercise, currentSetId, viewedSetId, optionsButton);
  const progress = workoutExerciseSetProgress(exercise);
  const done = isWorkoutDraftExerciseCompleted(exercise);
  const lastSet = exercise.sets.at(-1);
  const repeat = canRepeatWorkingSet && done && !exercise.finish && lastSet?.type === 'working' && !lastSet.split;
  const addLabel = repeat ? '再加一组' : '添加一组';
  const skipped = exercise.finish === 'skipped';
  const legacy = exercise.sets.length === 0 ? exercise.legacyAggregate : undefined;
  const summary = workoutDraftExerciseSummary(exercise);
  const legacyValues = [
    summary.actualSets === undefined ? null : `${summary.actualSets} 有效组`,
    summary.actualWeightKg === undefined ? null : `${summary.actualWeightKg} kg`,
    summary.actualReps === undefined ? null : `${summary.actualReps} 次`,
  ].filter(Boolean).join(' · ');
  const report = (result: WorkoutDraftEditResult) => {
    setError(result.status === 'blocked' && result.message !== WORKOUT_CLOCK_REVERSED_MESSAGE ? result.message : null);
    return result.status !== 'blocked';
  };
  const openMenu = (value: 'add' | 'options') => {
    Keyboard.dismiss();
    menuTrigger.current = value;
    setMenu(value);
  };
  const returnToMenuTrigger = () => {
    if (Platform.OS !== 'web') return;
    const button = menuTrigger.current === 'options' ? optionsButton : addButton;
    requestAnimationFrame(() => { if (navigation.isFocused()) button.current?.focus(); });
  };
  const canExpandSets = expanded && !skipped && (allSets || exercise.sets.filter((set) => set.confirmedAt === undefined).length > 1);
  const status = (
    <Text accessibilityLiveRegion={expanded ? 'polite' : 'none'} style={[styles.label, styles.status, { color: done ? colors.success : colors.textSecondary }]}>
      {legacy ? (legacy.completed ? '旧版汇总 · 已完成' : '旧版汇总') : [
        showPlanSource && (exercise.source?.kind === 'replacement' ? '本次替换' : exercise.source?.kind === 'temporary' ? '临时动作' : null),
        onDissolveSuperset ? '超级组' : null,
        skipped ? '已跳过' : progress.status === 'partial' ? '部分完成' : done ? '已记录' : null,
        `已确认 ${progress.confirmedSets.length} 组`,
      ].filter(Boolean).join(' · ')}
    </Text>
  );
  const identity = (
    <View style={styles.identity}>
      <Text accessibilityRole="header" style={[styles.name, { color: colors.textPrimary }]}>{name}</Text>
      {!canExpandSets && status}
    </View>
  );
  return (
    <View ref={(node) => { registerAnchor(exercise.exerciseInstanceId, node); }} collapsable={false}
      onLayout={onAnchorLayout} style={[styles.card, { backgroundColor: colors.surfaceRaised }]}>
      <View style={styles.header}>
        {onToggle ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`${expanded ? '收起' : '展开'}${name}`}
            accessibilityState={{ expanded }} aria-expanded={expanded} onPress={onToggle} style={styles.identityButton}>
            {identity}
            {expanded ? <ChevronUp size={18} color={colors.actionPrimary} /> : <ChevronDown size={18} color={colors.actionPrimary} />}
          </Pressable>
        ) : identity}
        {expanded && onOpenTeaching && (
          <Pressable accessibilityRole="button" accessibilityLabel={`${exerciseLinkLabel}，${name}`} onPress={onOpenTeaching} style={styles.icon}>
            <ExerciseLinkIcon size={18} color={colors.actionPrimary} />
          </Pressable>
        )}
        {expanded && <Pressable
          ref={optionsButton}
          accessibilityRole="button" accessibilityLabel={`动作选项，${name}`} accessibilityState={{ expanded: menu === 'options' }}
          aria-expanded={menu === 'options'} onPress={() => openMenu('options')} style={styles.icon}
        >
          <Ellipsis size={22} color={colors.actionPrimary} />
        </Pressable>}
      </View>
      <View style={[styles.body, !expanded && styles.hidden]} accessibilityElementsHidden={!expanded}
        importantForAccessibility={expanded ? 'auto' : 'no-hide-descendants'}>
        {canExpandSets && (
          <View style={styles.setHeader}>
            {status}
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: allSets }} aria-expanded={allSets}
              onPress={onToggleSets} style={styles.textAction}>
              {allSets ? <ChevronUp size={16} color={colors.actionPrimary} /> : <ChevronDown size={16} color={colors.actionPrimary} />}
              <Text style={[styles.actionLabel, { color: colors.actionPrimary }]}>{allSets ? '收起全部组' : '展开全部组'}</Text>
            </Pressable>
          </View>
        )}
        {error && <Text accessibilityLiveRegion="polite" style={[styles.label, { color: colors.danger }]}>{error}</Text>}
        {batch.receipt && <View>
          <View style={styles.actions}>
            <Text style={[styles.label, { color: colors.textPrimary }]} accessibilityLiveRegion="polite">
              已填入 {batch.receipt.ids.length} 组，尚未确认
            </Text>
            <Pressable accessibilityRole="button" onPress={() => void batch.undo()} disabled={props.inputLocked} style={styles.textAction}>
              <Text style={[styles.actionLabel, { color: colors.actionPrimary }]}>撤销本次填入</Text>
            </Pressable>
          </View>
          {batch.undoError && <Text accessibilityRole="alert" style={[styles.label, { color: colors.danger }]}>{batch.undoError}</Text>}
        </View>}
        {goalDetail && <Text style={[styles.label, { color: colors.textSecondary }]}>{goalDetail}</Text>}
        {legacy && legacyValues.length > 0 && <Text style={[styles.label, { color: colors.textSecondary }]}>{legacyValues}</Text>}
        {skipped && <Pressable accessibilityRole="button" onPress={() => report(onCommand({ ...scope, kind: 'reopen' }))} style={styles.textAction}>
          <Text style={[styles.actionLabel, { color: colors.actionPrimary }]}>恢复此动作</Text>
        </Pressable>}
        <View style={[styles.body, skipped && styles.hidden]} accessibilityElementsHidden={skipped}
          importantForAccessibility={skipped ? 'no-hide-descendants' : 'auto'}>
          {exercise.sets.map((set, index) => {
            const previousIndex = workoutSetSequence(scope, set.id) ?? index;
            const row = {
              exercise, expanded: expanded && !skipped && (allSets || viewedSetId === set.id), onExpand: () => onViewSet(set.id),
              navigation: inputNavigation, inputLocked: props.inputLocked,
              ...(currentSetId === set.id && (!activeTrial || activeTrial.assessment.status === 'skipped') ? { onReuse } : {}),
            };
            return (
              <View key={set.id} ref={(node) => { registerAnchor(set.id, node); }} collapsable={false} onLayout={onAnchorLayout}>
                {set.split ? (
                  <WorkoutSetSidesRow {...row} set={set} split={set.split} index={index} exerciseName={name}
                    current={currentSetId === set.id} scope={scope} onCommand={onCommand} registerConfirm={registerConfirm}
                    reference={reference} referenceIndex={previousIndex}
                  />
                ) : (
                  <WorkoutSetRow {...row}
                    registerBatchInput={batch.register}
                    {...(batch.receipt ? { onInputChange: batch.invalidate } : {})}
                    set={set} index={index} exerciseName={name} variant={currentSetId === set.id ? 'current' : 'compact'}
                    showFirstWorkingHelp={props.showFirstWorkingHelp && currentSetId === set.id}
                    registerConfirm={registerConfirm}
                    reference={reference} referenceIndex={previousIndex}
                    {...(currentSetId === set.id && activeTrial ? { activeTrial } : {})}
                    {...(currentSetId === set.id && targetReference ? { targetReference } : {})}
                    {...(canApplyBarbellLoad(exercise, set, catalog) ? { onApplyBarbellLoad } : {})}
                    onConfirm={(patch) => report(onCommand({ ...scope, kind: 'confirm', setId: set.id, confirmedAt: new Date().toISOString(), patch }))}
                    onUndo={() => report(onCommand({ ...scope, kind: 'undo', setId: set.id }))}
                    onEdit={(patch) => report(onCommand({ ...scope, kind: 'edit', setId: set.id, patch }))}
                  />
                )}
              </View>
            );
          })}
          {!exercise.sets.length && !legacy && <Text style={[styles.label, { color: colors.textSecondary }]}>暂无训练组</Text>}
          {reference?.summary ? <WorkoutReferenceLink reference={reference} name={name} showDate /> : null}
          <View style={styles.actions}>
            <Pressable
              ref={addButton} key={addLabel} accessibilityRole="button" accessibilityLabel={`${addLabel}，${name}`}
              accessibilityState={repeat ? {} : { expanded: menu === 'add' }} aria-expanded={repeat ? undefined : menu === 'add'}
              onPress={() => { if (repeat) report(onAddSet('working')); else openMenu('add'); }} style={styles.textAction}
            >
              <Plus size={17} color={colors.actionPrimary} />
              <Text style={[styles.actionLabel, { color: colors.actionPrimary }]}>{addLabel}</Text>
            </Pressable>
            {(progress.status === 'partial' || (progress.status === 'in-progress' && progress.confirmedSets.length > 0)) && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${progress.status === 'partial' ? '继续此动作' : '按已做组结束此动作'}，${name}`}
                onPress={() => report(onCommand({ ...scope, kind: progress.status === 'partial' ? 'reopen' : 'finish-partial' }))}
                style={styles.textAction}
              >
                <Text style={[styles.actionLabel, { color: colors.actionPrimary }]}>
                  {progress.status === 'partial' ? '继续此动作' : '按已做组结束此动作'}
                </Text>
              </Pressable>
            )}
          </View>
          {restControls}
        </View>
      </View>
      {expanded && menu && (
        <WorkoutExerciseOptions {...props} mode={menu} onClose={(restoreFocus) => {
          setMenu(null);
          if (restoreFocus) returnToMenuTrigger();
        }} onWarmup={() => setShowWarmupAssistant(true)}
          onBatch={props.batchDraft ? batch.open : undefined} />
      )}
      {batch.source && expanded && (
        <WorkoutBatchEntry source={batch.source} exercise={exercise} trial={activeTrial} check={batch.check}
          onClose={batch.close} onSaved={batch.saved} />
      )}
      {expanded && showWarmupAssistant && (
        <WorkoutWarmupAssistant exercise={exercise} scope={scope} onApply={onApplyWarmups} onClose={() => {
          setShowWarmupAssistant(false);
          setMenu(null);
          returnToMenuTrigger();
        }} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.panel, padding: spacing.sm, gap: spacing.xs },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingLeft: spacing.xs },
  identity: { flex: 1, paddingVertical: spacing.xs, justifyContent: 'center' },
  status: { flexShrink: 1 },
  setHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs,
    paddingLeft: spacing.xs },
  identityButton: { flex: 1, minHeight: touchTargets.minimum, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  body: { gap: spacing.sm },
  hidden: { display: 'none' },
  name: { ...typography.section, fontWeight: '700' },
  label: typography.supporting,
  icon: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: 'center', justifyContent: 'center' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: spacing.sm },
  textAction: { minHeight: touchTargets.minimum, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.xs, gap: spacing.xs },
  actionLabel: { ...typography.supporting, fontWeight: '600', flexShrink: 1 },
});
