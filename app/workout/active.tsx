import { useFocusEffect, useIsFocused, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { ArrowLeft, Check, ChevronDown, ChevronUp, Clock, Ellipsis, Flag, Pause, Play, Plus, RefreshCw, Trash2 } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert as RNAlert, AppState, Keyboard, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View, type AppStateStatus, type GestureResponderEvent } from 'react-native';
import { ExercisePickerModal } from '@/components/ExercisePickerModal';
import { Screen } from '@/components/Screen';
import { StatePanel } from '@/components/StatePanel';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { useWorkoutFooterTap } from '@/components/training/use-workout-footer-tap';
import { useWorkoutInputNavigation, workoutInputKey } from '@/components/training/use-workout-input-navigation';
import { useWorkoutPlanSync } from '@/components/training/useWorkoutPlanSync';
import { WorkoutExerciseCard } from '@/components/training/WorkoutExerciseCard';
import { WorkoutAssistantPanel } from '@/components/training/WorkoutAssistantPanel';
import { CombinationForm, WorkoutCombinationSheet } from '@/components/training/WorkoutCombinationSheet';
import { WorkoutExercisePicker } from '@/components/training/WorkoutExercisePicker';
import { WorkoutFinishReview } from '@/components/training/WorkoutFinishReview';
import { extraText, goalText, WorkoutGoalProgress } from '@/components/training/WorkoutGoalProgress';
import { WorkoutPausedRows } from '@/components/training/WorkoutPausedRows';
import { WorkoutReferenceLink } from '@/components/training/WorkoutReferenceLink';
import { WorkoutSetEffortEditor } from '@/components/training/WorkoutSetEffortMenu';
import { formatWorkoutTimestamp } from '@/components/training/workout-log-display';
import { useWorkoutKeyboardInset, useWorkoutPosition } from '@/components/training/use-workout-position';
import { useWorkoutTrial } from '@/components/training/use-workout-trial';
import { useWorkoutReferenceTime } from '@/components/training/use-workout-reference-time';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import {
  countConfirmedWorkoutSets, DEFAULT_REST_TARGET_SECONDS, formatDuration, formatRestCountdown,
  latestWorkoutExerciseReferences, reviewWorkoutDraftCompletion, workoutClock, workoutLogForDraft, workoutRestOwner, workoutRestTiming,
  WORKOUT_CLOCK_REVERSED_MESSAGE, type WorkoutDraftEditResult, type WorkoutExerciseReference,
} from '@/services/training-cycle-service';
import { freeWorkoutPickerOptions } from '@/services/exercise-picker-service';
import { adjustedWorkoutExerciseId, freeWorkoutExerciseActions } from '@/services/workout-adjustment-service';
import { workoutEntryPosition } from '@/services/workout-entry-service';
import { currentWorkoutFocus, latestRecordedWorkoutSet, nextWorkoutFocusAfterConfirmation, recordedWorkoutSetEffortCommand,
  type RecordedWorkoutSet } from '@/services/workout-focus-service';
import { projectWorkoutGoals } from '@/services/workout-goal-service';
import { draftWorkoutTargetBasis } from '@/services/workout-target-service';
import { formatWorkoutSetEffort } from '@/services/workout-set-effort';
import { WORKOUT_SET_SIDE_LABELS } from '@/services/workout-set-sides';
import type { WorkoutWarmupInput } from '@/services/workout-warmup-service';
import { selectEffectiveWorkoutLogs, useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutDraft, WorkoutDraftExercise, WorkoutExerciseSetCommand, WorkoutExerciseSetScope } from '@/types/training';

const { layout, radii, spacing, touchTargets, typography } = appearanceTokens;

function confirmDanger(title: string, message: string, onConfirm: () => void) {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if (window.confirm(`${title}\n\n${message}`)) onConfirm();
    return;
  }
  RNAlert.alert(title, message, [
    { text: '取消', style: 'cancel' },
    { text: '确认', style: 'destructive', onPress: onConfirm },
  ]);
}

type ExercisePicker =
  | { kind: 'replace'; draftId: string; exercise: WorkoutDraftExercise }
  | { kind: 'add'; draftId: string; nextExerciseSequence: number };

interface ExerciseView {
  draftId: string;
  exerciseInstanceId: string;
  setId?: string;
  all?: boolean;
}

function focusForDraft(draft: WorkoutDraft) {
  return currentWorkoutFocus(draft.exercises, draft.source === 'plan' ? draft.supersets : undefined);
}

function belongsToSuperset(draft: WorkoutDraft, exercise: WorkoutDraftExercise | undefined) {
  const planExerciseId = exercise?.planExerciseId;
  return draft.source === 'plan' && planExerciseId !== undefined
    && Boolean(draft.supersets?.some(({ exerciseIds }) => exerciseIds.includes(planExerciseId)));
}

export default function ActiveWorkoutScreen() {
  const revision = useUserStore((state) => state.backupRestoreRevision);
  return <ActiveWorkoutContent key={revision} />;
}

