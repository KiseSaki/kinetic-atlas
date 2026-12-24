import { Calculator, Check, ChevronRight, Ellipsis, Minus, Plus } from 'lucide-react-native';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View, type GestureResponderEvent } from 'react-native';
import type { BarbellLoadChoice, BarbellPlateInput } from '@/services/barbell-plate-service';
import {
  WORKOUT_SET_TYPE_LABELS, workoutSetReference, workoutSetReuse, workoutSetSideReference,
  type WorkoutDraftEditResult, type WorkoutExerciseReference, type WorkoutSetReuse,
} from '@/services/training-cycle-service';
import { parseWorkoutNumberInput, type WorkoutNumberField } from '@/services/workout-number-input';
import { formatWorkoutSetEffort } from '@/services/workout-set-effort';
import type { WorkoutTargetReference } from '@/services/workout-target-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutDraftExercise, WorkoutSetDraft, WorkoutSetEdit } from '@/types/training';
import { BarbellPlateCalculatorModal } from './BarbellPlateCalculator';
import { setValuesText, WorkoutReferenceLink } from './WorkoutReferenceLink';
import { WorkoutTargetReferencePanel, type WorkoutTargetContext } from './WorkoutTargetReference';
import { WorkoutTrialAction, type ActiveTrial } from './WorkoutTrialAction';
import type { BatchInput } from './use-workout-batch-entry';
import { workoutInputKey, workoutInputTab, type WorkoutInputNavigation } from './use-workout-input-navigation';
import { editableTargetNumber, readWorkoutInput, workoutInputFields, workoutPendingText, workoutReuseText, workoutSetTarget } from './workout-set-input';

const { radii, spacing, touchTargets, typography } = appearanceTokens;

export interface WorkoutSetTargetReference extends WorkoutTargetContext {
  apply: (target: WorkoutTargetReference) => WorkoutDraftEditResult;
  restore: (expected: WorkoutSetDraft, original: WorkoutSetDraft) => WorkoutDraftEditResult;
}

export interface WorkoutSetDisplay {
  expanded?: boolean;
  inputLocked?: boolean;
  onExpand?: () => void;
  exercise?: WorkoutDraftExercise;
  onReuse?: ((proposal: WorkoutSetReuse) => WorkoutDraftEditResult) | undefined;
}

interface WorkoutSetRowProps extends WorkoutSetDisplay {
  exerciseName: string;
  set: WorkoutSetDraft;
  index: number;
  variant?: 'current' | 'compact';
  showFirstWorkingHelp?: boolean;
  reference?: WorkoutExerciseReference | undefined;
  referenceIndex?: number;
  showReference?: boolean;
  navigation: WorkoutInputNavigation;
  registerConfirm?: (setId: string, confirm: (() => boolean) | null) => void;
  targetReference?: WorkoutSetTargetReference;
  activeTrial?: ActiveTrial;
  registerBatchInput?: (id: string, input: BatchInput | null) => void;
  onInputChange?: () => void;
  onApplyBarbellLoad?: (expected: WorkoutSetDraft, input: BarbellPlateInput, choice: BarbellLoadChoice) => WorkoutDraftEditResult;
  onConfirm: (patch: Omit<WorkoutSetEdit, 'type'>) => boolean;
  onUndo: () => void;
  onEdit: (patch: WorkoutSetEdit) => void;
}

const fields = {
  weightKg: { label: '重量', unit: 'kg' },
  reps: { label: '次数', unit: '次' },
  durationSeconds: { label: '时长', unit: '秒' },
} as const satisfies Record<WorkoutNumberField, { label: string; unit: string }>;

