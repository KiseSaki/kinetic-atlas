import { Check } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import { AdjustmentEvidence, adjustmentPrescription, useAdjustmentNames } from '@/components/ai/TrainingAdjustmentReview';
import { PageHeader } from '@/components/PageHeader';
import { PlanAction, PlanFeedback } from '@/components/plans/PlanPage';
import { Screen } from '@/components/Screen';
import {
  selectTrainingAdjustmentSuggestions, trainingAdjustmentSuggestions, type TrainingAdjustmentPreview, type TrainingAdjustmentSuggestion,
} from '@/services/training-adjustment-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { radii, spacing, touchTargets, typography } = appearanceTokens;

function CandidateChange({ base, item, checked, onToggle, describe }: {
  base: TrainingAdjustmentPreview;
  item: TrainingAdjustmentSuggestion;
  describe: (id: string) => string;
  checked: boolean;
  onToggle: () => void;
}) {
  const { theme: { colors } } = useAppearance();
  const [focused, setFocused] = useState(false);
  const { before, after, originalExerciseId } = item;
  const unit = (base.basePlan?.currentSessionIndex ?? item.sessionIndex) + 1;
  const position = `第 ${unit} 练第 ${item.rowIndex + 1} 项`;
  const roundRest = base.basePlan?.sessions[unit - 1]?.supersets
    ?.find((group) => before.sourceRowId && group.exerciseIds.includes(before.sourceRowId))?.restSeconds;
  const webKeys = Platform.OS === 'web' ? {
    onKeyDown: (event: { key: string; repeat: boolean; preventDefault: () => void }) => {
      if (event.key !== ' ' && event.key !== 'Spacebar') return;
      event.preventDefault();
      if (!event.repeat) onToggle();
    },
  } : {};
  return (
    <View style={[styles.card, { backgroundColor: colors.surfaceRaised, borderColor: checked ? colors.actionPrimary : colors.controlBorder }]}>
      <Pressable {...webKeys} accessibilityRole="checkbox" accessibilityState={{ checked }} aria-checked={checked} tabIndex={0}
        accessibilityLabel={`${position}，建议改为${describe(after.exerciseId)}，当前选择${describe(before.exerciseId)}`} onPress={onToggle}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        style={[styles.checkRow, { borderColor: focused ? colors.focusRing : 'transparent' }]}>
        <View style={[styles.check, { borderColor: checked ? colors.actionPrimary : colors.controlBorder,
          backgroundColor: checked ? colors.actionPrimary : colors.page }]}>
          {checked ? <Check accessible={false} size={16} color={colors.onActionPrimary} /> : null}
        </View>
        <Text style={[typography.body, styles.flex, { color: colors.textPrimary }]}>{position} · {item.sessionName}</Text>
      </Pressable>
      {originalExerciseId ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>
        {base.kind === 'session' ? '原定' : '模板初选'} · {describe(originalExerciseId)}{before.replacementReason ? ` · ${before.replacementReason}` : ''}
      </Text> : null}
      <View style={styles.group}>
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>当前选择</Text>
        <Text style={[typography.body, { color: colors.textPrimary }]}>{describe(before.exerciseId)}</Text>
        <AdjustmentEvidence row={before} />
      </View>
      <View style={styles.group}>
        <Text style={[typography.supporting, { color: colors.actionPrimary }]}>AI 建议</Text>
        <Text style={[typography.body, { color: colors.textPrimary }]}>{describe(after.exerciseId)}</Text>
        <AdjustmentEvidence row={after} />
      </View>
      <Text style={[typography.supporting, styles.details, { color: colors.textSecondary, borderColor: colors.divider }]}>
        处方不变 · {adjustmentPrescription(before.prescription, roundRest)}
      </Text>
    </View>
  );
}