function ActiveWorkoutContent() {
  const catalog = useExerciseCatalog();
  const { byId: exerciseById } = catalog;
  const router = useRouter();
  const { draftId: requestedDraft, instance: requestedInstance } = useLocalSearchParams<{ draftId?: string; instance?: string }>();
  const navigation = useNavigation();
  const focused = useIsFocused();
  const { width, fontScale } = useWindowDimensions();
  const { theme: { colors } } = useAppearance();
  const activeWorkout = useUserStore((state) => state.activeWorkout);
  const paused = !!activeWorkout?.pausedAt;
  const pauseUnsaved = useUserStore((state) => state.pendingWorkoutPauseSaveId === state.activeWorkout?.id);
  const [savingClock, setSavingClock] = useState(false);
  const [clockError, setClockError] = useState<string>();
  const [clockBlockedDraft, setClockBlockedDraft] = useState<string>();
  const updateClockBlock = useCallback((draftId: string, blocked: boolean) => {
    setClockBlockedDraft((current) => blocked ? draftId : current === draftId ? undefined : current);
  }, []);
  const clockReversed = !!activeWorkout && (clockBlockedDraft === activeWorkout.id || workoutClock(activeWorkout, new Date().toISOString()).clockReversed);
  const readOnly = paused || pauseUnsaved || savingClock || clockReversed;
  useEffect(() => { if (clockReversed) Keyboard.dismiss(); }, [clockReversed]);
  const pendingSave = useUserStore((state) => state.pendingWorkoutSave);
  const settledLogId = useUserStore((state) => state.activeWorkout ? workoutLogForDraft(state.workoutLogs, state.activeWorkout.id)?.id : undefined);
  const workoutLogs = useUserStore(selectEffectiveWorkoutLogs);
  const { now: referenceTime, refresh: refreshReferenceTime } = useWorkoutReferenceTime();
  const { trial, assessment: trialAssessment, pending: trialPending } = useWorkoutTrial(referenceTime);
  const batchPending = useUserStore((state) => state.pendingWorkoutBatchEntry);
  const inputLocked = trialPending || batchPending;
  const trialTap = useWorkoutFooterTap();
  const plans = useUserStore((state) => state.plans);
  const profile = useUserStore((state) => state.profile);
  const applyWorkoutSetReuse = useUserStore((state) => state.applyWorkoutSetReuse);
  const applyWorkoutSetCommand = useUserStore((state) => state.applyWorkoutSetCommand);
  const applyWorkoutTargetReference = useUserStore((state) => state.applyWorkoutTargetReference);
  const updateWorkoutExercise = useUserStore((state) => state.updateWorkoutExercise);
  const addWorkoutSet = useUserStore((state) => state.addWorkoutSet);
  const updateWorkoutNote = useUserStore((state) => state.updateWorkoutNote);
  const startRestTimer = useUserStore((state) => state.startRestTimer);
  const stopRestTimer = useUserStore((state) => state.stopRestTimer);
  const extendRestTimer = useUserStore((state) => state.extendRestTimer);
  const discardWorkout = useUserStore((state) => state.discardWorkout);
  const completeWorkout = useUserStore((state) => state.completeWorkout);
  const replaceWorkoutExercise = useUserStore((state) => state.replaceWorkoutExercise);
  const dissolveWorkoutSuperset = useUserStore((state) => state.dissolveWorkoutSuperset);
  const addWorkoutExercise = useUserStore((state) => state.addWorkoutExercise);
  const addWorkoutExercises = useUserStore((state) => state.addWorkoutExercises);
  const applyWorkoutWarmups = useUserStore((state) => state.applyWorkoutWarmups);
  const applyBarbellLoad = useUserStore((state) => state.applyBarbellLoad);
  const moveWorkoutExercise = useUserStore((state) => state.moveWorkoutExercise);
  const removeFreeWorkoutExercise = useUserStore((state) => state.removeFreeWorkoutExercise);
  const moveFreeWorkoutExercise = useUserStore((state) => state.moveFreeWorkoutExercise);
  const [weightInput, setWeightInput] = useState('');
  const [weightError, setWeightError] = useState<string | null>(null);
  const [showActions, setShowActions] = useState(false);
  const [showExercises, setShowExercises] = useState(false);
  const [lastConfirmation, setLastConfirmation] = useState<WorkoutExerciseSetScope & { setId: string }>();
  const [rating, setRating] = useState<RecordedWorkoutSet>();
  const ratingTrigger = useRef<View>(null);
  useFocusEffect(useCallback(() => readOnly ? undefined : () => { setRating(undefined); }, [readOnly]));
  // 未指定时跟随训练，全部做完后默认展示最后一次确认。用户主动收起时用 null。
  const [selectedView, setView] = useState<ExerciseView | null>();
  const [assistantExerciseId, setAssistantExerciseId] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDiscarding, setIsDiscarding] = useState(false);
  const [finishDraft, setFinishDraft] = useState<WorkoutDraft | null>(null);
  const [exercisePicker, setExercisePicker] = useState<ExercisePicker | null>(null);
  const [transfer, setTransfer] = useState<{ exerciseId: string; manual?: true; error?: string } | null>(null);
  const submitting = useRef(false);
  const planDraft = activeWorkout?.source === 'plan' ? activeWorkout : undefined;
  const pickingForFreeWorkout = activeWorkout?.source === 'free' && exercisePicker?.kind === 'add';
  const freeChoices = useMemo(() => pickingForFreeWorkout ? freeWorkoutPickerOptions(profile, catalog) : null,
    [catalog, pickingForFreeWorkout, profile]);
  const plan = plans.find((item) => item.id === planDraft?.planId);
  const session = plan?.sessions.find((item) => item.id === planDraft?.planSessionId);
  const planSync = useWorkoutPlanSync(plan?.id);

  const focus = useMemo(() => currentWorkoutFocus(activeWorkout?.exercises ?? [], planDraft?.supersets), [activeWorkout?.exercises, planDraft?.supersets]);
  const recorded = useMemo(() => latestRecordedWorkoutSet(activeWorkout, lastConfirmation), [activeWorkout, lastConfirmation]);
  // 浏览另一个组不改变训练顺序。草稿、动作实例和组必须仍然属于同一次查看。
  const draftId = activeWorkout?.id;
  const view: ExerciseView | null | undefined = selectedView === undefined && !focus && !readOnly ? recorded : selectedView;
  const viewedExercise = view && view.draftId === draftId
    ? activeWorkout?.exercises.find((item) => item.exerciseInstanceId === view.exerciseInstanceId) : undefined;
  const browsingExerciseId = viewedExercise?.exerciseInstanceId ?? null;
  const displayedExerciseId = browsingExerciseId ?? focus?.exerciseInstanceId;
  const allSets = !!viewedExercise && !!view?.all;
  const selectedSet = viewedExercise?.sets.find((set) => set.id === view?.setId);
  const viewedSetId = selectedSet?.id ?? (displayedExerciseId === focus?.exerciseInstanceId
    ? focus?.setId : viewedExercise?.sets.find((set) => set.confirmedAt === undefined)?.id);
  const setBrowsingExerciseId = useCallback((exerciseInstanceId: string | null) => {
    setView(draftId && exerciseInstanceId ? { draftId, exerciseInstanceId } : undefined);
  }, [draftId]);
  const {
    scrollRef, contentRef, registerAnchor, reveal, cancel, onScroll, onViewportLayout, onAnchorLayout, offscreen,
  } = useWorkoutPosition(focus?.setId);
  const showSet = useCallback((exerciseInstanceId: string, setId: string) => {
    if (readOnly || !draftId) return;
    setView((prior) => {
      const all = prior?.draftId === draftId && prior.exerciseInstanceId === exerciseInstanceId && prior.all;
      if (!all && exerciseInstanceId === focus?.exerciseInstanceId && setId === focus.setId) return undefined;
      if (prior?.draftId === draftId && prior.exerciseInstanceId === exerciseInstanceId && prior.setId === setId) return prior;
      return { draftId, exerciseInstanceId, setId, ...(all ? { all: true } : {}) };
    });
    reveal(setId);
  }, [draftId, focus, readOnly, reveal]);
  const inputNavigation = useWorkoutInputNavigation(activeWorkout?.exercises, showSet);
  const keyboardInset = useWorkoutKeyboardInset();
  const footerTap = useWorkoutFooterTap();
  const justConfirmed = useRef<WorkoutDraft | null>(null);
  const confirmedTap = useRef<{ x: number; y: number } | undefined>(undefined);
  const confirmActions = useRef(new Map<string, () => boolean>());
  const mountedDraftId = useRef<string | undefined>(undefined);
  const registerConfirm = useCallback((id: string, confirm: (() => boolean) | null) => {
    if (confirm) confirmActions.current.set(id, confirm);
    else confirmActions.current.delete(id);
  }, []);
  useEffect(() => {
    if (readOnly) {
      mountedDraftId.current = undefined;
      scrollRef.current?.scrollTo({ y: 0, animated: false });
      return;
    }
    if (mountedDraftId.current === activeWorkout?.id) return;
    mountedDraftId.current = activeWorkout?.id;
    if (focus && (focus.setNumber > 1 || activeWorkout?.exercises[0]?.exerciseInstanceId !== focus.exerciseInstanceId)) reveal(focus.setId);
    else if (!focus && viewedSetId) reveal(viewedSetId);
  }, [activeWorkout?.id, activeWorkout?.exercises, focus, readOnly, reveal, scrollRef, viewedSetId]);

  const { input } = inputNavigation;
  const revealEntry = useCallback((draft: WorkoutDraft, draftId: string | undefined, instance: string | undefined, locked: boolean) => {
    const position = workoutEntryPosition(draft, draftId, instance, locked);
    if (!position) return false;
    const current = focusForDraft(draft);
    setBrowsingExerciseId(!locked && current?.exerciseInstanceId === position.instance ? null : position.instance);
    const key = position.field && workoutInputKey(position.anchor, position.field);
    reveal(position.anchor, key ? () => {
      const latest = useUserStore.getState();
      if (navigation.isFocused() && latest.activeWorkout?.id === draft.id && !latest.activeWorkout.pausedAt
        && !latest.pendingWorkoutPauseSaveId && !latest.pendingWorkoutSave) input(key)?.focus();
    } : undefined);
    return true;
  }, [input, navigation, reveal, setBrowsingExerciseId]);
  const consumed = useRef(false);
  useFocusEffect(useCallback(() => {
    if (!requestedDraft && !requestedInstance) {
      consumed.current = false;
      return;
    }
    if (consumed.current) return;
    consumed.current = true;
    // 先消费请求。后续确认、休息倒计时和返回教学页都不能反复抢焦点。
    router.setParams({ draftId: undefined, instance: undefined });
    if (!activeWorkout || pendingSave || settledLogId) return;
    if (!revealEntry(activeWorkout, requestedDraft, requestedInstance, readOnly)) {
      setSubmitError('要查看的训练或动作已变化，请重新选择。');
    }
  }, [activeWorkout, pendingSave, readOnly, requestedDraft, requestedInstance, revealEntry, router, settledLogId]));

  const onSetCommand = (command: WorkoutExerciseSetCommand) => {
    const result = applyWorkoutSetCommand(command);
    if (result.status === 'blocked' && result.message === WORKOUT_CLOCK_REVERSED_MESSAGE) updateClockBlock(command.draftId, true);
    if (result.status !== 'changed' || command.kind === 'edit' || command.kind === 'edit-side') return result;
    const exercise = result.draft.exercises.find(({ exerciseInstanceId }) => exerciseInstanceId === command.exerciseInstanceId);
    const grouped = belongsToSuperset(result.draft, exercise);
    if (command.kind === 'set-side-mode' || (!grouped && (command.kind === 'undo' || command.kind === 'undo-side' || command.kind === 'reopen-sides'))) {
      showSet(command.exerciseInstanceId, command.setId);
      return result;
    }
    const confirming = command.kind === 'confirm' || command.kind === 'confirm-side' || command.kind === 'finish-side';
    if (confirming) {
      if (!exercise?.sets.some(({ id, confirmedAt }) => id === command.setId && confirmedAt !== undefined)) return result;
      setLastConfirmation({ draftId: result.draft.id, exerciseInstanceId: command.exerciseInstanceId, setId: command.setId });
      if (!grouped && command.setId !== focus?.setId) return result;
    }
    if (command.kind === 'remove' && !grouped && command.setId !== viewedSetId && command.setId !== focus?.setId) return result;
    const next = confirming && focus?.setId === command.setId
      ? nextWorkoutFocusAfterConfirmation(focus, null, command, result.draft.exercises,
        result.draft.source === 'plan' ? result.draft.supersets : undefined)
      : focusForDraft(result.draft);
    // 批量编辑只在同一个动作内保留。换动作或离开超级组后重新跟随实际训练顺序。
    if (next && allSets && next.exerciseInstanceId === displayedExerciseId) {
      setView({ draftId: result.draft.id, exerciseInstanceId: next.exerciseInstanceId, setId: next.setId, all: true });
    } else if (!next && confirming) {
      setView({ draftId: result.draft.id, exerciseInstanceId: command.exerciseInstanceId, setId: command.setId });
      reveal(command.setId);
    } else {
      setView(undefined);
    }
    if (next) reveal(next.setId);
    return result;
  };

  const addWarmups = (scope: WorkoutExerciseSetScope, expected: WorkoutDraftExercise, input: WorkoutWarmupInput) => {
    const result = applyWorkoutWarmups(scope, expected, input);
    if (result.status !== 'changed') return result;
    const next = focusForDraft(result.draft);
    if (next?.exerciseInstanceId === scope.exerciseInstanceId) {
      setBrowsingExerciseId(null);
      reveal(next.setId);
    } else {
      const oldIds = new Set(expected.sets.map(({ id }) => id));
      const added = result.draft.exercises.find(({ exerciseInstanceId }) => exerciseInstanceId === scope.exerciseInstanceId)
        ?.sets.find(({ id }) => !oldIds.has(id));
      if (added) {
        showSet(scope.exerciseInstanceId, added.id);
      }
    }
    return result;
  };
  const moveExerciseToEnd = (scope: WorkoutExerciseSetScope) => {
    const grouped = activeWorkout && belongsToSuperset(activeWorkout, activeWorkout.exercises.find(({ exerciseInstanceId }) => exerciseInstanceId === scope.exerciseInstanceId));
    const result = moveWorkoutExercise(scope);
    if (result.status === 'changed' && (grouped || displayedExerciseId === scope.exerciseInstanceId)) {
      setBrowsingExerciseId(null);
      const next = focusForDraft(result.draft);
      if (next) reveal(next.setId);
    }
    return result;
  };
  const dissolveSuperset = (scope: WorkoutExerciseSetScope) => {
    const result = dissolveWorkoutSuperset(scope.draftId, scope.exerciseInstanceId);
    if (result.status === 'changed') {
      setBrowsingExerciseId(null);
      const next = focusForDraft(result.draft);
      if (next) reveal(next.setId);
    }
    return result;
  };
  const moveFreeExercise = (scope: WorkoutExerciseSetScope, direction: 'up' | 'down') => {
    const result = moveFreeWorkoutExercise(scope, direction);
    if (result.status === 'changed') {
      const next = focusForDraft(result.draft);
      setBrowsingExerciseId(next?.exerciseInstanceId === scope.exerciseInstanceId ? null : scope.exerciseInstanceId);
      reveal(scope.exerciseInstanceId);
    }
    return result;
  };
  const removeFreeExercise = (scope: WorkoutExerciseSetScope) => {
    const result = removeFreeWorkoutExercise(scope);
    if (result.status === 'changed') {
      setBrowsingExerciseId(null);
      const next = focusForDraft(result.draft);
      if (next) reveal(next.setId);
    }
    return result;
  };

  const transferId = transfer?.exerciseId;
  const references = useMemo<ReadonlyMap<string, WorkoutExerciseReference>>(() => {
    if (!activeWorkout) return new Map();
    const ids = activeWorkout.exercises.map(({ exerciseId }) => exerciseId);
    if (transferId) ids.push(transferId);
    return latestWorkoutExerciseReferences(workoutLogs, ids, { before: activeWorkout.startedAt, excludeDraftId: activeWorkout.id });
  }, [activeWorkout, transferId, workoutLogs]);
  const replacementReference = transferId ? references.get(transferId) : undefined;
  // 核对原记录后只刷新参考，提交时仍校验打开预览时的整份草稿。
  const finishReview = useMemo(() => finishDraft
    ? reviewWorkoutDraftCompletion(finishDraft, { references, ...(session ? { session } : {}) }) : null, [finishDraft, references, session]);

  const submitWorkout = async (draftId: string, reviewedDraft?: WorkoutDraft, bodyWeightKg?: number) => {
    if (submitting.current) return;
    submitting.current = true;
    setIsSubmitting(true);
    setFinishDraft(null);
    setSubmitError(null);
    try {
      const result = await completeWorkout({
        draftId,
        ...(reviewedDraft ? { reviewedDraft } : {}),
        ...(bodyWeightKg === undefined ? {} : { bodyWeightKg }),
      });
      if (result.status === 'blocked' || result.status === 'pending-save') {
        if (result.message === WORKOUT_CLOCK_REVERSED_MESSAGE) updateClockBlock(draftId, true);
        else setSubmitError(result.message);
        return;
      }
      if (navigation.isFocused()) router.replace({ pathname: '/workout/summary/[id]', params: {
        id: result.logId, ...(result.status === 'completed' ? { from: 'completed' } : {}),
      } });
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  };

  const leaveWorkout = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  const confirmDiscard = () => {
    if (!activeWorkout) return;
    const message = activeWorkout.source === 'plan' ? '本地草稿将被删除，周期不会推进。确定继续吗？' : '确定删除这份本地训练草稿？';
    confirmDanger('放弃本次训练', message, () => {
      setIsDiscarding(true);
      void discardWorkout(activeWorkout.id, activeWorkout).then((discarded) => {
        if (discarded) {
          if (navigation.isFocused()) router.replace('/(tabs)/training');
        } else setSubmitError('草稿仍在，请重新检查后再放弃。');
      }).finally(() => setIsDiscarding(false));
    });
  };

  const recoveryActions = activeWorkout && !savingClock ? (
    <View style={styles.recoveryActions}>
      <Pressable accessibilityRole="button" onPress={() => router.push('/settings/backup')} style={styles.textButton}>
        <Text style={[styles.link, { color: colors.actionPrimary }]}>前往数据备份</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={confirmDiscard} style={styles.textButton}>
        <Text style={[styles.link, { color: colors.danger }]}>放弃本地草稿</Text>
      </Pressable>
    </View>
  ) : null;

  if (isDiscarding) {
    return <Screen layout="standard"><StatePanel kind="loading" title="正在放弃训练" message="正在更新本地草稿。" /></Screen>;
  }

  if (pendingSave) {
    return (
      <Screen layout="standard">
        <StatePanel
          title={isSubmitting ? '正在保存打卡' : '打卡等待保存'}
          message={submitError ?? (pendingSave.draft.source === 'free' ? '训练记录已保留，可以重试保存。' : '训练输入已保留。保存后再继续下一练。')}
          {...(isSubmitting ? {} : { actionLabel: '重试保存', onAction: () => { void submitWorkout(pendingSave.draft.id); } })}
        />
      </Screen>
    );
  }

  if (settledLogId) {
    return (
      <Screen layout="standard">
        <StatePanel actionLabel="查看原记录" message="此草稿已有训练记录。" onAction={() => router.push({ pathname: '/workout/log/[id]', params: { id: settledLogId } })} title="这次训练已打卡" />
        {recoveryActions}
      </Screen>
    );
  }

  if (!activeWorkout) {
    return (
      <Screen layout="standard">
        <StatePanel actionLabel="返回首页" message="当前没有进行中的训练。" onAction={leaveWorkout} title="没有正在进行的打卡" />
      </Screen>
    );
  }

  if (planDraft && (!plan || plan.archivedAt || !session)) {
    return (
      <Screen layout="standard">
        <StatePanel kind="error" actionLabel="返回训练" message={submitError ?? '原计划或训练单元已不可用。草稿和已填数据已保留，可导出备份。'}
          onAction={() => router.replace('/(tabs)/training')} title="无法提交这份草稿" />
        {recoveryActions}
      </Screen>
    );
  }


  const goals = projectWorkoutGoals(activeWorkout);
  const total = activeWorkout.exercises.length;
  const isFree = activeWorkout.source === 'free';
  const emptyFreeWorkout = isFree && total === 0;
  const bindingChanged = !!(planDraft && plan && (
    plan.sessions[plan.currentSessionIndex]?.id !== planDraft.planSessionId
    || plan.cycleNumber !== planDraft.cycleNumber || plan.sessions.length !== plan.splitCount
  ));
  const focusExercise = focus && activeWorkout.exercises.find(({ exerciseInstanceId }) => exerciseInstanceId === focus.exerciseInstanceId);
  const focusName = focusExercise?.chineseNameSnapshot ?? '';
  const focusSet = focusExercise?.sets.find(({ id }) => id === focus?.setId);
  const currentSuperset = focus?.superset;
  const nextSupersetName = currentSuperset?.nextExerciseInstanceId
    ? activeWorkout.exercises.find(({ exerciseInstanceId }) => exerciseInstanceId === currentSuperset.nextExerciseInstanceId)?.chineseNameSnapshot
    : undefined;
  const showFullList = isFree || showExercises || !focus;
  const isBrowsing = !!focus && (displayedExerciseId !== focus.exerciseInstanceId || viewedSetId !== focus.setId || offscreen);
  const restOwnerId = workoutRestOwner(activeWorkout)?.exerciseInstanceId;
  const showFirstWorkingHelp = focusSet?.type === 'working' && !focusSet.split
    && !activeWorkout.exercises.some(({ sets }) => sets.some(({ type, confirmedAt }) => type === 'working' && confirmedAt !== undefined));

  const changeClock = async (event: GestureResponderEvent) => {
    if (savingClock || isSubmitting || clockReversed) return;
    cancel();
    if (inputNavigation.activeKey) inputNavigation.dismiss(inputNavigation.activeKey);
    else Keyboard.dismiss();
    setClockError(undefined);
    setSubmitError(null);
    setAssistantExerciseId(null);
    setShowActions(false);
    setBrowsingExerciseId(null);
    setSavingClock(true);
    // 恢复按钮和下一组确认位于相同热区，等本次连点窗口结束后再开放编辑。
    const released = footerTap.hold(event);
    const store = useUserStore.getState();
    try {
      const [result] = await Promise.all([
        pauseUnsaved ? store.retryWorkoutPauseSave(activeWorkout) : store.setWorkoutPaused(activeWorkout, !paused),
        released,
      ]);
      if (result.status === 'blocked') {
        if (result.message === WORKOUT_CLOCK_REVERSED_MESSAGE) updateClockBlock(activeWorkout.id, true);
        else setClockError(result.message);
      }
    } finally {
      setSavingClock(false);
    }
  };

  const openTemporaryPicker = () => setExercisePicker({
    kind: 'add', draftId: activeWorkout.id, nextExerciseSequence: activeWorkout.nextExerciseSequence ?? 0,
  });
  const showAdjustedExercise = (result: WorkoutDraftEditResult, firstId?: string) => {
    if (result.status === 'blocked') return result.message;
    if (result.status !== 'changed') return;
    const id = firstId ?? adjustedWorkoutExerciseId((result.draft.nextExerciseSequence ?? 1) - 1);
    const next = focusForDraft(result.draft);
    const grouped = belongsToSuperset(result.draft, result.draft.exercises.find(({ exerciseInstanceId }) => exerciseInstanceId === id));
    setBrowsingExerciseId(grouped || id === next?.exerciseInstanceId ? null : id);
    setExercisePicker(null);
    setTransfer(null);
    if (exercisePicker?.kind === 'add') revealEntry(result.draft, result.draft.id, id, false);
    else reveal(next && (grouped || id === next.exerciseInstanceId) ? next.setId : id);
  };
  const pickFreeExercises = (ids: readonly string[]) => {
    if (exercisePicker?.kind !== 'add' || activeWorkout.source !== 'free') return '训练草稿已变化，请重新选择。';
    const { draftId, nextExerciseSequence } = exercisePicker;
    return showAdjustedExercise(addWorkoutExercises(draftId, nextExerciseSequence, ids), adjustedWorkoutExerciseId(nextExerciseSequence));
  };
  const pickExercise = (exerciseId: string, manual?: true) => {
    if (!exercisePicker) return;
    if (exercisePicker.kind === 'add') return showAdjustedExercise(addWorkoutExercise(exercisePicker.draftId, exercisePicker.nextExerciseSequence, exerciseId));
    const { draftId, exercise } = exercisePicker;
    if (activeWorkout.id !== draftId || !activeWorkout.exercises.includes(exercise)) return '动作或训练内容已变化，请重新选择。';
    if (exercise.sets.some(({ confirmedAt }) => confirmedAt !== undefined)) {
      setTransfer({ exerciseId, ...(manual ? { manual } : {}) });
      return;
    }
    return showAdjustedExercise(replaceWorkoutExercise({ draftId, exercise, exerciseId, ...(manual ? { manual } : {}) }));
  };
  const confirmTransfer = () => {
    if (!transfer || exercisePicker?.kind !== 'replace') return;
    const { draftId, exercise } = exercisePicker;
    const error = showAdjustedExercise(replaceWorkoutExercise({
      draftId, exercise, exerciseId: transfer.exerciseId, transferRemaining: true, ...(transfer.manual ? { manual: transfer.manual } : {}),
    }));
    if (error) setTransfer({ ...transfer, error });
  };
  const closeExercisePicker = () => {
    if (transfer) setTransfer(null);
    else setExercisePicker(null);
  };

  const openFinishReview = () => {
    if (isSubmitting || bindingChanged) return;
    setSubmitError(null);
    setWeightError(null);
    setFinishDraft(activeWorkout);
  };
  const confirmFinishReview = () => {
    if (!finishDraft) return;
    const weightText = weightInput.trim();
    const weight = Number(weightText);
    if (weightText && !(weight > 0 && weight <= 300)) {
      setWeightError('体重需大于 0 且不超过 300 kg，也可以清空后继续。');
      return;
    }
    void submitWorkout(finishDraft.id, finishDraft, weightText ? weight : undefined);
  };
  const returnToCurrent = () => {
    setBrowsingExerciseId(null);
    if (focus) reveal(focus.setId);
  };
  const primaryLabel = emptyFreeWorkout ? '添加动作' : focus
    ? (isBrowsing ? '返回当前组' : focusSet?.split ? '确认当前侧' : `确认第 ${focus.setNumber} 组`) : '结束训练';
  const PrimaryIcon = emptyFreeWorkout ? Plus : focus ? (isBrowsing ? ArrowLeft : Check) : Flag;
  const finishDisabled = bindingChanged || isSubmitting || inputLocked;
  const primaryDisabled = inputLocked || (!focus && finishDisabled);
  const score = recorded?.set.effort ? formatWorkoutSetEffort(recorded.set.effort) : undefined;
  const gutter = { paddingHorizontal: width <= layout.compactWidth ? spacing.lg : spacing.page };
  const compactRating = !!recorded && (width <= layout.compactWidth || fontScale > 1.2);
  const closeRating = () => {
    Keyboard.dismiss();
    setRating(undefined);
    if (Platform.OS === 'web') requestAnimationFrame(() => { if (navigation.isFocused()) ratingTrigger.current?.focus(); });
  };

  const footer = (
    <View style={[styles.footer, { backgroundColor: colors.surfaceRaised, borderTopColor: colors.divider }]}>
      {currentSuperset && !readOnly ? (
        <View accessibilityLiveRegion="polite" style={[styles.supersetStatus, gutter]}>
          <Text style={[styles.detail, { color: colors.textPrimary }]}>
            超级组 · 第 {currentSuperset.round} 轮 · 动作 {currentSuperset.exercisePosition} / {currentSuperset.exerciseCount}
          </Text>
          {nextSupersetName ? <Text style={[styles.detail, { color: colors.textSecondary }]}>下个动作 · {nextSupersetName}</Text> : null}
        </View>
      ) : null}
      <View style={[styles.footerLayout, gutter]}>
        <WorkoutClock key={activeWorkout.id} draft={activeWorkout} readOnly={readOnly} error={clockError}
          onClockValidity={updateClockBlock}
          onPause={changeClock}
          onStop={(restId, nowIso) => { stopRestTimer({ restId, nowIso }); }}
          onExtend={(restId, nowIso) => { extendRestTimer(15, restId, nowIso); }}
        />
        {clockReversed ? null : readOnly ? (
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: savingClock, busy: savingClock }}
            disabled={savingClock} onPress={changeClock}
            style={[styles.primaryAction, styles.resumeAction, { backgroundColor: savingClock ? colors.surfaceInset : colors.actionPrimary }]}>
            {!savingClock && (pauseUnsaved ? <RefreshCw color={colors.onActionPrimary} size={18} /> : <Play color={colors.onActionPrimary} size={18} />)}
            <Text style={[styles.actionText, { color: savingClock ? colors.textSecondary : colors.onActionPrimary }]}>
              {savingClock ? '正在保存' : pauseUnsaved ? '重试保存' : '继续训练'}
            </Text>
          </Pressable>
        ) : <View style={styles.footerActions}>
          {focus && (
            <Pressable accessibilityRole="button" disabled={finishDisabled} onPress={openFinishReview}
              style={[styles.secondaryAction, recorded && styles.finishBesideRating]}>
              <Text style={[styles.link, styles.centeredText, compactRating && styles.compactEndLabel,
                { color: finishDisabled ? colors.textDisabled : colors.actionPrimary }]}>结束训练</Text>
            </Pressable>
          )}
          {recorded && <Pressable ref={ratingTrigger} accessibilityRole="button"
            accessibilityLabel={`评分，刚完成的${recorded.exerciseName}第 ${recorded.setNumber} 组${score ? `，${score}` : ''}`}
            disabled={inputLocked} onPress={(event) => {
              // 新按钮若落在原确认热区，只拦截原位置的连点。
              const tap = confirmedTap.current;
              if (tap && footerTap.isRepeat(event) && Math.hypot(event.nativeEvent.pageX - tap.x, event.nativeEvent.pageY - tap.y) < 12) return;
              Keyboard.dismiss();
              setRating(recorded);
            }} style={styles.effortAction}>
            <Text style={[styles.link, styles.centeredText, { color: inputLocked ? colors.textDisabled : colors.actionPrimary }]}>{score ?? '评分'}</Text>
          </Pressable>}
          <Pressable accessibilityRole="button"
            accessibilityLabel={focus ? `${primaryLabel}，${focusName}` : primaryLabel}
            disabled={primaryDisabled}
            onPress={(event) => {
              if (trialTap.isRepeat(event)) return;
              if (emptyFreeWorkout) return openTemporaryPicker();
              if (isBrowsing) {
                // 返回和确认共用底栏热区，连按返回不能顺手确认未做的组。
                justConfirmed.current = activeWorkout;
                void footerTap.hold(event);
                return returnToCurrent();
              }
              // 编辑过下一组或撤销后允许立即操作，只有连续点在同一按钮才拦截。
              if (justConfirmed.current === activeWorkout && footerTap.isRepeat(event)) return;
              if (!focus) return openFinishReview();
              if (!confirmActions.current.get(focus.setId)?.()) return;
              const updated = useUserStore.getState().activeWorkout;
              if (updated && updated !== activeWorkout) {
                justConfirmed.current = updated;
                confirmedTap.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY };
                void footerTap.hold(event);
              }
            }}
            style={[styles.primaryAction, { backgroundColor: primaryDisabled ? colors.surfaceInset : colors.actionPrimary }]}>
            {!compactRating && <PrimaryIcon color={primaryDisabled ? colors.textDisabled : colors.onActionPrimary} size={18} />}
            <Text style={[styles.actionText, { color: primaryDisabled ? colors.textDisabled : colors.onActionPrimary }]}>{primaryLabel}</Text>
          </Pressable>
        </View>}
      </View>
    </View>
  );

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.viewport, { marginBottom: keyboardInset, backgroundColor: colors.page }]}>
      <Screen scroll footer={footer} scrollRef={scrollRef} contentStyle={styles.scrollContent}
        scrollProps={{ scrollEventThrottle: 32, onScroll, onScrollBeginDrag: cancel,
          onLayout: (event) => {
            onViewportLayout(event);
            const key = inputNavigation.activeKey;
            if (key && inputNavigation.input(key)?.isFocused()) reveal(key.slice(0, key.lastIndexOf('/')));
          },
        }}>
        <View ref={contentRef} collapsable={false} style={[styles.content, gutter]}>
          <View style={styles.nav}>
            <Pressable accessibilityRole="button" accessibilityLabel="返回" accessibilityHint="保留草稿和当前计时。"
              onPress={leaveWorkout} style={styles.navButton}>
              <ArrowLeft color={colors.textPrimary} size={22} accessible={false} />
            </Pressable>
            <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={[styles.navTitle, { color: colors.textPrimary }]}>
              {paused ? '训练已暂停 · ' : ''}{planDraft?.planSnapshot?.sessionName ?? session?.name ?? '自由训练'}
            </Text>
            {!readOnly && <Pressable accessibilityRole="button" accessibilityLabel="更多训练选项" accessibilityState={{ expanded: showActions }}
              aria-expanded={showActions} onPress={() => setShowActions((open) => !open)} style={styles.navButton}>
              <Ellipsis color={colors.textSecondary} size={22} accessible={false} />
            </Pressable>}
          </View>
          {!readOnly && showActions && <SurfaceGroup>
            {planSync.canReview && (
              <Pressable accessibilityRole="button" onPress={planSync.open} style={styles.moreAction}>
                <RefreshCw color={colors.actionPrimary} size={18} />
                <Text style={[styles.link, { color: colors.actionPrimary }]}>同步修改后续计划</Text>
              </Pressable>
            )}
            <Pressable accessibilityRole="button" onPress={confirmDiscard} style={styles.moreAction}>
              <Trash2 color={colors.danger} size={18} />
              <Text style={[styles.link, { color: colors.danger }]}>放弃训练</Text>
            </Pressable>
          </SurfaceGroup>}
          <View style={styles.header}>
            {planDraft && plan && session && <Text style={[styles.detail, { color: colors.textSecondary }]}>
              {planDraft.planSnapshot?.planName ?? plan.name}
              {planDraft.planSnapshot ? ` · 第 ${planDraft.planSnapshot.sessionOrder + 1} 练` : ''}
              {planDraft.targetSnapshot ? ` / ${planDraft.targetSnapshot.sessionIds.length}` : ''} · 第 {planDraft.cycleNumber} 轮
            </Text>}
            {!goals ? (
              <Text accessibilityLiveRegion="polite" style={[styles.detail, { color: colors.textSecondary }]}>
                {total} 个动作 · 已确认 {countConfirmedWorkoutSets(activeWorkout.exercises)} 组{isFree ? '' : ' · 开练目标未记录'}
              </Text>
            ) : <View style={styles.progress}>
              <WorkoutGoalProgress goals={goals} />
              <View accessibilityRole="progressbar" accessibilityLabel="本次目标组"
                accessibilityValue={{ min: 0, max: goals.targetSets, now: goals.completedSets }}
                style={[styles.track, { backgroundColor: colors.divider }]}>
                <View style={[styles.fill, { width: `${goals.targetSets ? 100 * goals.completedSets / goals.targetSets : 0}%`, backgroundColor: colors.progress }]} />
              </View>
            </View>}
          </View>
          {readOnly && (
            <View style={styles.pauseReview}>
              {activeWorkout.pausedAt ? (
                <>
                  <Text style={[styles.detail, { color: colors.textSecondary }]}>暂停于 {formatWorkoutTimestamp(activeWorkout.pausedAt)}</Text>
                  <Text style={[styles.detail, { color: colors.textPrimary }]}>暂停期间不计训练用时和休息，打开草稿仍暂停。继续训练后可确认下一组或打卡。</Text>
                </>
              ) : null}
              {pauseUnsaved && <Text accessibilityRole="alert" style={[styles.detail, { color: colors.danger }]}>
                {paused ? '暂停状态尚未保存到设备。' : '已恢复计时，当前状态尚未保存到设备。'}请重试保存，重启会读取上次保存的草稿。
              </Text>}
              {!clockReversed && recoveryActions}
              <WorkoutPausedRows draft={activeWorkout} currentSetId={focus?.setId} viewedInstance={browsingExerciseId}
                registerAnchor={registerAnchor} onAnchorLayout={onAnchorLayout} />
            </View>
          )}
          {bindingChanged && (
            <View>
              <Text style={[styles.detail, { color: colors.danger }]}>原计划的下一练、周期或分化已变化。草稿仍可查看，无法提交。</Text>
              {!readOnly && recoveryActions}
            </View>
          )}
          {submitError && <Text accessibilityLiveRegion="polite" style={[styles.detail, { color: colors.danger }]}>{submitError}</Text>}
          {planSync.feedback && <Text accessibilityLiveRegion="polite"
            style={[styles.detail, { color: planSync.feedback.error ? colors.danger : colors.success }]}>{planSync.feedback.message}</Text>}
          {!readOnly && emptyFreeWorkout && <StatePanel title="还没有动作" message="添加一个动作开始训练，然后记录并确认每一组。" />}
          {/* 保留输入组件的原文和分侧选择，暂停时隐藏全部可编辑控件及读屏焦点。 */}
          <View style={[styles.list, readOnly && styles.hidden]} accessibilityElementsHidden={readOnly}
            importantForAccessibility={readOnly ? 'no-hide-descendants' : 'auto'}>
            {activeWorkout.exercises.map((item) => {
              const expanded = item.exerciseInstanceId === displayedExerciseId;
              const visible = expanded || showFullList;
              const knownExercise = exerciseById.get(item.exerciseId);
              const name = item.chineseNameSnapshot;
              const recent = references.get(item.exerciseId);
              const row = expanded && total > 1 ? goals?.rows.find(({ planExerciseId }) => planExerciseId === item.planExerciseId) : undefined;
              const split = row && activeWorkout.exercises.some((other) => other !== item && other.planExerciseId === row.planExerciseId);
              const scope = { draftId: activeWorkout.id, exerciseInstanceId: item.exerciseInstanceId };
              const onTeaching = knownExercise ? () => router.push({
                pathname: '/exercise/[id]', params: { id: item.exerciseId, workout: activeWorkout.id, instance: item.exerciseInstanceId },
              }) : undefined;
              const onHistory = () => router.push({
                pathname: '/exercise/history/[id]', params: { id: item.exerciseId, workout: activeWorkout.id },
              });
              const onReplace = item.finish !== 'skipped' && item.sets.some(({ confirmedAt }) => confirmedAt === undefined)
                ? () => setExercisePicker({ kind: 'replace', draftId: activeWorkout.id, exercise: item }) : undefined;
              const focusSetId = focus?.exerciseInstanceId === item.exerciseInstanceId ? focus.setId : undefined;
              const trialScope = trialAssessment?.scope;
              const activeTrial = !readOnly && trial && trialAssessment && focusSetId && trialScope?.draftId === activeWorkout.id
                && trialScope.exerciseInstanceId === item.exerciseInstanceId && trialScope.setId === focusSetId
                ? { trial, draft: activeWorkout, assessment: trialAssessment, pending: inputLocked, tap: trialTap } : undefined;
              const targetBasis = focusSetId && !readOnly && !activeTrial ? draftWorkoutTargetBasis(activeWorkout, item, focusSetId) : undefined;
              const freeActions = isFree ? freeWorkoutExerciseActions(activeWorkout, item.exerciseInstanceId) : undefined;
              const targetSeconds = item.restTargetSeconds ?? session?.exercises.find(({ id }) => id === item.planExerciseId)?.prescription.restSeconds;
              const restControls = restOwnerId === item.exerciseInstanceId ? null : (
                <RestStartButton exerciseName={name} targetSeconds={targetSeconds ?? DEFAULT_REST_TARGET_SECONDS} onStart={() => {
                  startRestTimer({
                    scope,
                    ...(targetSeconds === undefined ? {} : { targetSeconds }),
                    nowIso: new Date().toISOString(),
                  });
                }} />
              );
              return (
                <View key={item.exerciseInstanceId} style={!visible && styles.hidden}>
                  <WorkoutExerciseCard
                    exercise={item} scope={scope} name={name} expanded={expanded && !readOnly} showPlanSource={!!planDraft}
                    showFirstWorkingHelp={showFirstWorkingHelp && focusSetId === focusSet?.id}
                    goalDetail={row ? [split && '替换前后合计', goalText(row), extraText(row)].filter(Boolean).join(' · ') : undefined}
                    onToggle={showFullList && (!expanded || item.exerciseInstanceId !== focus?.exerciseInstanceId) ? () => {
                      if (expanded) setView(null);
                      else if (item.exerciseInstanceId === focus?.exerciseInstanceId) returnToCurrent();
                      else {
                        setBrowsingExerciseId(item.exerciseInstanceId);
                        reveal(item.exerciseInstanceId);
                      }
                    } : undefined}
                    currentSetId={focusSetId} activeTrial={activeTrial}
                    batchDraft={focusSetId && !readOnly ? activeWorkout : undefined} inputLocked={inputLocked || readOnly}
                    canRepeatWorkingSet={isFree && !focus}
                    viewedSetId={expanded ? viewedSetId : undefined}
                    allSets={expanded && allSets}
                    onViewSet={(setId) => {
                      const set = item.sets.find(({ id }) => id === setId);
                      if (set) inputNavigation.focus(workoutInputKey(set.id, set.type === 'timed' ? 'durationSeconds' : 'weightKg'));
                    }}
                    onToggleSets={() => {
                      if (allSets) returnToCurrent();
                      else setView({ draftId: activeWorkout.id, exerciseInstanceId: item.exerciseInstanceId, all: true,
                        ...(viewedSetId ? { setId: viewedSetId } : {}) });
                    }}
                    registerConfirm={registerConfirm}
                    registerAnchor={registerAnchor}
                    onAnchorLayout={onAnchorLayout}
                    inputNavigation={inputNavigation}
                    reference={recent}
                    {...(focusSetId && targetBasis ? { targetReference: {
                      basis: targetBasis, now: referenceTime,
                      apply: (proposal) => {
                        const result = applyWorkoutTargetReference({ ...scope, setId: focusSetId }, proposal);
                        if (result.status === 'blocked') refreshReferenceTime();
                        return result;
                      },
                      restore: (expected, original) => {
                        const latest = useUserStore.getState().activeWorkout;
                        const current = latest && focusForDraft(latest);
                        if (!latest || latest.pausedAt || latest.id !== scope.draftId || current?.setId !== focusSetId
                          || current.exerciseInstanceId !== scope.exerciseInstanceId || expected.id !== focusSetId
                          || !latest.exercises.find((row) => row.exerciseInstanceId === scope.exerciseInstanceId)?.sets.includes(expected)) {
                          return { status: 'blocked', message: '本组输入已变化，无法撤销带入。' };
                        }
                        return onSetCommand({ ...scope, setId: focusSetId, kind: 'edit',
                          patch: { weightKg: original.weightKg ?? null, reps: original.reps ?? null } });
                      },
                    } } : {})}
                    restControls={restControls}
                    onCommand={onSetCommand}
                    onReuse={(proposal) => applyWorkoutSetReuse(scope, proposal)}
                    onAddSet={(type) => {
                      // 同一次点按拿到的序号只可使用一次，连续点按不会追加第二行。
                      const result = isFree && type === 'working'
                        ? applyWorkoutSetCommand({ ...scope, kind: 'add', type, sequence: item.nextSetSequence })
                        : addWorkoutSet(item.planExerciseId, type, scope);
                      if (result.status === 'changed') {
                        const added = result.draft.exercises.find((row) => row.exerciseInstanceId === item.exerciseInstanceId)
                          ?.sets.find((set) => !item.sets.some(({ id }) => id === set.id));
                        if (added) showSet(item.exerciseInstanceId, added.id);
                      }
                      return result;
                    }}
                    onApplyWarmups={(expected, input) => addWarmups(scope, expected, input)}
                    onApplyBarbellLoad={(expected, input, choice) => applyBarbellLoad({ ...scope, setId: expected.id }, expected, input, choice)}
                    onLegacyCompletion={(completed) => updateWorkoutExercise(item.planExerciseId, { completed }, scope)}
                    onNoteChange={(value) => updateWorkoutNote(item.planExerciseId, value, scope)}
                    customExercise={knownExercise !== undefined && 'source' in knownExercise}
                    onOpenTeaching={onTeaching}
                    onOpenHistory={onHistory}
                    {...(item.finish === 'skipped' ? {} : { onOpenAssistant: () => {
                      setAssistantExerciseId(item.exerciseInstanceId);
                      reveal(`assistant-${item.exerciseInstanceId}`);
                    } })}
                    onReplace={onReplace}
                    onMoveToEnd={planDraft && item !== activeWorkout.exercises.at(-1) ? () => moveExerciseToEnd(scope) : undefined}
                    {...(belongsToSuperset(activeWorkout, item) ? { onDissolveSuperset: () => dissolveSuperset(scope) } : {})}
                    onMoveUp={freeActions?.canMoveUp ? () => moveFreeExercise(scope, 'up') : undefined}
                    onMoveDown={freeActions?.canMoveDown ? () => moveFreeExercise(scope, 'down') : undefined}
                    onRemoveExercise={freeActions?.canRemove ? () => removeFreeExercise(scope) : undefined}
                    onAddExercise={openTemporaryPicker}
                    onRemove={(set, remove) => {
                      if (set.confirmedAt !== undefined || set.split?.left.confirmed || set.split?.right.confirmed) {
                        confirmDanger('删除含已确认成绩的组', '这一组的实际成绩将从本次训练移除。', remove);
                      }
                      else remove();
                    }}
                  />
                  {expanded && item.finish !== 'skipped' && assistantExerciseId === item.exerciseInstanceId && (
                    <View collapsable={false} ref={(node) => { registerAnchor(`assistant-${item.exerciseInstanceId}`, node); }} onLayout={onAnchorLayout}>
                      <WorkoutAssistantPanel key={activeWorkout.id} hasTrial={!!activeTrial} draft={activeWorkout} exercise={item} recent={recent} logs={workoutLogs} now={referenceTime}
                        onClose={() => setAssistantExerciseId(null)} onTeaching={onTeaching} onHistory={onHistory} onReplace={onReplace} />
                    </View>
                  )}
                </View>
              );
            })}
          </View>
          {!readOnly && !isFree && focus && total > 1 && (
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: showExercises }}
              aria-expanded={showExercises} onPress={() => {
                if (showExercises && currentSuperset) returnToCurrent();
                setShowExercises(!showExercises);
              }} style={styles.listToggle}>
              <Text style={[styles.link, { color: colors.actionPrimary }]}>{showExercises ? '收起动作清单' : '展开动作清单'}</Text>
              {showExercises ? <ChevronUp size={16} color={colors.actionPrimary} /> : <ChevronDown size={16} color={colors.actionPrimary} />}
            </Pressable>
          )}
          {!readOnly && !emptyFreeWorkout && <Pressable accessibilityRole="button" onPress={openTemporaryPicker} style={styles.listToggle}>
            <Plus size={17} color={colors.actionPrimary} />
            <Text style={[styles.link, { color: colors.actionPrimary }]}>{planDraft ? '临时添加动作' : '添加动作'}</Text>
          </Pressable>}
        </View>
        {!readOnly && focused && finishReview && finishDraft && (
          <WorkoutFinishReview
            review={finishReview}
            draft={finishDraft}
            references={references}
            weightInput={weightInput}
            weightError={weightError}
            onWeightChange={(weight) => { setWeightInput(weight); setWeightError(null); }}
            onClose={() => setFinishDraft(null)}
            onConfirm={confirmFinishReview}
          />
        )}
        {!readOnly && focused && rating && <WorkoutCombinationSheet title="刚完成的组" backLabel="关闭评分" onBack={closeRating}>
          <CombinationForm>
            <WorkoutSetEffortEditor title={[
              rating.exerciseName, `第 ${rating.setNumber} 组`,
              rating.set.supersetRound === undefined ? null : `超级组第 ${rating.set.supersetRound + 1} 轮`,
              rating.set.split ? rating.set.split.endedWith ? `仅${WORKOUT_SET_SIDE_LABELS[rating.set.split.endedWith]}完成` : '左右分记' : null,
            ].filter(Boolean).join(' · ')} initial={rating.set.effort} defaultUnit="rir" autoFocus={Platform.OS === 'web'}
              onClose={closeRating} onSave={(effort) => {
                const command = recordedWorkoutSetEffortCommand(useUserStore.getState().activeWorkout, rating, effort);
                if (!command) return '本组成绩已变化，请关闭后重新查看评分。';
                const result = onSetCommand(command);
                return result.status === 'blocked' ? result.message : undefined;
              }} />
          </CombinationForm>
        </WorkoutCombinationSheet>}
        {!readOnly && planSync.dialog}
        {readOnly ? null : freeChoices ? (
          <ExercisePickerModal visible title="添加动作" exerciseOptions={freeChoices.exercises} exerciseNotices={freeChoices.notices} onClose={closeExercisePicker}
            batch={{ existingIds: activeWorkout.exercises.map(({ exerciseId }) => exerciseId), allowExisting: true, onConfirm: pickFreeExercises }}
          />
        ) : exercisePicker ? (
          <WorkoutExercisePicker visible={focused} profile={profile} onClose={closeExercisePicker} onPick={pickExercise}
            {...(activeWorkout.conditions ? { conditions: activeWorkout.conditions } : {})}
            {...(exercisePicker.kind === 'add' ? { kind: 'add' as const } : { kind: 'replace' as const, originalExerciseId: exercisePicker.exercise.exerciseId })}
            review={transfer && exercisePicker.kind === 'replace' ? (
              <View style={styles.transfer}>
                <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>替换剩余组</Text>
                <Text style={[typography.body, { color: colors.textPrimary }]}>
                  已确认的 {exercisePicker.exercise.sets.filter(({ confirmedAt }) => confirmedAt !== undefined).length} 组保留在「{exercisePicker.exercise.chineseNameSnapshot}」。
                  剩余 {exercisePicker.exercise.sets.filter(({ confirmedAt }) => confirmedAt === undefined).length} 组改为「{exerciseById.get(transfer.exerciseId)?.chineseName ?? transfer.exerciseId}」。原动作的输入不会带入。
                </Text>
                {replacementReference ? (
                  <WorkoutReferenceLink reference={replacementReference} name={exerciseById.get(transfer.exerciseId)?.chineseName ?? transfer.exerciseId}
                    title="查看新动作上次记录" showDate />
                ) : <Text style={[styles.detail, { color: colors.textSecondary }]}>新动作暂无上次记录。</Text>}
                {transfer.error && <Text accessibilityRole="alert" style={[styles.detail, { color: colors.danger }]}>{transfer.error}</Text>}
                <View style={styles.footerActions}>
                  <Pressable accessibilityRole="button" onPress={closeExercisePicker} style={styles.secondaryAction}>
                    <Text style={[styles.link, styles.centeredText, { color: colors.actionPrimary }]}>返回选择</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" onPress={confirmTransfer} style={[styles.primaryAction, { backgroundColor: colors.actionPrimary }]}>
                    <Text style={[styles.actionText, { color: colors.onActionPrimary }]}>转移并替换</Text>
                  </Pressable>
                </View>
              </View>
            ) : undefined}
          />
        ) : null}
      </Screen>
    </KeyboardAvoidingView>
  );
}