export function WorkoutSetRow({
  exerciseName, set, index, variant = 'compact', showFirstWorkingHelp, reference, referenceIndex = index, showReference = true,
  navigation, registerConfirm, targetReference, activeTrial, onApplyBarbellLoad, onConfirm, onUndo, onEdit, expanded = true, onExpand, exercise, onReuse,
  registerBatchInput, inputLocked, onInputChange,
}: WorkoutSetRowProps) {
  const { theme: { colors } } = useAppearance();
  const { fontScale } = useWindowDimensions();
  const latestText = useRef<Partial<Record<WorkoutNumberField, string>>>({});
  const [editingText, setEditingText] = useState<Partial<Record<WorkoutNumberField, string>>>({});
  const trialInput = useRef<{ source: ActiveTrial['trial']['source']; text: typeof editingText } | null>(null);
  const [carried, setCarried] = useState<{
    expected: WorkoutSetDraft; original: WorkoutSetDraft;
    appliedText: typeof editingText; originalText: typeof editingText;
  }>();
  const [errors, setErrors] = useState<Partial<Record<WorkoutNumberField, string>>>({});
  const [weightMenu, setWeightMenu] = useState(false);
  const [reuseError, setReuseError] = useState<string>();
  const [plateCalculator, setPlateCalculator] = useState<{ expected: WorkoutSetDraft; targetText: string } | null>(null);
  const confirmed = set.confirmedAt !== undefined;
  const current = expanded && variant === 'current' && !confirmed;
  const target = current && workoutSetTarget(set.type, exercise, referenceIndex);
  const reuse = current && exercise && onReuse ? workoutSetReuse(exercise, set.id) : undefined;
  const rowFields = workoutInputFields[set.type === 'timed' ? 'timed' : 'repetitions'];
  const label = `第 ${index + 1} 组`;
  const a11yGroup = `${exerciseName}，${label}，${WORKOUT_SET_TYPE_LABELS[set.type]}`;
  const previous = !confirmed && reference ? workoutSetReference(reference, referenceIndex, set.type) : null;
  const sameTrialSource = activeTrial && reference?.logId === activeTrial.trial.source.logId
    && previous?.sourceSetId === activeTrial.trial.source.setId;
  const split = !confirmed && !previous && reference
    ? workoutSetSideReference(reference, referenceIndex, set.type, 'left') ?? workoutSetSideReference(reference, referenceIndex, set.type, 'right')
    : null;
  const effort = set.effort ? formatWorkoutSetEffort(set.effort) : '';
  const activeField = confirmed ? undefined : rowFields.find((field) => navigation.activeKey === workoutInputKey(set.id, field));
  const next = activeField ? navigation.nextKey(workoutInputKey(set.id, activeField)) : undefined;

  const showError = (field: WorkoutNumberField, reason?: string) => {
    setErrors((current) => {
      if (current[field] === reason) return current;
      const next = { ...current };
      if (reason === undefined) delete next[field];
      else next[field] = reason;
      return next;
    });
  };
  const updateRawText = (field: WorkoutNumberField, raw: string) => {
    if (confirmed || inputLocked) return;
    onInputChange?.();
    setReuseError(undefined);
    const next = { ...latestText.current, [field]: raw };
    latestText.current = next;
    setEditingText(next);
    const parsed = parseWorkoutNumberInput(raw, field);
    showError(field, parsed.kind === 'invalid' ? parsed.reason : undefined);
    if (parsed.kind !== 'invalid') onEdit({ [field]: parsed.kind === 'value' ? parsed.value : null });
  };
  const step = (field: WorkoutNumberField, delta: number) => {
    if (inputLocked) return;
    onInputChange?.();
    const raw = latestText.current[field];
    const parsed = raw === undefined ? undefined : parseWorkoutNumberInput(raw, field);
    if (parsed?.kind === 'invalid') {
      showError(field, parsed.reason);
      return;
    }
    const value = parsed === undefined ? set[field] ?? 0 : parsed.kind === 'value' ? parsed.value : 0;
    const stepped = Math.max(0, value + delta);
    const valueText = String(value);
    const fractionalDigits = valueText.includes('e') ? undefined : valueText.split('.')[1]?.length;
    const advanced = field === 'weightKg' && fractionalDigits !== undefined
      ? Number(stepped.toFixed(fractionalDigits)) : stepped;
    if (!Number.isFinite(advanced) || (field !== 'weightKg' && !Number.isSafeInteger(advanced))) {
      showError(field, '已到可保存的数值范围。');
      return;
    }
    const pendingValue = advanced === 0 && field !== 'weightKg' ? null : advanced;
    const numberText = pendingValue === null ? '' : String(pendingValue);
    const next = { ...latestText.current };
    if (numberText.includes('e')) delete next[field];
    else next[field] = numberText;
    latestText.current = next;
    setEditingText(next);
    showError(field);
    onEdit({ [field]: pendingValue });
  };
  const inputIssue = (compareStored = false) => {
    for (const field of ['weightKg', 'reps'] as const) {
      const raw = latestText.current[field];
      if (raw !== editingText[field]) return '本组输入已变化，请重新核对。';
      if (raw === undefined) continue;
      const parsed = parseWorkoutNumberInput(raw, field);
      if (parsed.kind === 'invalid') return '本组还有未完成的输入，请先修正或清空。';
      // 合法输入逐字提交，快照不应覆盖过期或尚未保存的编辑。
      if (compareStored && (parsed.kind === 'value' ? parsed.value : undefined) !== set[field]) return '输入尚未保存，请先核对。';
    }
    return undefined;
  };
  const refreshFields = (next: typeof editingText = {}) => {
    latestText.current = next;
    setEditingText(next);
    showError('weightKg');
    showError('reps');
    setCarried(undefined);
    setReuseError(undefined);
  };
  useLayoutEffect(() => {
    if (!registerBatchInput || confirmed || set.type !== 'working') return;
    registerBatchInput(set.id, {
      issue: () => {
        const issue = inputIssue(true);
        return issue ? label + ' · ' + issue : undefined;
      },
      refresh: refreshFields,
    });
    return () => registerBatchInput(set.id, null);
  });
  const displayTrial = (undo: boolean) => {
    if (!activeTrial) return;
    // 写盘成功后才让输入框显示新组值。原编辑文本只还给同一次带入，重启后直接读恢复的草稿。
    const source = activeTrial.trial.source;
    const next = undo && trialInput.current?.source === source ? trialInput.current.text : {};
    trialInput.current = undo ? null : { source, text: editingText };
    refreshFields(next);
  };
  const applyTarget = (target: WorkoutTargetReference) => {
    if (!targetReference || confirmed || set.type !== 'working') return '当前组已变化，请重新查看参考目标。';
    const issue = inputIssue();
    if (issue) return issue;
    const result = targetReference.apply(target);
    if (result.status === 'blocked') return result.message;
    const expected = result.draft.exercises.find((row) => row.exerciseInstanceId === exercise?.exerciseInstanceId)
      ?.sets.find((row) => row.id === set.id);
    if (!expected) return '本组已变化，请重新查看。';
    // 数字编辑优先读取本行原文，因此成功带入后同时更新两项本地文本。
    const next = {
      ...latestText.current,
      weightKg: editableTargetNumber.format(target.weightKg),
      reps: String(target.reps),
    };
    setCarried({ expected, original: set, appliedText: next, originalText: editingText });
    latestText.current = next;
    setEditingText(next);
    showError('weightKg');
    showError('reps');
    return undefined;
  };
  const undoTarget = () => {
    if (!targetReference || !carried || carried.appliedText !== latestText.current) return;
    const result = targetReference.restore(carried.expected, carried.original);
    if (result.status === 'blocked') { setReuseError(result.message); return; }
    latestText.current = carried.originalText;
    setEditingText(carried.originalText);
    setCarried(undefined);
    setReuseError(undefined);
  };
  const applyPlateLoad = (input: BarbellPlateInput, choice: BarbellLoadChoice) => {
    if (!onApplyBarbellLoad || !plateCalculator) return '当前组已变化，请重新打开配重计算器。';
    const result = onApplyBarbellLoad(plateCalculator.expected, input, choice);
    if (result.status === 'blocked') return result.message;
    const weight = result.draft.exercises.flatMap(({ sets }) => sets).find(({ id }) => id === set.id)?.weightKg;
    if (weight === undefined) return '未读取到此组重量，请重新打开配重计算器。';

    // 回填同步本行重量原文，避免下一次确认继续使用打开前的旧输入。
    const next = { ...latestText.current, weightKg: editableTargetNumber.format(weight) };
    latestText.current = next;
    setEditingText(next);
    showError('weightKg');
    setPlateCalculator(null);
    setWeightMenu(false);
    return undefined;
  };
  const confirmCurrentValues = () => {
    if (confirmed || !expanded || inputLocked) return false;
    const { patch, errors: invalid, firstInvalid } = readWorkoutInput(set.type, set, latestText.current);
    setErrors(invalid);
    if (firstInvalid) {
      navigation.focus(workoutInputKey(set.id, firstInvalid));
      return false;
    }
    const saved = onConfirm(patch);
    if (saved && navigation.activeKey !== null) navigation.dismiss(navigation.activeKey);
    return saved;
  };
  const confirmRef = useRef(confirmCurrentValues);
  useLayoutEffect(() => { confirmRef.current = confirmCurrentValues; });
  useLayoutEffect(() => {
    if (!registerConfirm || confirmed || !expanded) return;
    registerConfirm(set.id, () => confirmRef.current());
    return () => registerConfirm(set.id, null);
  }, [confirmed, expanded, registerConfirm, set.id]);
  const advance = (field: WorkoutNumberField) => {
    const key = workoutInputKey(set.id, field);
    const following = navigation.nextKey(key);
    if (following) navigation.focus(following);
    else navigation.dismiss(key);
  };

  if (confirmed) {
    const values = [setValuesText(set), effort].filter(Boolean).join(' · ');
    return (
      <View style={[styles.completedRow, { borderTopColor: colors.divider }]}>
        <View style={styles.heading}>
          <View style={styles.labels}>
            <Text style={[styles.title, { color: colors.textPrimary }]}>{label}</Text>
            <Text style={[styles.tag, { color: colors.textSecondary }]}>{WORKOUT_SET_TYPE_LABELS[set.type]}</Text>
            <View style={styles.confirmed}>
              <Check size={14} color={colors.success} accessible={false} />
              <Text style={[styles.tag, { color: colors.success }]}>已确认</Text>
            </View>
          </View>
          {values ? <Text style={[styles.completedValues, { color: colors.textSecondary }]}>{values}</Text> : null}
        </View>
        <Pressable
          accessibilityLabel={`撤销确认${a11yGroup}`}
          accessibilityRole="button"
          onPress={onUndo}
          style={({ pressed }) => [styles.action, pressed && styles.pressed]}
        >
          <Text style={[styles.actionText, { color: colors.actionPrimary }]}>撤销</Text>
        </Pressable>
      </View>
    );
  }

  if (!expanded) {
    return <WorkoutPendingRow label={`${label} · ${WORKOUT_SET_TYPE_LABELS[set.type]}`}
      values={workoutPendingText(set.type, set, editingText) || workoutSetTarget(set.type, exercise, referenceIndex)}
      error={Object.values(errors)[0]} onExpand={onExpand} />;
  }

  return (
    <View style={[styles.row, current ? [styles.currentRow, { backgroundColor: colors.surfaceInset, borderColor: colors.divider }]
      : [styles.compactRow, { borderTopColor: colors.divider }]]}>
      <View style={styles.top}>
        <View style={styles.heading}>
          <View style={styles.labels}>
            <Text accessibilityLabel={current ? `当前，${label}` : undefined}
              style={[current ? styles.currentTitle : styles.title, { color: colors.textPrimary }]}>{label}</Text>
            {set.type !== 'working' && <Text style={[styles.tag, { color: colors.textSecondary }]}>{WORKOUT_SET_TYPE_LABELS[set.type]}</Text>}
            {target ? <Text style={[styles.tag, { color: colors.textSecondary }]}>{target}</Text> : null}
            {effort ? <Text style={[styles.tag, { color: colors.textSecondary }]}>{effort}</Text> : null}
          </View>
        </View>
        {onApplyBarbellLoad && (
          <Pressable accessibilityRole="button" accessibilityLabel={`重量工具，${a11yGroup}`} accessibilityState={{ expanded: weightMenu }} aria-expanded={weightMenu}
            onPress={() => setWeightMenu(!weightMenu)} style={styles.weightTools}>
            <Ellipsis color={colors.actionPrimary} size={20} />
          </Pressable>
        )}
        {(!current || !registerConfirm) && (
          <Pressable
            accessibilityLabel={`确认${a11yGroup}`}
            accessibilityRole="button"
            onPress={confirmCurrentValues}
            style={({ pressed }) => [styles.action, styles.outlineAction, { borderColor: colors.controlBorder }, pressed && styles.pressed]}
          >
            <Text style={[styles.actionText, { color: colors.actionPrimary }]}>确认</Text>
          </Pressable>
        )}
      </View>
      {current && showFirstWorkingHelp && <Text style={[typography.supporting, { color: colors.textSecondary }]}>
        填写次数。重量留空表示未知，填 0 表示无负重。
      </Text>}
      <View style={styles.fields}>
        {rowFields.map((field) => {
          const stored = set[field];
          const value = editingText[field] ?? (stored === undefined ? '' : String(stored));
          return (
            <NumberField
              key={field} field={field} inputKey={workoutInputKey(set.id, field)} a11yGroup={a11yGroup}
              disabled={!!inputLocked}
              value={value} large={current} stacked={fontScale >= 1.4} navigation={navigation} error={errors[field]}
              onChange={(text) => updateRawText(field, text)} onStep={(delta) => step(field, delta)}
              onSubmit={(text) => {
                if (text !== (latestText.current[field] ?? (stored === undefined ? '' : String(stored)))) updateRawText(field, text);
                advance(field);
              }}
            />
          );
        })}
      </View>
      {activeField && <WorkoutInputActions navigation={navigation} inputKey={workoutInputKey(set.id, activeField)} next={next} />}
      {current && activeTrial && <WorkoutTrialAction value={activeTrial} inputIssue={inputIssue} onApplied={displayTrial} />}
      {reuse && onReuse && <WorkoutReuseAction proposal={reuse} onPress={(event) => {
        if (activeTrial?.tap.isRepeat(event)) return;
        const result = onReuse(reuse);
        setReuseError(result.status === 'blocked' ? result.message : undefined);
        if (result.status !== 'changed') return;
        const text = workoutReuseText(latestText.current, reuse.values);
        latestText.current = text;
        setEditingText(text);
        for (const field of rowFields) if (reuse.values[field] !== undefined) showError(field);
      }} />}
      {reuseError && <Text accessibilityRole="alert" style={[styles.error, { color: colors.danger }]}>{reuseError}</Text>}
      {onApplyBarbellLoad && weightMenu ? (
        <Pressable accessibilityRole="button" onPress={() => {
          if (navigation.activeKey) navigation.dismiss(navigation.activeKey);
          else Keyboard.dismiss();
          setPlateCalculator({
            expected: set,
            targetText: latestText.current.weightKg ?? (set.weightKg === undefined ? '' : editableTargetNumber.format(set.weightKg)),
          });
        }} style={styles.weightMenu}>
          <Calculator color={colors.actionPrimary} size={17} />
          <Text style={[styles.actionText, { color: colors.actionPrimary }]}>杠铃配重计算器</Text>
        </Pressable>
      ) : null}
      {onApplyBarbellLoad && plateCalculator ? (
        <BarbellPlateCalculatorModal targetText={plateCalculator.targetText} groupName={a11yGroup}
          onApply={applyPlateLoad} onClose={() => setPlateCalculator(null)} />
      ) : null}
      {showReference && !sameTrialSource && !reference?.summary && (reference && previous ? (
        <WorkoutReferenceLink reference={reference} source={previous} name={exerciseName} values={setValuesText(previous.values)} showDate={current} />
      ) : reference && split ? (
        <WorkoutReferenceLink reference={reference} source={split} name={exerciseName} title="上次为左右分开记录" />
      ) : (
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>{reference ? '上次没有对应组' : '无上次'}</Text>
      ))}
      {current && targetReference && set.type === 'working' && (
        carried?.expected === set && carried.appliedText === editingText ? (
          <View style={styles.labels}>
            <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.success }]}>已带入本组，可编辑后确认。</Text>
            <Pressable accessibilityRole="button" onPress={undoTarget}
              style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
              <Text style={[styles.actionText, { color: colors.actionPrimary }]}>撤销带入</Text>
            </Pressable>
          </View>
        ) : <WorkoutTargetReferencePanel {...targetReference} onApply={applyTarget}
          inputKey={JSON.stringify([set.weightKg, set.reps, editingText.weightKg, editingText.reps])} />
      )}
    </View>
  );
}

