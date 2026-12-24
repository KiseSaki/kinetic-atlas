import { Check } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { parseWorkoutNumberInput } from '@/services/workout-number-input';
import type { WorkoutPlanSyncOption, WorkoutPlanSyncSelection, WorkoutPlanSyncTargets } from '@/services/workout-plan-sync-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import { useWorkoutKeyboardInset } from './use-workout-position';

const { radii, spacing, touchTargets, typography } = appearanceTokens;

interface WorkoutPlanSyncReviewProps {
  visible: boolean;
  unitName: string;
  warning?: string;
  changes: readonly WorkoutPlanSyncOption[];
  onClose: () => void;
  onConfirm: (selections: readonly WorkoutPlanSyncSelection[]) => string | undefined | Promise<string | undefined>;
}

const targetsLabels = { sets: '组数', repMin: '最少次数', repMax: '最多次数', durationSeconds: '每组秒数' } as const;
type TargetField = keyof typeof targetsLabels;
type TargetsDraft = Record<TargetField, string>;
const timedFields = ['sets', 'durationSeconds'] as const;
const repFields = ['sets', 'repMin', 'repMax'] as const;

function formatPrescription({ sets, repMin, repMax, durationSeconds, restSeconds }: WorkoutPlanSyncTargets): string {
  const reps = repMin === undefined || repMax === undefined ? null
    : repMin === repMax ? `${repMin} 次` : `${repMin}–${repMax} 次`;
  const duration = durationSeconds === undefined ? null : `每组 ${durationSeconds} 秒`;
  const rest = restSeconds === undefined ? '默认休息' : restSeconds === 0 ? '不休息' : `休息 ${restSeconds} 秒`;
  return [`${sets} 组`, reps, duration, rest].filter(Boolean).join(' · ');
}

function changesPrescription(current: WorkoutPlanSyncTargets, proposal: WorkoutPlanSyncTargets): boolean {
  return current.sets !== proposal.sets || current.repMin !== proposal.repMin || current.repMax !== proposal.repMax
    || current.durationSeconds !== proposal.durationSeconds || current.restSeconds !== proposal.restSeconds;
}

function createTargetsDraft(current: WorkoutPlanSyncTargets): TargetsDraft {
  return {
    sets: String(current.sets),
    repMin: current.repMin === undefined ? '' : String(current.repMin),
    repMax: current.repMax === undefined ? '' : String(current.repMax),
    durationSeconds: current.durationSeconds === undefined ? '' : String(current.durationSeconds),
  };
}

/** 只读取明确编辑的处方与原有计划字段，实做组和负重不会进入长期计划。 */
function parseTargetsDraft(current: WorkoutPlanSyncTargets, draft: TargetsDraft) {
  const timed = current.durationSeconds !== undefined;
  const fields = timed ? timedFields : repFields;
  const values: Partial<Record<TargetField, number>> = {};
  const errors: Partial<Record<TargetField, string>> = {};

  for (const field of fields) {
    const parsed = parseWorkoutNumberInput(draft[field], field === 'durationSeconds' ? 'durationSeconds' : 'reps');
    if (parsed.kind !== 'value' || (field === 'sets' && parsed.value > 20)) {
      errors[field] = field === 'sets' ? '请输入 1–20 组。' : '请输入正整数。';
    } else values[field] = parsed.value;
  }

  const { sets, repMin, repMax, durationSeconds } = values;
  if (repMin !== undefined && repMax !== undefined && repMin > repMax) errors.repMax = '最多次数须大于或等于最少次数。';

  const rest = current.restSeconds === undefined ? {} : { restSeconds: current.restSeconds };
  const preservedReps = {
    ...(current.repMin === undefined ? {} : { repMin: current.repMin }),
    ...(current.repMax === undefined ? {} : { repMax: current.repMax }),
  };
  let targets: WorkoutPlanSyncTargets | null = null;
  if (sets !== undefined && Object.keys(errors).length === 0) {
    if (timed && durationSeconds !== undefined) targets = { sets, durationSeconds, ...preservedReps, ...rest };
    if (!timed && repMin !== undefined && repMax !== undefined) targets = { sets, repMin, repMax, ...rest };
  }
  return { fields, errors, targets };
}

export function WorkoutPlanSyncReview(props: WorkoutPlanSyncReviewProps) {
  return props.visible ? <ReviewContent {...props} /> : null;
}