function WorkoutClock({ draft, readOnly, error, onClockValidity, onPause, onStop, onExtend }: {
  draft: WorkoutDraft;
  readOnly: boolean;
  error: string | undefined;
  onClockValidity: (draftId: string, blocked: boolean) => void;
  onPause: (event: GestureResponderEvent) => void;
  onStop: (restId: string, nowIso: string) => void;
  onExtend: (restId: string, nowIso: string) => void;
}) {
  const { theme: { colors } } = useAppearance();
  const [nowTick, setNowTick] = useState(Date.now);
  // 前台只刷新显示，切回应用时按真实时间戳重算。
  useFocusEffect(useCallback(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const refresh = () => setNowTick(Date.now());
    const stopRefresh = () => {
      if (timer !== undefined) clearInterval(timer);
      timer = undefined;
    };
    const handleAppState = (state: AppStateStatus) => {
      stopRefresh();
      if (state !== 'active') return;
      refresh();
      timer = setInterval(refresh, 1000);
    };
    const subscription = AppState.addEventListener('change', handleAppState);
    handleAppState(AppState.currentState ?? 'active');
    return () => {
      subscription.remove();
      stopRefresh();
    };
  }, []));
  // 暂停、继续和改组都会立即重绘，读最新时间以免把上一帧误判成时钟回拨。
  const nowIso = new Date().toISOString();
  const clock = workoutClock(draft, nowIso);
  const timing = workoutRestTiming(draft, nowIso);
  const warning = clock.clockReversed ? WORKOUT_CLOCK_REVERSED_MESSAGE : error;
  useEffect(() => onClockValidity(draft.id, clock.clockReversed), [clock.clockReversed, draft.id, nowTick, onClockValidity]);
  const rest = draft.rest;
  return (
    <View>
      {rest && !readOnly && !clock.clockReversed && (
        <RestBanner remainingSeconds={timing.remainingSeconds}
          onStop={() => {
            const now = Date.now();
            onStop(rest.id, new Date(now).toISOString());
            setNowTick(now);
          }}
          onExtend={() => {
            const now = Date.now();
            onExtend(rest.id, new Date(now).toISOString());
            setNowTick(now);
          }}
        />
      )}
      {readOnly && rest && !clock.clockReversed ? <Text accessibilityLabel={`剩余 ${formatDuration(timing.remainingSeconds)}`}
        style={[styles.timerSummary, { color: colors.textPrimary }]}>
        {draft.pausedAt ? '休息已暂停 · ' : ''}休息剩余 {formatRestCountdown(timing.remainingSeconds)}
      </Text> : null}
      <View style={styles.clockRow}>
        <View style={styles.clockValues}>
          <Text style={[styles.timerSummary, { color: colors.textPrimary }]}>训练用时 {formatDuration(clock.durationMs / 1000)}</Text>
          <Text style={[styles.timerSummary, { color: colors.textSecondary }]}>累计休息 {formatDuration(timing.cumulativeSeconds)}</Text>
        </View>
        {!readOnly && !clock.clockReversed && <Pressable accessibilityRole="button" accessibilityLabel="暂停训练"
          accessibilityHint="暂停期间不计训练用时和休息，返回后点继续训练。" onPress={onPause} style={styles.textButton}>
          <Pause size={16} color={colors.actionPrimary} accessible={false} />
          <Text style={[styles.link, { color: colors.actionPrimary }]}>暂停训练</Text>
        </Pressable>}
      </View>
      {warning && <Text accessibilityRole="alert" style={[styles.detail, { color: colors.danger }]}>{warning}</Text>}
    </View>
  );
}