export function WorkoutPendingRow({ label, values, error, onExpand }: {
  label: string; values: string; error: string | undefined; onExpand: (() => void) | undefined;
}) {
  const { theme: { colors } } = useAppearance();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: false }} aria-expanded={false} accessibilityHint="展开编辑这组"
      onPress={onExpand} style={({ pressed }) => [styles.pending, { borderTopColor: colors.divider }, pressed && styles.pressed]}>
      <View style={styles.heading}>
        <Text style={[styles.title, { color: colors.textPrimary }]}>{label}</Text>
        {values ? <Text style={[styles.completedValues, { color: colors.textSecondary }]}>{values}</Text> : null}
        {error ? <Text style={[styles.error, { color: colors.danger }]}>{error}</Text> : null}
      </View>
      <Text style={[styles.tag, { color: colors.textSecondary }]}>待确认</Text>
      <ChevronRight size={16} color={colors.actionPrimary} accessible={false} />
    </Pressable>
  );
}

export function WorkoutReuseAction({ proposal, onPress }: { proposal: WorkoutSetReuse; onPress: (event: GestureResponderEvent) => void }) {
  const { theme: { colors } } = useAppearance();
  const side = proposal.side === 'left' ? '左侧' : proposal.side === 'right' ? '右侧' : '';
  return (
    <Pressable accessibilityRole="button" onPress={onPress} accessibilityHint="仅填入当前输入，仍需确认"
      style={({ pressed }) => [styles.reuse, { backgroundColor: colors.surfaceRaised, borderColor: colors.controlBorder }, pressed && styles.pressed]}>
      <Text style={[styles.actionText, { color: colors.actionPrimary }]}>
        沿用本次第 {proposal.sourceNumber} 组{side} · {workoutPendingText(proposal.type, proposal.values)}
      </Text>
    </Pressable>
  );
}

