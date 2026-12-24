import { useNavigation } from 'expo-router';
import {
  ArrowDown, ArrowDownToLine, ArrowLeftRight, ArrowUp, BookOpen, Bot, History, Info, ListPlus, Plus, SkipForward, Trash2, X, type LucideIcon,
} from 'lucide-react-native';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { WORKOUT_CLOCK_REVERSED_MESSAGE, WORKOUT_SET_TYPE_LABELS, type WorkoutDraftEditResult, type WorkoutExerciseReference } from '@/services/training-cycle-service';
import { canUseWorkoutSetSides } from '@/services/workout-set-sides';
import { canGenerateWorkoutWarmups } from '@/services/workout-warmup-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutDraftExercise, WorkoutExerciseSetCommand, WorkoutExerciseSetScope, WorkoutSetDraft, WorkoutSetType } from '@/types/training';
import { useWorkoutKeyboardInset } from './use-workout-position';
import { WorkoutReferenceLink } from './WorkoutReferenceLink';
import { WorkoutSetEffortMenu } from './WorkoutSetEffortMenu';
import { WorkoutSetSidesMenu } from './WorkoutSetSidesRow';

const { radii, spacing, touchTargets, typography } = appearanceTokens;
const addTypes: readonly WorkoutSetType[] = ['working', 'warmup', 'drop', 'timed'];

export interface WorkoutExerciseActions {
  exercise: WorkoutDraftExercise;
  scope: WorkoutExerciseSetScope;
  name: string;
  showPlanSource: boolean;
  reference: WorkoutExerciseReference | undefined;
  onCommand: (command: WorkoutExerciseSetCommand) => WorkoutDraftEditResult;
  onAddSet: (type: WorkoutSetType) => WorkoutDraftEditResult;
  onRemove: (set: WorkoutSetDraft, remove: () => void) => void;
  onLegacyCompletion: (completed: boolean) => WorkoutDraftEditResult;
  onNoteChange: (note: string) => void;
  onOpenTeaching: (() => void) | undefined;
  customExercise?: boolean;
  onOpenHistory: () => void;
  onOpenAssistant?: () => void;
  onReplace: (() => void) | undefined;
  onMoveToEnd: (() => WorkoutDraftEditResult) | undefined;
  onDissolveSuperset?: () => WorkoutDraftEditResult;
  onMoveUp: (() => WorkoutDraftEditResult) | undefined;
  onMoveDown: (() => WorkoutDraftEditResult) | undefined;
  onRemoveExercise: (() => WorkoutDraftEditResult) | undefined;
  onAddExercise: () => void;
}

function Option({ label, icon: Icon, accessibleLabel, onPress, danger = false }: {
  label: string;
  icon?: LucideIcon;
  accessibleLabel?: string;
  onPress: () => void;
  danger?: boolean;
}) {
  const { theme: { colors } } = useAppearance();
  const color = danger ? colors.danger : colors.actionPrimary;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibleLabel ?? label} onPress={onPress}
      style={({ pressed }) => [styles.option, pressed && styles.pressed]}>
      {Icon && <Icon size={17} color={color} accessible={false} />}
      <Text style={[styles.label, { color }]}>{label}</Text>
    </Pressable>
  );
}

function OptionsGroup({ title, children }: { title: string; children: ReactNode }) {
  const { theme: { colors } } = useAppearance();
  return <View style={[styles.group, { borderColor: colors.divider }]}>
    <Text accessibilityRole="header" style={[typography.label, { color: colors.textSecondary }]}>{title}</Text>
    {children}
  </View>;
}

