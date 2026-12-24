import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react-native';
import { confirmPlanAction } from '@/hooks/use-plan-editor-navigation';
import { WORKOUT_CLOCK_REVERSED_MESSAGE, WORKOUT_SET_TYPE_LABELS, workoutSetReference, workoutSetReuse, workoutSetSideReference, type WorkoutDraftEditResult, type WorkoutExerciseReference } from '@/services/training-cycle-service';
import { parseWorkoutNumberInput } from '@/services/workout-number-input';
import { formatWorkoutSetEffort } from '@/services/workout-set-effort';
import { hasWorkoutSetSideInput, WORKOUT_SET_SIDES as sides, WORKOUT_SET_SIDE_LABELS as sideLabels } from '@/services/workout-set-sides';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutExerciseSetCommand, WorkoutExerciseSetScope, WorkoutSetDraft, WorkoutSetSide, WorkoutSetSideInput } from '@/types/training';
import { WorkoutReferenceLink } from './WorkoutReferenceLink';
import { NumberField, WorkoutInputActions, WorkoutPendingRow, WorkoutReuseAction, type WorkoutSetDisplay } from './WorkoutSetRow';
import { workoutInputKey, type WorkoutInputNavigation } from './use-workout-input-navigation';
import { readWorkoutInput, workoutInputFields, workoutPendingText, workoutReuseText } from './workout-set-input';

const { radii, spacing, touchTargets, typography } = appearanceTokens;
const fields = workoutInputFields.repetitions;
type Side = WorkoutSetSide;
type SideField = typeof fields[number];
type TextFields = Partial<Record<SideField, string>>;
type SideText = Partial<Record<Side, TextFields>>;