export function TrainingAdjustmentSuggestions({ base, proposed, explanation, stale, onClose, onAdopt }: {
  base: TrainingAdjustmentPreview;
  proposed: TrainingAdjustmentPreview;
  explanation: string;
  stale: boolean;
  onClose: (event?: GestureResponderEvent) => void;
  onAdopt: (result: TrainingAdjustmentPreview, slots: readonly string[], event?: GestureResponderEvent) => string | undefined;
}) {
  const { theme: { colors } } = useAppearance();
  const nameOf = useAdjustmentNames(base);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const heading = useRef<View>(null);
  const changes = stale ? null : trainingAdjustmentSuggestions(base, proposed);
  // 部分勾选必须从同一份手选结果重算，不能将上一项的替换带入下一项。
  const selection = changes?.length ? selectTrainingAdjustmentSuggestions(base, proposed, selected) : null;
  const blocked = selection?.status === 'blocked' ? selection.message : error;
  const toggle = (id: string) => {
    setError(undefined);
    setSelected((ids) => ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]);
  };
  const adopt = (event?: GestureResponderEvent) => {
    if (selection?.status === 'ready' && selected.length) setError(onAdopt(selection.preview, selected, event));
  };
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const frame = requestAnimationFrame(() => heading.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <Screen scroll contentStyle={styles.content}
      footer={<View style={[styles.footer, { borderColor: colors.divider }]}>
        {changes?.length ? <>
          {blocked ? <PlanFeedback error message={blocked} />
            : <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.textSecondary }]}>
              已选 {selected.length}/{changes.length} 项 · 只更新预览，不会开练或保存
            </Text>}
          <View style={styles.actions}>
            <View style={styles.flex}>{selected.length ? <PlanAction onPress={() => { setSelected([]); setError(undefined); }}>恢复我的选择</PlanAction>
              : <PlanAction onPress={onClose}>关闭建议</PlanAction>}</View>
            <View style={styles.flex}><PlanAction tone="primary" disabled={!selected.length || !!blocked} onPress={adopt}>采用已选建议</PlanAction></View>
          </View>
        </> : <PlanAction tone="primary" onPress={onClose}>返回我的选择</PlanAction>}
      </View>}>
      <View ref={heading} tabIndex={Platform.OS === 'web' ? -1 : undefined}>
        <PageHeader title="AI 候选建议" style={styles.heading} onBack={onClose} />
      </View>
      {!changes ? <PlanFeedback error message="当前训练、场地或授权已变化，请返回重新预览。" /> : <>
        {changes.length ? <>
          <View style={styles.actions}>
            <Text style={[typography.supporting, styles.flex, { color: colors.textSecondary }]}>只列出有变化的动作。勾选后仍可恢复。</Text>
            {selected.length ? <Pressable accessibilityRole="button" style={styles.close} onPress={onClose}>
              <Text style={[typography.supporting, { color: colors.actionPrimary }]}>关闭建议</Text>
            </Pressable> : null}
          </View>
          {changes.map((item) => <CandidateChange describe={(id) => nameOf(id, true)} key={item.slotId} base={base} item={item}
            checked={selected.includes(item.slotId)} onToggle={() => toggle(item.slotId)} />)}
        </> : <PlanFeedback message="首选动作未变化，无需替换。" />}
        {explanation ? <View style={styles.group}>
          <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>AI 解释</Text>
          <Text selectable style={[typography.body, { color: colors.textSecondary }]}>{explanation}</Text>
        </View> : null}
      </>}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', paddingTop: spacing.sm, paddingHorizontal: spacing.lg, gap: spacing.md },
  footer: { width: '100%', maxWidth: 640, alignSelf: 'center', paddingVertical: spacing.sm, paddingHorizontal: spacing.lg,
    borderTopWidth: StyleSheet.hairlineWidth, gap: spacing.sm },
  heading: { marginBottom: 0 },
  actions: { minHeight: touchTargets.minimum, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  close: { minHeight: touchTargets.minimum, justifyContent: 'center', paddingHorizontal: spacing.xs },
  flex: { flex: 1, minWidth: 0 },
  group: { gap: spacing.xs },
  card: { padding: spacing.md, paddingTop: spacing.xs, gap: spacing.sm, borderWidth: 1, borderRadius: radii.panel },
  checkRow: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderWidth: 1, borderRadius: radii.control },
  check: { width: 22, height: 22, borderWidth: 1, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  details: { paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
});
