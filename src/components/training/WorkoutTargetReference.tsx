import { ChevronDown, ChevronRight } from 'lucide-react-native';
import { useMemo, useRef, useState } from 'react';
import { Keyboard, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { hasComparableWorkoutWeight, isComparableWorkoutSet } from '@/services/personal-record-service';
import { latestWorkoutExerciseReferences, readRecordedExercise, workoutSetReference } from '@/services/training-cycle-service';
import type { WorkoutLogHistory } from '@/services/workout-log-revision-service';
import { parseWorkoutNumberInput } from '@/services/workout-number-input';
import {
  assessWorkoutTarget, sameUnitWorkoutLogs, sessionWorkoutTargetBasis, type WorkoutReferencePrescription, type WorkoutTargetAssessment,
  type WorkoutTargetBasis, type WorkoutTargetReference, type WorkoutTargetRule,
} from '@/services/workout-target-service';
import { selectEffectiveWorkoutLogs, selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import {
  matchesWorkoutTargetRulePrescription, useWorkoutTargetRules, workoutTargetRuleKey, workoutTargetRuleMemory,
  workoutTargetRuleSource, type WorkoutTargetRuleMemory,
} from '@/stores/workout-target-rules';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { PlanSession, TrainingPlan, WorkoutLog } from '@/types/training';
import { setValuesText, WorkoutRecordLink, WorkoutReferenceLink } from './WorkoutReferenceLink';

const { radii, spacing, touchTargets, typography } = appearanceTokens;

function canShowTarget(exerciseId: string, prescription: WorkoutReferencePrescription) {
  return prescription.durationSeconds === undefined && prescription.repMin !== undefined
    && prescription.repMax !== undefined && hasComparableWorkoutWeight(exerciseId);
}

function recentTargetGroups({ logs, byLog }: Pick<WorkoutLogHistory, 'logs' | 'byLog'>, basis: WorkoutTargetBasis, now: string) {
  const log = sameUnitWorkoutLogs(logs, basis.planId, basis.planSessionId, {
    before: basis.draft?.startedAt ?? now, excludeDraftId: basis.draft?.id,
  })[0];
  if (!log) return;
  const view = byLog.get(log.id);
  if (view?.duplicateLogId || (view && view.branches.length > 1)) return;
  const rows = log.exercises.filter(({ planExerciseId, exerciseId }) => planExerciseId === basis.planExerciseId && exerciseId === basis.exerciseId);
  const row = rows[0];
  if (rows.length !== 1 || row?.setModel !== 'confirmed') return;
  const groups = readRecordedExercise(row)?.sets.flatMap((set) => set.type === 'working' && isComparableWorkoutSet(set)
    ? [{ set, exerciseNumber: log.exercises.indexOf(row) + 1, setNumber: row.sets!.indexOf(set) + 1, setId: set.id }] : []).slice(-3);
  if (groups?.length) return { log, groups };
}

export function PreWorkoutTargetReference({ plan, session, now, rulesOnly = false }: {
  plan: TrainingPlan;
  session: PlanSession;
  now: string;
  rulesOnly?: boolean;
}) {
  const { exercises, isDeload } = session;
  const { theme: { colors } } = useAppearance();
  const { byId: exerciseById } = useExerciseCatalog();
  const [expanded, setExpanded] = useState(false);
  const [selection, setSelection] = useState<string>();
  const logs = useUserStore(selectEffectiveWorkoutLogs);
  const references = useMemo(() => latestWorkoutExerciseReferences(logs, exercises.map(({ exerciseId }) => exerciseId), {
    before: now,
  }), [exercises, logs, now]);
  const choices = exercises.filter(({ exerciseId, prescription }) => (!isDeload && canShowTarget(exerciseId, prescription)) || references.has(exerciseId));
  const selected = choices.find(({ id }) => id === selection) ?? choices[0];
  const basis = expanded && selected ? sessionWorkoutTargetBasis(plan, session, selected) : undefined;
  if (!selected) return null;
  const name = exerciseById.get(selected.exerciseId)?.chineseName ?? selected.exerciseId;
  const displayName = (exerciseId: string) => exerciseById.get(exerciseId)?.chineseName ?? exerciseId;
  const reference = references.get(selected.exerciseId);
  const first = workoutSetReference(reference, 0, selected.prescription.durationSeconds === undefined ? 'working' : 'timed');
  return (
    <View style={styles.section}>
      <Disclosure title={isDeload ? '减量单元 · 查看上次表现' : rulesOnly ? '设置动作参考规则' : '本次训练的目标参考'}
        expanded={expanded} onPress={() => setExpanded((open) => !open)} />
      {expanded && (
        <View style={[styles.panel, { backgroundColor: colors.surfaceInset }]}>
          {choices.length > 1 && (
            <View style={styles.choices}>
              {choices.map((exercise) => {
                const chosen = selected.id === exercise.id;
                const label = displayName(exercise.exerciseId);
                const sameName = choices.some((other) => other !== exercise && displayName(other.exerciseId) === label);
                return (
                  <Pressable key={exercise.id} accessibilityRole="button" accessibilityState={{ selected: chosen }}
                    onPress={() => setSelection(exercise.id)}
                    style={({ pressed }) => [styles.choice, {
                      backgroundColor: chosen ? colors.actionPrimary : colors.surfaceRaised,
                    }, pressed && styles.pressed]}>
                    <Text style={[styles.choiceLabel, { color: chosen ? colors.onActionPrimary : colors.textPrimary }]}>
                      {sameName ? `第 ${exercises.indexOf(exercise) + 1} 项 · ${label}` : label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
          <Text style={[styles.emphasis, { color: colors.textPrimary }]}>{name}</Text>
          {reference ? (
            <WorkoutReferenceLink name={name} reference={reference} showDate
              {...(first ? { source: first, values: setValuesText(first.values) } : {})} />
          ) : null}
          {basis && !isDeload && <WorkoutTargetReferencePanel key={workoutTargetRuleKey(basis)} basis={basis} now={now} embedded rulesOnly={rulesOnly} />}
        </View>
      )}
    </View>
  );
}

export interface WorkoutTargetContext {
  basis: WorkoutTargetBasis;
  now: string;
}

export function TargetEvidence({ assessment }: { assessment: WorkoutTargetAssessment }) {
  const { evidence, ruleDifference } = assessment;
  const { theme: { colors } } = useAppearance();
  return (
    <>
      {ruleDifference && !assessment.reason && <Text style={[typography.supporting, { color: colors.textSecondary }]}>
        原计划 {ruleDifference.plan.repMin}–{ruleDifference.plan.repMax} 次 · 规则 {ruleDifference.rule.repMin}–{ruleDifference.rule.repMax} 次
      </Text>}
      {evidence && <View style={styles.section}>
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>
          {evidence.localDate} · 相隔 {evidence.intervalDays} 天 · 第 {evidence.exerciseNumber} 项第 {evidence.setNumber} 组
        </Text>
        <WorkoutRecordLink title="查看依据记录" logId={evidence.logId} source={evidence} />
      </View>}
      {assessment.reason && <Text style={[typography.supporting, { color: colors.textSecondary }]}>{assessment.reason}</Text>}
    </>
  );
}

export function WorkoutTargetReferencePanel({
  basis, now, embedded = false, rulesOnly = false, preview = false, onApply, inputKey,
}: WorkoutTargetContext & {
  embedded?: boolean;
  rulesOnly?: boolean;
  preview?: boolean;
  inputKey?: string;
  onApply?: (target: WorkoutTargetReference) => string | undefined;
}) {
  const { exerciseId, prescription } = basis;
  const { theme: { colors } } = useAppearance();
  const { logs, byLog } = useUserStore(selectWorkoutLogHistory);
  const plans = useUserStore((state) => state.plans);
  const sourceBasis = workoutTargetRuleSource(plans, basis);
  const scope = workoutTargetRuleKey(basis);
  const { memory, remembered, status, saving, memoryError, load } = useWorkoutTargetRules(useShallow((state) => ({
    memory: workoutTargetRuleMemory(state, basis), remembered: state.remembered[scope],
    status: state.status, saving: state.saving, memoryError: state.error, load: state.load,
  })));
  const rule = sourceBasis && memory && matchesWorkoutTargetRulePrescription(memory, sourceBasis.prescription) ? memory.rule : undefined;
  const [expanded, setExpanded] = useState(false);
  const [editor, setEditor] = useState<{ basis: WorkoutTargetBasis; expected: WorkoutTargetRuleMemory | undefined }>();
  const [ruleError, setRuleError] = useState<string>();
  const [ignored, setIgnored] = useState<string>();
  const [reviewed, setReviewed] = useState<WorkoutTargetAssessment>();
  const [openedInput, setOpenedInput] = useState<string>();
  const panel = useRef<View>(null);
  const [failure, setFailure] = useState<{
    message: string; key: string; source: WorkoutLog | undefined; input: string | undefined;
  }>();
  const assessment = useMemo(() => rule?.enabled && !rulesOnly
    ? assessWorkoutTarget(logs, basis, rule, { now, reviewed, byLog }) : undefined, [basis, logs, byLog, now, reviewed, rule, rulesOnly]);
  const recent = useMemo(() => !preview && (embedded || expanded) ? recentTargetGroups({ logs, byLog }, basis, now) : undefined,
    [basis, byLog, embedded, expanded, logs, now, preview]);
  const changed = expanded && openedInput !== inputKey;
  const source = assessment?.evidence ? byLog.get(assessment.evidence.logId)?.effective : undefined;
  const error = failure && failure.key === assessment?.key && failure.source === source && failure.input === inputKey
    ? failure.message : undefined;
  const hidden = assessment && ignored === assessment.key;
  const target = !hidden && !changed ? assessment?.reference : undefined;
  const title = target ? '参考 ' + target.weightKg + ' kg × ' + target.reps + ' 次' : '目标参考';
  const supporting = [typography.supporting, { color: colors.textSecondary }];
  const displayedMemory = memory ?? remembered;
  const sourceChanged = displayedMemory && (!sourceBasis || !matchesWorkoutTargetRulePrescription(displayedMemory, sourceBasis.prescription));
  const mode = displayedMemory === remembered ? '本机记忆' : '临时规则';
  const originalPlan = basis.plan ?? plans.find(({ id }) => id === basis.planId);
  const originalSession = originalPlan?.sessions.find(({ id }) => id === basis.planSessionId);
  const resetRuleReview = () => {
    setIgnored(undefined);
    setReviewed(undefined);
    setFailure(undefined);
    setRuleError(undefined);
  };
  const apply = () => {
    if (!target || !assessment || !onApply) return;
    const message = onApply(target);
    setFailure(message === undefined ? undefined : { message, key: assessment.key, source, input: inputKey });
    if (message === undefined) setExpanded(false);
  };
  const saveRule = async (next: WorkoutTargetRule, keep: boolean) => {
    const current = workoutTargetRuleSource(useUserStore.getState().plans, editor?.basis);
    if (!editor || !current || workoutTargetRuleKey(current) !== scope) return '原计划动作或处方已变化，请重新打开。';
    const store = useWorkoutTargetRules.getState();
    const result = keep ? await store.remember(current, next, editor.expected) : store.setRule(current, next);
    if (result.status === 'blocked') return result.message;
    resetRuleReview();
    setEditor(undefined);
    // 表单收起后将焦点带回规则区，方便核对保存结果。
    if (Platform.OS === 'web') requestAnimationFrame(() => {
      const node = panel.current;
      if (!(node instanceof HTMLElement)) return;
      node.focus({ preventScroll: true });
      node.scrollIntoView({ block: 'start', inline: 'nearest' });
    });
  };
  const closeRule = async () => {
    if (!rule?.enabled || !sourceBasis) return;
    const store = useWorkoutTargetRules.getState();
    const result = memory && memory === remembered ? await store.disable(memory) : store.setRule(sourceBasis, { ...rule, enabled: false });
    if (result.status === 'blocked') setRuleError(result.message);
    else resetRuleReview();
  };
  if (preview && !rule?.enabled) return null;
  if (!prescription || !canShowTarget(exerciseId, prescription)) return null;
  const showsDifference = !hidden && !changed && !!assessment?.ruleDifference;
  const planLabel = [originalPlan?.name, originalSession?.name,
    !showsDifference && `原计划 ${prescription.repMin}–${prescription.repMax} 次`].filter(Boolean).join(' · ');

  return (
    <View ref={panel} tabIndex={-1} style={styles.section}>
      {!embedded && <Disclosure title={title} expanded={expanded} onPress={() => {
        setFailure(undefined);
        setOpenedInput(inputKey);
        setExpanded(!expanded);
      }} />}
      {(embedded || expanded) && (
        <View style={embedded || preview ? styles.section : [styles.panel, { backgroundColor: colors.surfaceRaised }]}>
          {changed ? <>
            <Text style={supporting} accessibilityLiveRegion="polite">本组输入已变化，请重新核对后再带入。</Text>
            <ReferenceButton title="重新核对" onPress={() => { setOpenedInput(inputKey); setFailure(undefined); }} />
          </> : hidden ? (
            <Text style={supporting} accessibilityLiveRegion="polite">已忽略此建议。</Text>
          ) : assessment ? (
            <>
              {target && <View style={styles.section}>
                {embedded && <Text style={[styles.emphasis, { color: colors.textPrimary }]}>{title}</Text>}
                <Text style={supporting}>
                  上次 {target.targetSets} 个目标正式组均以 {target.previousWeightKg} kg 达到 {target.achievedReps} 次。
                  本次参考加 {target.incrementKg} kg，从 {target.reps} 次开始。
                </Text>
              </View>}
              <TargetEvidence assessment={assessment} />
              {assessment.status !== 'blocked' && <View style={styles.choices}>
                {assessment.status === 'review' && <ReferenceButton title="核对后查看参考" onPress={() => { setFailure(undefined); setReviewed(assessment); }} />}
                {target && onApply && <ReferenceButton title="带入本组" onPress={apply} />}
                <ReferenceButton title={onApply ? '忽略此组建议' : '忽略此建议'} onPress={() => {
                  setIgnored(assessment.key);
                  setFailure(undefined);
                }} />
              </View>}
            </>
          ) : null}
          {error ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite"
            style={[typography.supporting, { color: colors.danger }]}>{error}</Text> : null}
          {!preview && <>
            {!!planLabel && <Text style={supporting}>{planLabel}</Text>}
            {displayedMemory && <Text style={supporting}>
              {mode} · {sourceChanged ? '原处方已变化，请重新核对' : displayedMemory.rule.enabled ? '已启用' : '已关闭'}
              {!showsDifference && (sourceChanged || displayedMemory.rule.repMin !== prescription.repMin || displayedMemory.rule.repMax !== prescription.repMax)
                ? ` · ${displayedMemory.rule.repMin}–${displayedMemory.rule.repMax} 次` : ''} · 每步 +{displayedMemory.rule.incrementKg} kg
            </Text>}
            {recent ? <View style={styles.section}>
              <Text style={supporting}>
                {recent.log.localDate} · 同计划原动作实做 · {recent.groups.map(({ set, setNumber }) => `第 ${setNumber} 组 ${set.weightKg} kg × ${set.reps} 次`).join('；')}
              </Text>
              {!assessment?.evidence && <WorkoutRecordLink title="查看同计划实做" logId={recent.log.id} source={recent.groups[0]} />}
            </View> : <Text style={supporting}>暂无可核对的同计划原动作负重组。</Text>}
            {memoryError && <>
              <Text style={supporting} accessibilityLiveRegion="polite">{memoryError}</Text>
              <ReferenceButton title="重新读取进阶记忆" disabled={saving} onPress={() => void load()} />
            </>}
            {ruleError && <Text accessibilityRole="alert" accessibilityLiveRegion="polite"
              style={[typography.supporting, { color: colors.danger }]}>{ruleError}</Text>}
            {editor ? <RuleEditor rule={displayedMemory?.rule} prescription={prescription} canRemember={status === 'ready' && !saving}
              onSave={saveRule} onClose={() => setEditor(undefined)} /> : sourceBasis ? (
              <View style={styles.choices}>
                <ReferenceButton title={displayedMemory ? '编辑参考规则' : '设置参考规则'} disabled={saving} onPress={() => {
                  setRuleError(undefined);
                  setEditor({ basis, expected: remembered });
                }} />
                {rule?.enabled && <ReferenceButton title={memory === remembered ? '关闭本机记忆' : '关闭临时规则'} disabled={saving} onPress={() => void closeRule()} />}
              </View>
            ) : <Text style={supporting}>可在原计划的动作设置进阶规则。</Text>}
          </>}
        </View>
      )}
    </View>
  );
}

function RuleEditor({ rule, prescription, canRemember, onSave, onClose }: {
  rule: WorkoutTargetRule | undefined;
  prescription: WorkoutReferencePrescription;
  canRemember: boolean;
  onSave: (rule: WorkoutTargetRule, keep: boolean) => Promise<string | undefined>;
  onClose: () => void;
}) {
  const { theme: { colors, scheme } } = useAppearance();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const [fields, setFields] = useState({
    incrementKg: rule?.incrementKg?.toString() ?? '',
    repMin: (rule?.repMin ?? prescription.repMin)?.toString() ?? '',
    repMax: (rule?.repMax ?? prescription.repMax)?.toString() ?? '',
  });
  const labels = { incrementKg: '重量增量（kg）', repMin: '次数下限', repMax: '次数上限' };
  const save = async (keep: boolean) => {
    if (submitting.current) return;
    const increment = parseWorkoutNumberInput(fields.incrementKg, 'weightKg');
    const min = parseWorkoutNumberInput(fields.repMin, 'reps');
    const max = parseWorkoutNumberInput(fields.repMax, 'reps');
    if (increment.kind !== 'value' || increment.value <= 0) {
      setError('请输入大于 0 的重量增量。');
      return;
    }
    if (min.kind !== 'value' || max.kind !== 'value' || min.value > max.value) {
      setError('输入正整数次数，且上限不能小于下限。');
      return;
    }
    submitting.current = true;
    setSaving(true);
    const message = await onSave({ enabled: true, incrementKg: increment.value, repMin: min.value, repMax: max.value }, keep);
    if (message) {
      setError(message);
      setSaving(false);
      submitting.current = false;
    } else Keyboard.dismiss();
  };
  return (
    <View style={styles.section}>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>
        达到次数上限后才核对下一步，从下限开始。规则适用于当前计划、训练单元和动作行。临时规则随应用关闭清除。
      </Text>
      <View style={styles.inputs}>
        {(Object.keys(labels) as (keyof typeof labels)[]).map((field) => (
          <View key={field} style={styles.inputField}>
            <Text style={[typography.supporting, { color: colors.textPrimary }]}>{labels[field]}</Text>
            <TextInput accessibilityLabel={labels[field]} inputMode={field === 'incrementKg' ? 'decimal' : 'numeric'}
              keyboardAppearance={scheme} editable={!saving} value={fields[field]} onChangeText={(value) => {
                setFields((current) => ({ ...current, [field]: value }));
                setError('');
              }}
              style={[styles.input, { borderColor: colors.controlBorder, color: colors.textPrimary, backgroundColor: colors.page }]} />
          </View>
        ))}
      </View>
      {error ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite"
        style={[typography.supporting, { color: colors.danger }]}>{error}</Text> : null}
      <View style={styles.choices}>
        <ReferenceButton title="仅临时启用" disabled={saving} onPress={() => void save(false)} />
        <ReferenceButton title={saving ? '正在保存' : '记住此计划动作'} disabled={saving || !canRemember} onPress={() => void save(true)} />
        <ReferenceButton title="取消" disabled={saving} onPress={onClose} />
      </View>
    </View>
  );
}

function Disclosure({ title, expanded, onPress }: { title: string; expanded: boolean; onPress: () => void }) {
  const { theme: { colors } } = useAppearance();
  const Icon = expanded ? ChevronDown : ChevronRight;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }} aria-expanded={expanded} onPress={onPress} style={styles.disclosure}>
      <Text style={[styles.actionLabel, { color: colors.actionPrimary }]}>{title}</Text>
      <Icon size={16} color={colors.actionPrimary} accessible={false} />
    </Pressable>
  );
}

function ReferenceButton({ title, onPress, disabled = false }: { title: string; onPress: () => void; disabled?: boolean }) {
  const { theme: { colors } } = useAppearance();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.action, {
      backgroundColor: colors.surfaceRaised, borderColor: colors.divider,
    }, pressed && styles.pressed]}>
      <Text style={[styles.actionLabel, { color: disabled ? colors.textDisabled : colors.actionPrimary }]}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.xs },
  panel: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radii.control, gap: spacing.sm },
  disclosure: { minHeight: touchTargets.minimum, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: spacing.xs, maxWidth: '100%' },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  choice: { minHeight: touchTargets.minimum, justifyContent: 'center', paddingVertical: spacing.xs, paddingHorizontal: spacing.sm, borderRadius: radii.control },
  choiceLabel: { ...typography.supporting, flexShrink: 1 },
  emphasis: { ...typography.body, fontWeight: '600' },
  action: { minHeight: touchTargets.minimum, justifyContent: 'center', paddingHorizontal: spacing.sm, paddingVertical: spacing.xs,
    borderRadius: radii.control, borderWidth: StyleSheet.hairlineWidth, flexShrink: 1 },
  actionLabel: { ...typography.supporting, fontWeight: '600', flexShrink: 1 },
  pressed: { opacity: 0.76 },
  inputs: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  inputField: { flexGrow: 1, flexBasis: 82, minWidth: 0, gap: spacing.xs },
  input: { ...typography.body, minHeight: touchTargets.minimum, padding: spacing.sm, borderRadius: radii.control, borderWidth: 1 },
});
