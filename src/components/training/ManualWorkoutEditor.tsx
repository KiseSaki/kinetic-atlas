import { ArrowLeft, ChevronDown, ChevronRight, ClipboardList, Plus, X } from 'lucide-react-native';
import { useMemo, useRef, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { screenBottomPadding } from '@/components/screen-layout';
import { ActionButton } from '@/components/shared/ActionButton';
import { SimpleMenuRow } from '@/components/shared/SimpleMenuRow';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { toLocalDateKey } from '@/services/calendar-service';
import {
  appendManualWorkoutExercise, applyManualWorkoutSetCommand, createManualWorkoutDraft, isManualWorkoutDateAvailable, reviewManualWorkoutDraft,
} from '@/services/manual-workout-service';
import { trainingLogsForDate } from '@/services/statistics-service';
import { WORKOUT_SET_TYPE_LABELS } from '@/services/training-cycle-service';
import { selectEffectiveWorkoutLogs, useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { LocalDateKey, ManualWorkoutDraft, PlanSession, WorkoutExerciseSetCommand, WorkoutLog, WorkoutSetType } from '@/types/training';
import { workoutLogTitle } from './workout-log-display';
import { useWorkoutInputNavigation } from './use-workout-input-navigation';
import { useWorkoutKeyboardInset } from './use-workout-position';
import { WorkoutExercisePicker } from './WorkoutExercisePicker';
import { WorkoutSetRow } from './WorkoutSetRow';

const { layout, radii, spacing, touchTargets, typography } = appearanceTokens;
const types: readonly WorkoutSetType[] = ['working', 'warmup', 'drop', 'timed'];
const reviewStatus = { complete: '完整', partial: '部分完成', unconfirmed: '待确认', 'not-started': '未做', skipped: '已跳过' } as const;
type Mode = 'choose' | 'edit' | 'pick' | 'review';
type DraftEdit = ReturnType<typeof applyManualWorkoutSetCommand>;

export function ManualWorkoutEditor({ date, onClose, onSaved }: {
  date: LocalDateKey;
  onClose: () => void;
  onSaved: (logId: string) => void;
}) {
  const { theme: { colors } } = useAppearance();
  const { width } = useWindowDimensions();
  const gutter = width <= layout.compactWidth ? spacing.lg : spacing.page;
  const plans = useUserStore((state) => state.plans);
  const catalog = useExerciseCatalog();
  const profile = useUserStore((state) => state.profile);
  const logs = useUserStore(selectEffectiveWorkoutLogs);
  const saveManualWorkout = useUserStore((state) => state.saveManualWorkout);
  const dayLogs = useMemo(() => trainingLogsForDate(logs, date), [date, logs]);
  const keyboardInset = useWorkoutKeyboardInset();
  const [mode, setMode] = useState<Mode>('choose');
  const [draft, setDraft] = useState<ManualWorkoutDraft | null>(null);
  const [referenceName, setReferenceName] = useState('');
  const [planId, setPlanId] = useState<string>();
  const [expandedExercise, setExpandedExercise] = useState<string>();
  const [openGroupMenu, setOpenGroupMenu] = useState<string>();
  const [error, setError] = useState('');
  const [reviewedLogs, setReviewedLogs] = useState<WorkoutLog[]>([]);
  const [reviewedDraft, setReviewedDraft] = useState<ManualWorkoutDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const scroll = useRef<ScrollView>(null);
  const current = useRef<ManualWorkoutDraft | null>(null);
  const inputNavigation = useWorkoutInputNavigation(draft?.exercises);
  const review = useMemo(() => draft ? reviewManualWorkoutDraft(draft) : null, [draft]);
  const reviewed = useMemo(() => reviewedDraft ? reviewManualWorkoutDraft(reviewedDraft) : null, [reviewedDraft]);
  const today = toLocalDateKey(new Date());
  const expiredDate = !isManualWorkoutDateAvailable(date, today);
  const header = mode === 'pick' ? '添加补录动作' : mode === 'review' ? '补录预览' : '补录训练';
  const canReturn = mode === 'pick' || mode === 'review' || (mode === 'choose' && !!planId);

  const changeMode = (value: Mode) => {
    setError('');
    setMode(value);
  };
  const moveScrollTop = () => requestAnimationFrame(() => scroll.current?.scrollTo({ y: 0, animated: false }));
  const goBack = () => {
    if (saving.current) return;
    if (mode === 'pick' || mode === 'review') changeMode('edit');
    else if (mode === 'choose' && planId) setPlanId(undefined);
    else onClose();
  };
  const start = (reference?: PlanSession, name = '') => {
    if (expiredDate) return;
    const next = createManualWorkoutDraft(date, reference, undefined, catalog);
    current.current = next;
    setDraft(next);
    setReferenceName(name);
    setExpandedExercise(next.exercises[0]?.exerciseInstanceId);
    changeMode('edit');
    moveScrollTop();
  };
  const update = (result: DraftEdit) => {
    if (result.status === 'blocked') {
      setError(result.message);
      return false;
    }
    setError('');
    if (result.status === 'changed') {
      current.current = result.draft;
      setDraft(result.draft);
    }
    return true;
  };
  const command = (input: WorkoutExerciseSetCommand) => {
    if (!current.current || saving.current) return false;
    return update(applyManualWorkoutSetCommand(current.current, input));
  };
  const addExercise = (exerciseId: string) => {
    if (!current.current) return '这份补录编辑已关闭。';
    const result = appendManualWorkoutExercise(current.current, exerciseId, catalog);
    if (result.status === 'blocked') return result.message;
    update(result);
    setExpandedExercise(result.draft.exercises.at(-1)?.exerciseInstanceId);
    changeMode('edit');
    requestAnimationFrame(() => scroll.current?.scrollToEnd({ animated: false }));
    return undefined;
  };
  const openReview = () => {
    const snapshot = current.current;
    if (!snapshot || !reviewManualWorkoutDraft(snapshot).canComplete || expiredDate) return;
    Keyboard.dismiss();
    setReviewedDraft(snapshot);
    setReviewedLogs(trainingLogsForDate(selectEffectiveWorkoutLogs(useUserStore.getState()), date));
    changeMode('review');
    moveScrollTop();
  };
  const submit = async () => {
    if (!reviewedDraft || !reviewed?.canComplete || saving.current || mode !== 'review') return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await saveManualWorkout(reviewedDraft, reviewedLogs.map(({ id }) => id));
      if (result.status === 'conflict') {
        setReviewedLogs(result.existingLogs);
        setError('当天的训练记录已变化，请核对后重新确认。');
      } else if (result.status === 'blocked') setError(result.message);
      else onSaved(result.logId);
    } catch {
      setError('补录尚未保存，请重试。');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  const keyboard = {
    ...inputNavigation,
    focus: (key: string) => {
      const setId = key.slice(0, key.lastIndexOf('/'));
      const item = draft?.exercises.find((exercise) => exercise.sets.some((set) => set.id === setId));
      if (item && item.exerciseInstanceId !== expandedExercise) {
        setExpandedExercise(item.exerciseInstanceId);
        requestAnimationFrame(() => inputNavigation.focus(key));
      } else inputNavigation.focus(key);
    },
  };
  const shownLogs = mode === 'review' ? reviewedLogs : dayLogs;
  const referencePlans = plans.filter(({ sessions }) => sessions.length > 0);
  const referenceSessions = planId ? referencePlans.find(({ id }) => id === planId)?.sessions ?? [] : [];

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={goBack}>
      <Screen modal contentStyle={styles.center}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.viewport, { marginBottom: keyboardInset }]}>
          <View style={[styles.header, { paddingHorizontal: gutter, borderBottomColor: colors.divider }]}>
            <Text accessibilityRole="header" style={[styles.headerTitle, { color: colors.textPrimary }]}>{header}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={canReturn ? '返回' : '取消补录'}
              accessibilityState={{ disabled: busy }} disabled={busy} onPress={goBack} style={styles.headerAction}>
              {canReturn ? <ArrowLeft size={20} color={colors.textSecondary} accessible={false} /> : <X size={20} color={colors.textSecondary} accessible={false} />}
            </Pressable>
          </View>
          {mode === 'pick' && <WorkoutExercisePicker visible embedded manualEntry kind="add" profile={profile} onClose={goBack} onPick={addExercise} />}
          <ScrollView ref={scroll} style={[styles.scroll, mode === 'pick' && styles.hidden]} contentContainerStyle={[styles.body, { paddingHorizontal: gutter }]}
            accessibilityElementsHidden={mode === 'pick'} importantForAccessibility={mode === 'pick' ? 'no-hide-descendants' : 'auto'}
            keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
            <View style={styles.context}>
              <Text style={[typography.section, { color: colors.textPrimary }]}>{date}</Text>
              {expiredDate ? <Text accessibilityRole="alert" style={[typography.body, { color: colors.danger }]}>请选择今天或更早的日期补录。</Text>
                : mode === 'choose' && <Text style={[typography.supporting, { color: colors.textSecondary }]}>补录计入训练历史，不推进计划。</Text>}
              {mode !== 'review' && shownLogs.length > 0 && <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.textSecondary }]}>
                当天已有 {shownLogs.length} 次训练
              </Text>}
            </View>
            {mode === 'choose' && !expiredDate && (
              <View style={styles.section}>
                {!planId && <ManualButton label="空白录入" tone="primary" onPress={() => start()} />}
                {referencePlans.length > 0 && (
                  <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>{planId ? '参考单元' : '参考计划'}</Text>
                )}
                {referencePlans.length > 0 && <SurfaceGroup>
                  {!planId ? referencePlans.map((plan, index) => (
                    <SimpleMenuRow key={plan.id} icon={ClipboardList} label={plan.name} last={index === referencePlans.length - 1}
                      onPress={() => { setPlanId(plan.id); moveScrollTop(); }} />
                  )) : referenceSessions.map((session, index) => {
                    const label = session.name.trim() || `第 ${session.order + 1} 练`;
                    return <SimpleMenuRow key={session.id} icon={ClipboardList} label={label} last={index === referenceSessions.length - 1}
                      onPress={() => start(session, label)} />;
                  })}
                </SurfaceGroup>}
              </View>
            )}
            {draft && (
              <View style={[styles.section, mode !== 'edit' && styles.hidden]} accessibilityElementsHidden={mode !== 'edit'}
                importantForAccessibility={mode === 'edit' ? 'auto' : 'no-hide-descendants'}>
                {referenceName ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                  参考单元 · {referenceName}。请确认每组的实际数据。
                </Text> : null}
                {draft.exercises.map((exercise) => {
                  const name = exercise.chineseNameSnapshot;
                  const scope = { draftId: draft.entryId, exerciseInstanceId: exercise.exerciseInstanceId };
                  const expanded = expandedExercise === exercise.exerciseInstanceId;
                  const choosingSetType = openGroupMenu === exercise.exerciseInstanceId;
                  return (
                    <View key={exercise.exerciseInstanceId} style={[styles.exercise, { backgroundColor: colors.surfaceRaised }]}>
                      <Pressable accessibilityRole="button" accessibilityLabel={name} accessibilityState={{ expanded }} aria-expanded={expanded}
                        onPress={() => setExpandedExercise(expanded ? undefined : exercise.exerciseInstanceId)} style={styles.exerciseToggle}>
                        <Text style={[styles.exerciseName, { color: colors.textPrimary }]}>{name}</Text>
                        {expanded ? <ChevronDown color={colors.actionPrimary} size={18} /> : <ChevronRight color={colors.actionPrimary} size={18} />}
                      </Pressable>
                      <View style={[styles.section, !expanded && styles.hidden]} accessibilityElementsHidden={!expanded}
                        importantForAccessibility={expanded ? 'auto' : 'no-hide-descendants'}>
                        {exercise.sets.map((set, index) => (
                          <View key={set.id}>
                            <WorkoutSetRow exerciseName={name} set={set} index={index} showReference={false} navigation={keyboard}
                              onEdit={(patch) => { command({ ...scope, kind: 'edit', setId: set.id, patch }); }}
                              onConfirm={(patch) => command({ ...scope, kind: 'confirm', setId: set.id, patch, confirmedAt: new Date().toISOString() })}
                              onUndo={() => { command({ ...scope, kind: 'undo', setId: set.id }); }} />
                            {set.confirmedAt === undefined && <Pressable accessibilityRole="button"
                              accessibilityLabel={`移除${name}第 ${index + 1} 组`} style={styles.textAction}
                              onPress={() => { command({ ...scope, kind: 'remove', setId: set.id }); }}>
                              <Text style={[typography.supporting, { color: colors.danger }]}>移除此组</Text>
                            </Pressable>}
                          </View>
                        ))}
                        <Pressable accessibilityRole="button" accessibilityState={{ expanded: choosingSetType }} aria-expanded={choosingSetType}
                          onPress={() => setOpenGroupMenu(choosingSetType ? undefined : exercise.exerciseInstanceId)} style={styles.addSet}>
                          <Plus color={colors.actionPrimary} size={16} accessible={false} />
                          <Text style={[typography.supporting, { color: colors.actionPrimary }]}>添加一组</Text>
                        </Pressable>
                        {choosingSetType && (
                          <View style={styles.actions}>
                            {types.map((type) => <ManualButton key={type} label={WORKOUT_SET_TYPE_LABELS[type]} onPress={() => {
                              if (command({ ...scope, kind: 'add', sequence: exercise.nextSetSequence, type })) setOpenGroupMenu(undefined);
                            }} />)}
                          </View>
                        )}
                      </View>
                    </View>
                  );
                })}
                <ManualButton label="添加动作" onPress={() => changeMode('pick')} />
                {!review?.canComplete && <Text style={[typography.supporting, { color: colors.textSecondary }]}>确认至少一组后可预览补录。</Text>}
                <ManualButton label="预览补录" tone="primary" disabled={!review?.canComplete || expiredDate} onPress={openReview} />
              </View>
            )}
            {mode === 'review' && reviewed && (
              <View style={styles.section}>
                {reviewedLogs.length > 0 && (
                  <View style={styles.section}>
                    <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>当天已有记录</Text>
                    {reviewedLogs.map((log, index) => <Text key={log.id} style={[typography.supporting, { color: colors.textSecondary }]}>
                      {index + 1}. {workoutLogTitle(log)}
                    </Text>)}
                  </View>
                )}
                <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>本次保存</Text>
                <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                  {reviewed.confirmedSetCount} 个已确认组 · {reviewed.effectiveSetCount} 个有效组
                  {reviewed.timedSeconds > 0 ? ` · 组内计时 ${reviewed.timedSeconds} 秒` : ''}
                </Text>
                {reviewed.rows.map((row) => (
                  <View key={row.exerciseInstanceId} style={[styles.reviewRow, { borderBottomColor: colors.divider }]}>
                    <Text style={[typography.body, { color: colors.textPrimary }]}>{row.name}</Text>
                    <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                      {reviewStatus[row.status]} · 计入 {row.confirmedSetCount} 组
                    </Text>
                  </View>
                ))}
                <ManualButton label={busy ? '正在保存…' : reviewedLogs.length > 0 ? '另存为同日另一场' : '确认保存补录'}
                  tone="primary" disabled={busy || expiredDate} onPress={() => { void submit(); }} />
              </View>
            )}
            {error ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[typography.body, { color: colors.danger }]}>{error}</Text> : null}
          </ScrollView>
        </KeyboardAvoidingView>
      </Screen>
    </Modal>
  );
}