export function WorkoutExerciseOptions({
  exercise, scope, name, reference, showPlanSource, onCommand, onAddSet, onRemove, onLegacyCompletion, onNoteChange,
  onOpenTeaching, customExercise, onOpenHistory, onOpenAssistant, onReplace, onMoveToEnd, onDissolveSuperset, onMoveUp, onMoveDown,
  onRemoveExercise, onAddExercise, mode, onClose, onWarmup, onBatch,
}: WorkoutExerciseActions & {
  mode: 'options' | 'add'; onClose: (restoreFocus: boolean) => void; onWarmup: () => void; onBatch: (() => string | undefined) | undefined;
}) {
  const { theme: { colors } } = useAppearance();
  const catalog = useExerciseCatalog();
  const keyboardInset = useWorkoutKeyboardInset();
  const navigation = useNavigation();
  const closeButton = useRef<View>(null);
  const [error, setError] = useState<string>();
  const [showDelete, setShowDelete] = useState(false);
  const options = mode === 'options';
  const title = options ? '动作选项' : '添加一组';
  const skipped = exercise.finish === 'skipped';
  const legacy = exercise.sets.length ? undefined : exercise.legacyAggregate;
  const canSkip = !skipped && !legacy?.completed && exercise.sets.every((set) => set.confirmedAt === undefined);
  const removableSets = !skipped ? exercise.sets : [];
  const sides = options && !exercise.finish ? exercise.sets.flatMap((set, index) =>
    set.confirmedAt === undefined && canUseWorkoutSetSides(exercise.exerciseId, set.type, catalog) ? [{ set, index }] : []) : [];

  // 查看上次记录也会离开本页，返回时不再遮住原来的输入。
  useEffect(() => navigation.addListener('blur', () => onClose(false)), [navigation, onClose]);
  const dismiss = () => onClose(true);
  const open = (action: () => void) => {
    Keyboard.dismiss();
    onClose(false);
    action();
  };
  const complete = (result: WorkoutDraftEditResult) => {
    if (result.status !== 'blocked') dismiss();
    else if (result.message !== WORKOUT_CLOCK_REVERSED_MESSAGE) setError(result.message);
  };
  return (
    <Modal visible transparent animationType="fade" onRequestClose={dismiss}
      onShow={() => { if (Platform.OS === 'web') closeButton.current?.focus(); }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.viewport}>
        <Screen modal style={{ backgroundColor: colors.scrim, marginBottom: keyboardInset }} contentStyle={styles.backdrop}>
          <Pressable accessible={false} tabIndex={-1} onPress={dismiss} style={StyleSheet.absoluteFill} />
          <View role="dialog" accessibilityViewIsModal accessibilityLabel={`${title}，${name}`}
            style={[styles.sheet, { backgroundColor: colors.surfaceRaised }]}>
            <View style={[styles.top, { borderColor: colors.divider }]}>
              <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>{title} · {name}</Text>
              <Pressable ref={closeButton} accessibilityRole="button" accessibilityLabel={`关闭${title}`} onPress={dismiss} style={styles.close}>
                <X size={20} color={colors.actionPrimary} />
              </Pressable>
            </View>
            {error ? <Text accessibilityRole="alert" style={[styles.error, { color: colors.danger }]}>{error}</Text> : null}
            <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={styles.body}>
              {options && <>
                <OptionsGroup title="本次训练">
                  {onBatch && <Option label="一次填几组" icon={ListPlus} onPress={() => {
                    const issue = onBatch();
                    if (issue) setError(issue);
                    else onClose(false);
                  }} />}
                  {onReplace && <Option label="仅本次替换" icon={ArrowLeftRight} onPress={() => open(onReplace)} />}
                  {canSkip && <Option label="跳过本动作" icon={SkipForward} onPress={() => complete(onCommand({ ...scope, kind: 'skip' }))} />}
                  {onMoveToEnd && <Option label={onDissolveSuperset ? '退出超级组并移到最后' : '移到最后'}
                    icon={ArrowDownToLine} onPress={() => complete(onMoveToEnd())} />}
                  {onMoveUp && <Option label="上移" accessibleLabel={`上移，${name}`} icon={ArrowUp} onPress={() => complete(onMoveUp())} />}
                  {onMoveDown && <Option label="下移" accessibleLabel={`下移，${name}`} icon={ArrowDown} onPress={() => complete(onMoveDown())} />}
                  {onDissolveSuperset && <Option label="仅本次解组" onPress={() => complete(onDissolveSuperset())} />}
                  <Option label={showPlanSource ? '临时添加动作' : '添加动作'} icon={Plus} onPress={() => open(onAddExercise)} />
                </OptionsGroup>
                <OptionsGroup title="组与备注">
                  <TextInput accessibilityLabel={`${name}备注`} defaultValue={exercise.note ?? ''} onChangeText={onNoteChange}
                    placeholder="备注（可选）" placeholderTextColor={colors.textSecondary}
                    style={[styles.input, { color: colors.textPrimary, borderColor: colors.controlBorder }]} />
                  {sides.length ? <WorkoutSetSidesMenu rows={sides} onToggle={(setId, enabled) => {
                    const result = onCommand({ ...scope, kind: 'set-side-mode', setId, enabled });
                    if (result.status !== 'blocked') dismiss();
                    return result;
                  }} /> : null}
                  {!skipped && exercise.sets.length > 0 && <WorkoutSetEffortMenu sets={exercise.sets} onSave={(setId, effort) => {
                    const result = onCommand({ ...scope, kind: 'edit', setId, patch: { effort } });
                    return result.status === 'blocked' ? result.message : undefined;
                  }} />}
                  {legacy && <Option label={legacy.completed ? '撤销旧完成记录' : '恢复旧完成记录'}
                    onPress={() => complete(onLegacyCompletion(!legacy.completed))} />}
                  {!skipped && addWorkoutGroup()}
                </OptionsGroup>
                <OptionsGroup title="查阅">
                  {onOpenAssistant && <Option label="训练助手" icon={Bot} onPress={() => open(onOpenAssistant)} />}
                  {onOpenTeaching && <Option label={customExercise ? '查看动作详情' : '查看教学'} icon={customExercise ? Info : BookOpen}
                    onPress={() => open(onOpenTeaching)} />}
                  <Option label="动作历史" accessibleLabel={`动作历史，${name}`} icon={History} onPress={() => open(onOpenHistory)} />
                  {reference && <WorkoutReferenceLink title="查看上次记录" name={name} reference={reference} showDate />}
                </OptionsGroup>
                {(removableSets.length > 0 || onRemoveExercise) && <View style={[styles.group, { borderColor: colors.divider }]}>
                  <Pressable accessibilityRole="button" accessibilityState={{ expanded: showDelete }} aria-expanded={showDelete}
                    onPress={() => setShowDelete(!showDelete)} style={({ pressed }) => [styles.option, pressed && styles.pressed]}>
                    <Trash2 size={17} color={colors.danger} accessible={false} />
                    <Text style={[styles.label, { color: colors.danger }]}>{onRemoveExercise ? '删除组或动作' : '删除组'}</Text>
                  </Pressable>
                  {showDelete && <>
                    {removableSets.map((set, index) => (
                      <Option key={set.id} label={`删除第 ${index + 1} 组`} accessibleLabel={`删除${name}第 ${index + 1} 组`} icon={Trash2} danger
                        onPress={() => onRemove(set, () => complete(onCommand({
                          ...scope, kind: 'remove', setId: set.id,
                          allowConfirmed: set.confirmedAt !== undefined || Boolean(set.split?.left.confirmed || set.split?.right.confirmed),
                        })))} />
                    ))}
                    {onRemoveExercise && <Option label="删除动作" accessibleLabel={`删除动作，${name}`}
                      icon={Trash2} danger onPress={() => complete(onRemoveExercise())} />}
                  </>}
                </View>}
              </>}
              {!options && !skipped && addWorkoutGroup()}
            </ScrollView>
          </View>
        </Screen>
      </KeyboardAvoidingView>
    </Modal>
  );

  function addWorkoutGroup() {
    return <View style={styles.types}>
      {addTypes.map((type) => (
        <Pressable key={type} accessibilityRole="button" accessibilityLabel={`添加${WORKOUT_SET_TYPE_LABELS[type]}组，${name}`}
          onPress={() => complete(onAddSet(type))} style={[styles.type, { backgroundColor: colors.surfaceInset }]}>
          <Text style={[styles.label, { color: colors.actionPrimary }]}>{WORKOUT_SET_TYPE_LABELS[type]}</Text>
        </Pressable>
      ))}
      {canGenerateWorkoutWarmups(exercise) && <Option label="热身组辅助" onPress={() => open(onWarmup)} />}
    </View>;
  }
}

const styles = StyleSheet.create({
  viewport: { flex: 1 },
  backdrop: { justifyContent: 'flex-end' },
  sheet: { maxHeight: '92%', width: '100%', maxWidth: 640, alignSelf: 'center', borderTopLeftRadius: radii.modal,
    borderTopRightRadius: radii.modal, paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  top: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingBottom: spacing.xs, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { ...typography.section, flex: 1, paddingLeft: spacing.xs },
  close: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: 'center', justifyContent: 'center' },
  error: { ...typography.supporting, paddingTop: spacing.sm },
  body: { paddingVertical: spacing.sm, gap: spacing.xs },
  group: { borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: spacing.xs, gap: spacing.xs },
  option: { minHeight: touchTargets.minimum, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.xs, gap: spacing.sm },
  pressed: { opacity: 0.7 },
  label: { ...typography.supporting, fontWeight: '600', flexShrink: 1 },
  input: { ...typography.body, borderWidth: 1, borderRadius: radii.small, minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
  types: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingVertical: spacing.xs },
  type: { flexGrow: 1, minWidth: 56, minHeight: touchTargets.minimum, alignItems: 'center', justifyContent: 'center', borderRadius: radii.small },
});