export function WorkoutInputActions({ navigation, inputKey, next }: {
  navigation: WorkoutInputNavigation; inputKey: string; next: string | undefined;
}) {
  const { theme: { colors } } = useAppearance();
  return (
    <View style={styles.keyboardActions}>
      {next && (
        <Pressable accessibilityRole="button" onPress={() => navigation.focus(next)} style={styles.keyboardButton}>
          <Text style={[styles.actionText, { color: colors.actionPrimary }]}>下一格</Text>
        </Pressable>
      )}
      <Pressable accessibilityRole="button" onPress={() => navigation.dismiss(inputKey)} style={styles.keyboardButton}>
        <Text style={[styles.actionText, { color: colors.actionPrimary }]}>收起键盘</Text>
      </Pressable>
    </View>
  );
}

export function NumberField({ field, inputKey, a11yGroup, value, large, stacked, navigation, error, onChange, onStep, onSubmit, disabled }: {
  field: WorkoutNumberField; inputKey: string; a11yGroup: string; value: string; large: boolean; stacked: boolean; navigation: WorkoutInputNavigation;
  error: string | undefined;
  disabled?: boolean;
  onChange: (text: string) => void; onStep?: (delta: number) => void; onSubmit: (text: string) => void;
}) {
  const { theme: { colors, scheme } } = useAppearance();
  const { register } = navigation;
  const attachInput = useCallback((node: TextInput | null) => register(inputKey, node), [inputKey, register]);
  const { label, unit } = fields[field];
  const decimal = field === 'weightKg';
  const active = navigation.activeKey === inputKey;
  const submitLabel = navigation.nextKey(inputKey) ? 'next' : 'done';
  return (
    <View style={[styles.field, stacked && styles.stackedField]}>
      <Text style={[styles.unit, { color: colors.textSecondary }]}>{label}（{unit}）</Text>
      <View style={[styles.fieldControl, {
        backgroundColor: large ? colors.surfaceRaised : colors.surfaceInset,
        borderColor: error ? colors.danger : active ? colors.focusRing : colors.controlBorder,
      }]}>
        <TextInput
          ref={attachInput}
          editable={!disabled}
          accessibilityLabel={`${a11yGroup}，${label}（${unit}）`}
          accessibilityHint={error}
          aria-invalid={error !== undefined}
          inputMode={decimal ? 'decimal' : 'numeric'}
          keyboardType={decimal ? 'decimal-pad' : 'number-pad'}
          keyboardAppearance={scheme}
          enterKeyHint={submitLabel}
          submitBehavior="submit"
          blurOnSubmit={false}
          autoCorrect={false}
          spellCheck={false}
          selectTextOnFocus
          placeholder="—"
          placeholderTextColor={colors.textSecondary}
          value={value}
          onChangeText={onChange}
          onFocus={() => navigation.activate(inputKey)}
          onKeyPress={(event) => workoutInputTab(navigation, inputKey, event)}
          onSubmitEditing={({ nativeEvent }) => onSubmit(nativeEvent.text)}
          style={[styles.value, large && styles.metricInput, { color: colors.textPrimary }]}
        />
        {onStep && <View style={[styles.adjustments, { borderTopColor: colors.divider }]}>
          <Pressable accessibilityRole="button" accessibilityLabel={`${a11yGroup}，减少${label}`} disabled={disabled} onPress={() => onStep(-1)}
            style={({ pressed }) => [styles.step, pressed && styles.pressed]}>
            <Minus size={16} color={colors.actionPrimary} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={`${a11yGroup}，增加${label}`} disabled={disabled} onPress={() => onStep(1)}
            style={({ pressed }) => [styles.step, pressed && styles.pressed]}>
            <Plus size={16} color={colors.actionPrimary} />
          </Pressable>
        </View>}
      </View>
      {error && <Text accessibilityLiveRegion="polite" aria-live="polite" style={[styles.error, { color: colors.danger }]}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, gap: spacing.xs },
  currentRow: { borderRadius: radii.control, borderWidth: StyleSheet.hairlineWidth },
  compactRow: { borderTopWidth: StyleSheet.hairlineWidth },
  completedRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: spacing.sm },
  pending: { minHeight: touchTargets.android, padding: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth },
  reuse: { minHeight: touchTargets.minimum, borderRadius: radii.small, borderWidth: StyleSheet.hairlineWidth, justifyContent: 'center', padding: spacing.xs },
  top: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  heading: { flex: 1, minWidth: 0 },
  labels: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.sm, rowGap: spacing.xs },
  title: { ...typography.supporting, fontWeight: '600' },
  currentTitle: { ...typography.section, flexShrink: 1 },
  tag: typography.label,
  confirmed: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  completedValues: { ...typography.supporting, fontVariant: typography.metric.fontVariant },
  action: { minHeight: touchTargets.minimum, minWidth: touchTargets.minimum, maxWidth: '45%', paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs, borderRadius: radii.small, alignItems: 'center', justifyContent: 'center' },
  outlineAction: { borderWidth: 1 },
  actionText: { ...typography.supporting, fontWeight: '600', textAlign: 'center' },
  pressed: { opacity: 0.78 },
  fields: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  weightTools: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: 'center', justifyContent: 'center' },
  weightMenu: { minHeight: touchTargets.android, flexDirection: 'row', alignSelf: 'flex-start', alignItems: 'center', gap: spacing.xs },
  field: { flexGrow: 1, flexBasis: 90, minWidth: 0, gap: spacing.xs },
  stackedField: { flexBasis: '100%' },
  fieldControl: { minHeight: touchTargets.minimum, borderWidth: 1, borderRadius: radii.control },
  adjustments: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth },
  step: { flex: 1, minHeight: touchTargets.minimum, alignItems: 'center', justifyContent: 'center' },
  value: { ...typography.body, fontWeight: '700', fontVariant: typography.metric.fontVariant, minWidth: 0,
    minHeight: touchTargets.minimum, paddingVertical: spacing.xs, paddingHorizontal: spacing.sm, textAlign: 'center' },
  metricInput: { ...typography.metric },
  unit: typography.label,
  error: typography.supporting,
  keyboardActions: { flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: spacing.sm },
  keyboardButton: { minHeight: touchTargets.minimum, minWidth: touchTargets.minimum, paddingHorizontal: spacing.sm, justifyContent: 'center' },
});