function ManualButton({ label, onPress, disabled = false, tone = 'quiet' }: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  tone?: 'quiet' | 'primary';
}) {
  return (
    <ActionButton disabled={disabled} tone={tone === 'primary' ? 'primary' : 'secondary'} onPress={onPress}
      {...(label === '添加动作' ? { icon: Plus } : {})}>{label}</ActionButton>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center' },
  viewport: { flex: 1, width: '100%', maxWidth: layout.contentWidth, minHeight: 0 },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth,
    paddingTop: spacing.lg, paddingBottom: spacing.xs },
  headerTitle: { ...typography.title, fontWeight: '800', flex: 1, minWidth: 0 },
  headerAction: { width: touchTargets.android, height: touchTargets.android, alignItems: 'center', justifyContent: 'center' },
  scroll: { flex: 1, minHeight: 0 },
  body: { paddingTop: spacing.lg, paddingBottom: screenBottomPadding(), gap: spacing.lg },
  section: { gap: spacing.sm },
  hidden: { display: 'none' },
  context: { gap: spacing.xs },
  exercise: { gap: spacing.xs, padding: spacing.sm, borderRadius: radii.panel },
  exerciseToggle: { flexDirection: 'row', alignItems: 'center', minHeight: touchTargets.minimum, gap: spacing.sm },
  exerciseName: { ...typography.section, flex: 1, minWidth: 0 },
  textAction: { minHeight: touchTargets.minimum, alignSelf: 'flex-end', justifyContent: 'center', paddingHorizontal: spacing.sm },
  addSet: { minHeight: touchTargets.android, flexDirection: 'row', gap: spacing.xs, alignItems: 'center', alignSelf: 'flex-start', paddingHorizontal: spacing.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  reviewRow: { gap: spacing.xs, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
});