function ReviewContent({ unitName, warning, changes, onClose, onConfirm }: WorkoutPlanSyncReviewProps) {
  const { theme: { colors } } = useAppearance();
  const keyboardInset = useWorkoutKeyboardInset();
  const [checked, setChecked] = useState<ReadonlyMap<string, TargetsDraft | null>>(() => new Map());
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const rows = changes.map((change) => {
    const draft = checked.get(change.id);
    return { change, draft, validation: draft ? parseTargetsDraft(change.current, draft) : null };
  });
  const invalid = rows.some(({ validation }) => validation?.targets === null);
  const selections = rows.flatMap<WorkoutPlanSyncSelection>(({ change, draft, validation }) => {
    if (draft === undefined) return [];
    const targets = validation?.targets;
    return [targets && changesPrescription(change.current, targets) ? { id: change.id, targets } : { id: change.id }];
  });
  const selectedCount = selections.length;
  const disabled = !selectedCount || invalid || saving;

  const toggleChange = (id: string) => {
    setError(undefined);
    setChecked((previous) => {
      const next = new Map(previous);
      if (next.has(id)) next.delete(id);
      else next.set(id, null);
      return next;
    });
  };

  const toggleTargets = ({ id, current }: WorkoutPlanSyncOption) => {
    setError(undefined);
    setChecked((previous) => {
      const draft = previous.get(id);
      return draft === undefined ? previous : new Map(previous).set(id, draft ? null : createTargetsDraft(current));
    });
  };

  const editTarget = (id: string, field: TargetField, value: string) => {
    setError(undefined);
    setChecked((previous) => {
      const draft = previous.get(id);
      return draft ? new Map(previous).set(id, { ...draft, [field]: value }) : previous;
    });
  };

  const submit = async () => {
    if (disabled || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    setError(undefined);
    try {
      setError(await onConfirm(selections));
    } catch {
      setError('无法保存计划，请重试。');
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  const close = () => {
    if (!submitting.current) onClose();
  };

  return (
    <Modal transparent visible animationType="fade" onRequestClose={close}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.backdrop, { backgroundColor: colors.scrim, paddingBottom: spacing.md + keyboardInset }]}>
        <View accessibilityViewIsModal role="dialog" accessibilityLabel="同步修改后续计划"
          style={[styles.panel, { backgroundColor: colors.surfaceRaised }]}>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>同步修改后续计划</Text>
          <ScrollView style={styles.list} contentContainerStyle={styles.listContent} keyboardShouldPersistTaps="handled">
            {warning?.trim() ? (
              <Text accessibilityLiveRegion="polite" style={[styles.warning, { backgroundColor: colors.surfaceInset, color: colors.textPrimary }]}>
                {warning}
              </Text>
            ) : null}
            <View style={[styles.unit, { backgroundColor: colors.surfaceInset }]}>
              <Text style={[styles.supporting, { color: colors.textSecondary }]}>计划单元</Text>
              <Text style={[styles.emphasis, { color: colors.textPrimary }]}>{unitName}</Text>
            </View>
            <Text style={[styles.supporting, { color: colors.textSecondary }]}>
              默认仅本次。勾选要写入后续计划的动作。
            </Text>
            {changes.length === 0 && <Text style={[styles.supporting, { color: colors.textSecondary }]}>当前没有可同步的替换。</Text>}
            {rows.map(({ change, draft, validation }) => {
              const selected = draft !== undefined;
              const proposal = validation?.targets;
              return (
                <View key={change.id} style={[styles.change, { borderTopColor: colors.divider }]}>
                  <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: selected, disabled: saving }} disabled={saving}
                    accessibilityLabel={`同步将${change.originalName}替换为${change.candidateName}`}
                    onPress={() => toggleChange(change.id)}
                    style={({ pressed }) => [styles.checkRow, pressed && styles.pressed]}>
                    <SelectionMark checked={selected} />
                    <View style={styles.checkCopy}>
                      <Text style={[styles.supporting, { color: colors.textSecondary }]}>原动作 {change.originalName}</Text>
                      <Text style={[styles.emphasis, { color: colors.textPrimary }]}>替换为 {change.candidateName}</Text>
                    </View>
                  </Pressable>
                  <View style={styles.prescriptions}>
                    <View style={styles.prescription}>
                      <Text style={[styles.supporting, { color: colors.textSecondary }]}>
                        {draft ? '当前处方' : '保留当前处方'}
                      </Text>
                      <Text style={[styles.supporting, { color: colors.textPrimary }]}>{formatPrescription(change.current)}</Text>
                    </View>
                    {draft && (
                      <View style={styles.prescription}>
                        <Text style={[styles.supporting, { color: colors.textSecondary }]}>拟用处方</Text>
                        <Text style={[styles.supporting, { color: proposal ? colors.textPrimary : colors.danger }]}>
                          {proposal ? formatPrescription(proposal) : '请修正下方输入'}
                        </Text>
                      </View>
                    )}
                  </View>
                  {selected && (
                    <Pressable accessibilityRole="button" accessibilityState={{ expanded: Boolean(draft), disabled: saving }} disabled={saving}
                      accessibilityLabel={`${draft ? '恢复' : '调整'}${change.candidateName}的后续处方`}
                      onPress={() => toggleTargets(change)}
                      style={({ pressed }) => [styles.targetOption, { backgroundColor: colors.surfaceInset }, pressed && styles.pressed]}>
                      <Text style={[styles.targetLabel, { color: colors.actionPrimary }]}>{draft ? '恢复原处方' : '调整后续处方'}</Text>
                    </Pressable>
                  )}
                  {draft && validation && (
                    <View style={styles.fields}>
                      {validation.fields.map((field) => {
                        const issue = validation.errors[field];
                        return (
                          <View key={field} style={styles.field}>
                            <Text style={[styles.supporting, { color: colors.textSecondary }]}>{targetsLabels[field]}</Text>
                            <TextInput accessibilityLabel={`${change.candidateName}后续${targetsLabels[field]}`}
                              accessibilityHint={issue} aria-invalid={issue !== undefined} editable={!saving}
                              inputMode="numeric" keyboardType="number-pad" selectTextOnFocus value={draft[field]}
                              onChangeText={(value) => editTarget(change.id, field, value)}
                              style={[styles.targetInput, { color: colors.textPrimary,
                                borderColor: issue ? colors.danger : colors.controlBorder, backgroundColor: colors.page }]} />
                            {issue ? <Text accessibilityLiveRegion="polite" style={[styles.supporting, { color: colors.danger }]}>{issue}</Text> : null}
                          </View>
                        );
                      })}
                    </View>
                  )}
                </View>
              );
            })}
          </ScrollView>
          {error ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.supporting, { color: colors.danger }]}>{error}</Text> : null}
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: saving }} disabled={saving} onPress={close}
              style={({ pressed }) => [styles.action, { backgroundColor: colors.surfaceInset }, pressed && styles.pressed]}>
              <Text style={[styles.actionText, { color: colors.actionPrimary }]}>仅本次</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityState={{ disabled, busy: saving }} disabled={disabled}
              onPress={submit} style={({ pressed }) => [styles.action,
                { backgroundColor: disabled ? colors.surfaceInset : colors.actionPrimary }, pressed && styles.pressed]}>
              <Text style={[styles.actionText, { color: disabled ? colors.textDisabled : colors.onActionPrimary }]}>
                {saving ? '正在保存' : selectedCount ? `同步 ${selectedCount} 项` : '同步所选动作'}
              </Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function SelectionMark({ checked }: { checked: boolean }) {
  const { theme: { colors } } = useAppearance();
  return (
    <View aria-hidden style={[styles.mark, { borderColor: checked ? colors.actionPrimary : colors.controlBorder,
      backgroundColor: checked ? colors.actionPrimary : 'transparent' }]}>
      {checked && <Check size={14} color={colors.onActionPrimary} />}
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: spacing.md },
  panel: { width: '100%', maxWidth: 480, maxHeight: '90%', borderRadius: radii.modal, padding: spacing.lg, gap: spacing.md },
  title: typography.title,
  supporting: typography.supporting,
  emphasis: { ...typography.body, fontWeight: '600' },
  list: { flexGrow: 0, flexShrink: 1 },
  listContent: { gap: spacing.md, paddingBottom: spacing.xs },
  warning: { ...typography.supporting, padding: spacing.md, borderRadius: radii.control },
  unit: { padding: spacing.md, gap: spacing.xs, borderRadius: radii.control },
  change: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.sm, gap: spacing.sm },
  checkRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, minHeight: touchTargets.android, paddingVertical: spacing.xs },
  checkCopy: { flex: 1, minWidth: 0, gap: spacing.xs },
  mark: { width: 20, height: 20, flexShrink: 0, alignItems: 'center', justifyContent: 'center',
    marginTop: 2, borderRadius: spacing.xs, borderWidth: 1 },
  prescriptions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingLeft: 20 + spacing.sm },
  prescription: { flexGrow: 1, flexBasis: 120, minWidth: 0, gap: spacing.xs },
  targetOption: { minHeight: touchTargets.android, justifyContent: 'center', padding: spacing.sm, borderRadius: radii.small },
  targetLabel: { ...typography.supporting, fontWeight: '600' },
  fields: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  field: { flexGrow: 1, flexBasis: 90, minWidth: 0, gap: spacing.xs },
  targetInput: { ...typography.body, borderWidth: 1, borderRadius: radii.small, minHeight: touchTargets.android, paddingHorizontal: spacing.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  action: { flexGrow: 1, flexBasis: 118, minHeight: touchTargets.android, paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm, alignItems: 'center', justifyContent: 'center', borderRadius: radii.control },
  actionText: { ...typography.supporting, fontWeight: '700', textAlign: 'center' },
  pressed: { opacity: 0.75 },
});