function RestStartButton({ exerciseName, targetSeconds, onStart }: { exerciseName: string; targetSeconds: number; onStart: () => void }) {
  const { theme: { colors } } = useAppearance();
  if (targetSeconds === 0) return <Text style={[styles.detail, { color: colors.textSecondary }]}>已关闭组间休息</Text>;
  if (!Number.isSafeInteger(targetSeconds) || targetSeconds < 0) return <Text style={[styles.detail, { color: colors.danger }]}>休息时长无效</Text>;
  return (
    <Pressable accessibilityLabel={`开始${exerciseName}组间休息`} accessibilityRole="button" onPress={onStart} style={styles.textButton}>
      <Play color={colors.actionPrimary} size={15} />
      <Text style={[styles.link, { color: colors.actionPrimary }]}>开始组间休息 · {formatDuration(targetSeconds)}</Text>
    </Pressable>
  );
}

function RestBanner({ remainingSeconds, onStop, onExtend }: { remainingSeconds: number; onStop: () => void; onExtend: () => void }) {
  const { theme: { colors } } = useAppearance();
  return (
    <View style={[styles.restBanner, { backgroundColor: colors.surfaceInset }]}>
      <View style={styles.restCopy}>
        <View style={styles.restTime}>
          <Clock color={colors.actionPrimary} size={16} accessible={false} />
          <Text accessibilityLabel={`剩余 ${formatDuration(remainingSeconds)}`} style={[styles.metricValue, { color: colors.textPrimary }]}>
            {formatRestCountdown(remainingSeconds)}
          </Text>
        </View>
        <Text accessibilityLiveRegion="polite" aria-live="polite" aria-atomic style={[styles.detail, { color: colors.textSecondary }]}>
          {remainingSeconds === 0 ? '已到时，休息仍累计' : '休息剩余'}
        </Text>
      </View>
      <View style={styles.restActions}>
        <Pressable accessibilityLabel="加 15 秒" accessibilityRole="button" onPress={onExtend} style={styles.textButton}>
          <Text style={[styles.link, { color: colors.actionPrimary }]}>+15 秒</Text>
        </Pressable>
        <Pressable accessibilityLabel="结束休息" accessibilityHint="确认下一组也会结束休息。" accessibilityRole="button" onPress={onStop} style={styles.textButton}>
          <Text style={[styles.link, { color: colors.actionPrimary }]}>结束休息</Text>
        </Pressable>
      </View>
    </View>
  );
}