export function WorkoutSetSidesMenu({ rows, onToggle }: {
  rows: readonly { set: WorkoutSetDraft; index: number }[];
  onToggle: (setId: string, enabled: boolean) => WorkoutDraftEditResult;
}) {
  const { theme: { colors } } = useAppearance();
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState<string>();
  const toggle = (set: WorkoutSetDraft) => {
    const enabled = !set.split;
    const change = () => {
      const result = onToggle(set.id, enabled);
      setError(result.status === 'blocked' ? result.message : undefined);
    };
    if (enabled && (set.weightKg !== undefined || set.reps !== undefined)) {
      confirmPlanAction('启用左右分开记录？', '切换会清空本组已填的普通重量和次数。分侧后，重量按单侧录入。', '启用分侧', change, true);
    } else {
      change();
    }
  };

  return (
    <View>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} aria-expanded={expanded} onPress={() => setExpanded(!expanded)} style={styles.menuToggle}>
        <Text style={[styles.bold, styles.grow, { color: colors.actionPrimary }]}>左右分开记录</Text>
        {expanded ? <ChevronDown size={17} color={colors.actionPrimary} /> : <ChevronRight size={17} color={colors.actionPrimary} />}
      </Pressable>
      {expanded ? (
        <View style={[styles.menu, { backgroundColor: colors.surfaceInset }]}>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>选择要切换的组。开启后，重量按单侧录入，左右独立确认。</Text>
          {rows.map(({ set, index }) => {
            const title = `第 ${index + 1} 组 · ${WORKOUT_SET_TYPE_LABELS[set.type]}`;
            const description = set.split ? '关闭分侧' : '启用分侧';
            const disabled = Boolean(set.split && hasWorkoutSetSideInput(set.split));
            return (
              <View key={set.id}>
                <Pressable accessibilityRole="button" accessibilityLabel={`${title}，${description}`} accessibilityState={{ disabled }} disabled={disabled}
                  onPress={() => toggle(set)} style={[styles.menuRow, { borderColor: colors.divider }]}>
                  <Text style={[typography.supporting, styles.grow, { color: colors.textPrimary }]}>{title}</Text>
                  <Text style={[typography.supporting, { color: disabled ? colors.textDisabled : colors.actionPrimary }]}>{description}</Text>
                </Pressable>
                {disabled ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>撤销确认并清空两侧数值后可关闭。</Text> : null}
              </View>
            );
          })}
          {error ? <Text accessibilityRole="alert" style={[typography.supporting, { color: colors.danger }]}>{error}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

export function WorkoutSetSidesRow({
  set, split, index, exerciseName, current, scope, registerConfirm, onCommand, reference, referenceIndex,
  expanded = true, exercise, onExpand, onReuse, navigation, inputLocked,
}: WorkoutSetDisplay & {
  set: WorkoutSetDraft;
  split: NonNullable<WorkoutSetDraft['split']>;
  index: number;
  exerciseName: string;
  current: boolean;
  navigation: WorkoutInputNavigation;
  scope: WorkoutExerciseSetScope;
  registerConfirm: (id: string, handler: (() => boolean) | null) => void;
  onCommand: (command: WorkoutExerciseSetCommand) => WorkoutDraftEditResult;
  reference: WorkoutExerciseReference | undefined;
  referenceIndex: number;
}) {
  const { theme: { colors } } = useAppearance();
  const { fontScale } = useWindowDimensions();
  const [chosenSide, setChosenSide] = useState<Side>('left');
  const [editingText, setEditingText] = useState<SideText>({});
  const [errors, setErrors] = useState<SideText>({});
  const [commandError, setCommandError] = useState<string>();
  const latestText = useRef<SideText>({});
  const complete = set.confirmedAt !== undefined;
  const activeSide = complete ? undefined : !split[chosenSide].confirmed ? chosenSide : sides.find((side) => !split[side].confirmed);
  const reuse = current && expanded && activeSide && exercise && onReuse ? workoutSetReuse(exercise, set.id, activeSide) : undefined;
  const singleSide = !complete && split.left.confirmed !== split.right.confirmed ? (split.left.confirmed ? 'left' : 'right') : undefined;
  const label = `第 ${index + 1} 组`;
  const title = `${label} · ${WORKOUT_SET_TYPE_LABELS[set.type]}`;
  const references = {
    left: workoutSetSideReference(reference, referenceIndex, set.type, 'left'),
    right: workoutSetSideReference(reference, referenceIndex, set.type, 'right'),
  };
  const hasPreviousSide = !!(references.left || references.right);
  const ordinary = hasPreviousSide ? null : workoutSetReference(reference, referenceIndex, set.type);

  const report = (result: WorkoutDraftEditResult) => {
    setCommandError(result.status === 'blocked' && result.message !== WORKOUT_CLOCK_REVERSED_MESSAGE ? result.message : undefined);
    return result.status !== 'blocked';
  };
  const update = (side: Side, field: SideField, raw: string) => {
    const next = { ...latestText.current, [side]: { ...latestText.current[side], [field]: raw } };
    latestText.current = next;
    setEditingText(next);
    const parsed = parseWorkoutNumberInput(raw, field);
    setErrors((prior) => {
      const messages = { ...prior[side] };
      if (parsed.kind === 'invalid') messages[field] = parsed.reason;
      else delete messages[field];
      return { ...prior, [side]: messages };
    });
    if (parsed.kind !== 'invalid') {
      report(onCommand({ ...scope, kind: 'edit-side', setId: set.id, side, patch: { [field]: parsed.kind === 'value' ? parsed.value : null } }));
    }
  };
  const confirm = (side: Side) => {
    if (complete || !expanded || split[side].confirmed) return false;
    const { patch, errors: invalid, firstInvalid } = readWorkoutInput(set.type, split[side], latestText.current[side] ?? {}, true);
    setErrors((prior) => ({ ...prior, [side]: invalid }));
    if (firstInvalid) {
      navigation.focus(workoutInputKey(set.id, firstInvalid));
      return false;
    }
    const saved = report(onCommand({ ...scope, kind: 'confirm-side', setId: set.id, side, patch, confirmedAt: new Date().toISOString() }));
    if (saved && navigation.activeKey) navigation.dismiss(navigation.activeKey);
    return saved;
  };
  const confirmCurrent = useRef<() => boolean>(() => false);
  useLayoutEffect(() => {
    confirmCurrent.current = () => activeSide !== undefined && confirm(activeSide);
  });
  useLayoutEffect(() => {
    if (!expanded || complete) return;
    registerConfirm(set.id, () => confirmCurrent.current());
    return () => registerConfirm(set.id, null);
  }, [complete, expanded, registerConfirm, set.id]);

  const finishSingle = (side: Side) => {
    const other = side === 'left' ? '右侧' : '左侧';
    confirmPlanAction(`仅按${sideLabels[side]}结束本组？`, `本组计入${sideLabels[side]}的成绩，${other}保留未完成状态。`, '确认单侧结束', () => {
      report(onCommand({ ...scope, kind: 'finish-side', setId: set.id, side, confirmedAt: new Date().toISOString() }));
    });
  };

  if (!expanded && !complete) {
    const values = sides.map((side) => {
      const text = workoutPendingText(set.type, split[side], editingText[side]);
      return text && `${sideLabels[side]}${split[side].confirmed ? '已确认' : ''} ${text}`;
    }).filter(Boolean).join(' · ');
    return <WorkoutPendingRow label={`${title} · 分侧`} values={values}
      error={Object.values(errors.left ?? {})[0] ?? Object.values(errors.right ?? {})[0]} onExpand={onExpand} />;
  }

  const activeKey = navigation.activeKey;
  const otherSide = activeSide === 'left' ? 'right' : 'left';
  const previous = activeSide && references[activeSide];
  return (
    <View style={[styles.row, { borderColor: colors.controlBorder, backgroundColor: current ? colors.surfaceInset : colors.surfaceRaised }]}>
      <View style={styles.sideTitle}>
        <Text style={[styles.bold, { color: colors.textPrimary }]}>{title}</Text>
        <Text style={[typography.supporting, { color: complete ? colors.success : colors.textSecondary }]}>
          {split.endedWith ? `仅${sideLabels[split.endedWith]}已完成` : activeSide ? `${sideLabels[activeSide]} · 单侧重量` : '左右已确认'}
          {set.effort ? ` · ${formatWorkoutSetEffort(set.effort)}` : ''}
        </Text>
      </View>
      {activeSide ? (
        <>
          <View style={styles.fields}>
            {fields.map((field) => {
              const key = workoutInputKey(set.id, field);
              const stored = split[activeSide][field];
              const value = editingText[activeSide]?.[field] ?? (stored === undefined ? '' : String(stored));
              return (
                <NumberField key={`${activeSide}-${field}`} field={field} inputKey={key} disabled={!!inputLocked}
                  a11yGroup={`${exerciseName}，${label}，${sideLabels[activeSide]}`}
                  value={value} large={current} stacked={fontScale >= 1.4} navigation={navigation} error={errors[activeSide]?.[field]}
                  onChange={(raw) => update(activeSide, field, raw)}
                  onSubmit={(text) => {
                    if (text !== (latestText.current[activeSide]?.[field] ?? value)) update(activeSide, field, text);
                    const next = navigation.nextKey(key);
                    if (next) navigation.focus(next);
                    else navigation.dismiss(key);
                  }}
                />
              );
            })}
          </View>
          {activeKey && fields.some((field) => workoutInputKey(set.id, field) === activeKey) && (
            <WorkoutInputActions navigation={navigation} inputKey={activeKey} next={navigation.nextKey(activeKey)} />
          )}
          {reuse && onReuse && <WorkoutReuseAction proposal={reuse} onPress={() => {
            const result = onReuse(reuse);
            report(result);
            if (result.status !== 'changed') return;
            const text = workoutReuseText(latestText.current[activeSide] ?? {}, reuse.values);
            latestText.current = { ...latestText.current, [activeSide]: text };
            setEditingText(latestText.current);
            setErrors((prior) => {
              const remaining = { ...prior[activeSide] };
              for (const field of fields) if (reuse.values[field] !== undefined) delete remaining[field];
              return { ...prior, [activeSide]: remaining };
            });
          }} />}
          <View style={styles.sideTitle}>
            {!current && (
              <Pressable accessibilityRole="button" accessibilityLabel={`确认${label}${sideLabels[activeSide]}`}
                onPress={() => confirm(activeSide)} style={styles.action}>
                <Text style={[styles.bold, { color: colors.actionPrimary }]}>确认{sideLabels[activeSide]}</Text>
              </Pressable>
            )}
            {!singleSide && (
              <Pressable accessibilityRole="button" onPress={() => setChosenSide(otherSide)} style={styles.action}>
                <Text style={[styles.bold, { color: colors.actionPrimary }]}>先记{sideLabels[otherSide]}</Text>
              </Pressable>
            )}
          </View>
          {reference && previous ? (
            <WorkoutReferenceLink reference={reference} source={previous} name={`${exerciseName}，${sideLabels[activeSide]}`} values={sideValues(previous.values)} />
          ) : hasPreviousSide ? (
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>上次未记录这一侧</Text>
          ) : reference && ordinary ? <WorkoutReferenceLink reference={reference} source={ordinary} name={exerciseName} title="上次为普通记录" /> : null}
        </>
      ) : null}
      {sides.map((side) => split[side].confirmed && (
        <View key={side} style={styles.sideTitle}>
          <Text style={[typography.supporting, styles.grow, { color: colors.textSecondary }]}>
            {sideLabels[side]}已确认 · {sideValues(split[side])}
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel={`撤销${label}${sideLabels[side]}确认`}
            onPress={() => { if (report(onCommand({ ...scope, kind: 'undo-side', setId: set.id, side }))) setChosenSide(side); }}
            style={styles.action}>
            <Text style={[styles.bold, { color: colors.actionPrimary }]}>撤销{sideLabels[side]}</Text>
          </Pressable>
        </View>
      ))}
      {singleSide ? (
        <Pressable accessibilityRole="button" onPress={() => finishSingle(singleSide)} style={styles.action}>
          <Text style={[styles.bold, { color: colors.actionPrimary }]}>仅{sideLabels[singleSide]}结束本组</Text>
        </Pressable>
      ) : null}
      {split.endedWith ? (
        <Pressable accessibilityRole="button" onPress={() => report(onCommand({ ...scope, kind: 'reopen-sides', setId: set.id }))} style={styles.action}>
          <Text style={[styles.bold, { color: colors.actionPrimary }]}>继续记录另一侧</Text>
        </Pressable>
      ) : null}
      {commandError ? <Text accessibilityRole="alert" style={[typography.supporting, { color: colors.danger }]}>{commandError}</Text> : null}
    </View>
  );
}

function sideValues({ weightKg, reps }: WorkoutSetSideInput) {
  return [weightKg === undefined ? '' : `${weightKg} kg（单侧）`, reps === undefined ? '' : `${reps} 次`].filter(Boolean).join(' × ') || '未记录';
}

const styles = StyleSheet.create({
  row: { padding: spacing.sm, gap: spacing.xs, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.control },
  bold: { ...typography.body, fontWeight: '600', flexShrink: 1 },
  sideTitle: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  fields: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  action: { minHeight: touchTargets.android, justifyContent: 'center', alignItems: 'flex-start', alignSelf: 'flex-start', paddingVertical: spacing.xs },
  grow: { flex: 1, minWidth: 0 },
  menuToggle: { minHeight: touchTargets.minimum, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.xs },
  menu: { padding: spacing.sm, borderRadius: radii.control, gap: spacing.xs },
  menuRow: { minHeight: touchTargets.android, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
});