const styles = StyleSheet.create({
  viewport: { flex: 1 },
  scrollContent: { flexGrow: 1 },
  content: { width: '100%', maxWidth: layout.contentWidth, alignSelf: 'center', paddingTop: spacing.sm, gap: spacing.sm },
  nav: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  navButton: { width: touchTargets.android, minHeight: touchTargets.android, justifyContent: 'center', alignItems: 'center' },
  navTitle: { ...typography.section, flex: 1, minWidth: 0 },
  moreAction: { minHeight: layout.menuRowHeight, flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: spacing.lg, gap: spacing.md },
  header: { gap: spacing.xs },
  detail: typography.supporting,
  link: { ...typography.supporting, fontWeight: '600', flexShrink: 1 },
  progress: { gap: spacing.xs },
  track: { height: 4, borderRadius: radii.pill, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: radii.pill },
  list: { gap: spacing.sm },
  pauseReview: { gap: spacing.sm },
  hidden: { display: 'none' },
  listToggle: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', minHeight: touchTargets.minimum, gap: spacing.sm },
  footer: { borderTopWidth: StyleSheet.hairlineWidth },
  supersetStatus: { width: '100%', maxWidth: layout.contentWidth, alignSelf: 'center', paddingTop: spacing.sm, gap: spacing.xs },
  footerLayout: { width: '100%', maxWidth: layout.contentWidth, alignSelf: 'center', paddingVertical: spacing.sm, gap: spacing.xs },
  timerSummary: { ...typography.supporting, fontVariant: typography.metric.fontVariant },
  clockRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  clockValues: { flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md },
  footerActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch', gap: spacing.sm },
  centeredText: { textAlign: 'center' },
  transfer: { padding: spacing.lg, gap: spacing.md },
  secondaryAction: { minHeight: touchTargets.android, flexGrow: 1, flexBasis: 92, justifyContent: 'center', paddingHorizontal: spacing.sm },
  finishBesideRating: { flexBasis: 78, paddingHorizontal: spacing.xs },
  compactEndLabel: { ...typography.label, fontWeight: '600' },
  effortAction: { minWidth: touchTargets.android, minHeight: touchTargets.android, maxWidth: 72, paddingHorizontal: spacing.xs,
    alignItems: 'center', justifyContent: 'center' },
  primaryAction: { flexGrow: 2, flexBasis: 136, minHeight: touchTargets.android, borderRadius: radii.button,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, padding: spacing.sm },
  actionText: { ...typography.body, fontWeight: '700', flexShrink: 1 },
  resumeAction: { flexBasis: 'auto', flexGrow: 0 },
  recoveryActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: spacing.lg },
  textButton: { minHeight: touchTargets.minimum, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.xs },
  metricValue: { ...typography.section, fontVariant: typography.metric.fontVariant },
  restBanner: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between',
    gap: spacing.xs, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radii.control },
  restCopy: { flexGrow: 1, minWidth: 110 },
  restTime: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  restActions: { flexDirection: 'row', gap: spacing.sm },
});
