import { ChevronDown, ChevronRight, Gauge } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { WORKOUT_SET_TYPE_LABELS } from '@/services/training-cycle-service';
import { formatWorkoutSetEffort, parseWorkoutSetEffort } from '@/services/workout-set-effort';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutSetDraft, WorkoutSetEffort } from '@/types/training';

const { radii, spacing, touchTargets, typography } = appearanceTokens;
const units = ['rpe', 'rir'] as const;
const labels = {
  rpe: { title: 'RPE 主观用力', hint: '1 表示最轻松，10 表示最吃力，每 0.5 分一档。', placeholder: '例如 7.5' },
  rir: { title: 'RIR 剩余次数', hint: '填这组做完后估计还能完成的次数。0 表示无法再做一次。', placeholder: '例如 0' },
};

export function WorkoutSetEffortMenu({ sets, onSave }: {
  sets: readonly WorkoutSetDraft[];
  onSave: (setId: string, effort: WorkoutSetEffort | null) => string | undefined;
}) {
  const { theme: { colors } } = useAppearance();
  const [expanded, setExpanded] = useState(false);
  const [editingSetId, setEditingSetId] = useState<string | null>(null);
  const index = sets.findIndex(({ id }) => id === editingSetId);
  const editing = sets[index];

  return (
    <View>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => {
        if (expanded) setEditingSetId(null);
        setExpanded(!expanded);
      }} style={({ pressed }) => [styles.toggle, pressed && styles.pressed]}>
        <Gauge size={16} color={colors.actionPrimary} />
        <Text style={[styles.link, styles.grow, { color: colors.actionPrimary }]}>记录主观强度</Text>
        {expanded ? <ChevronDown size={17} color={colors.actionPrimary} /> : <ChevronRight size={17} color={colors.actionPrimary} />}
      </Pressable>
      {expanded ? (
        <View style={[styles.panel, { backgroundColor: colors.surfaceInset }]}>
          {editing ? (
            <WorkoutSetEffortEditor key={editing.id} title={`第 ${index + 1} 组 · ${WORKOUT_SET_TYPE_LABELS[editing.type]}`} initial={editing.effort}
              onClose={() => setEditingSetId(null)} onSave={(effort) => onSave(editing.id, effort)}
            />
          ) : sets.map((set, position) => (
            <Pressable key={set.id} accessibilityRole="button" onPress={() => setEditingSetId(set.id)}
              style={({ pressed }) => [styles.setChoice, { borderColor: colors.divider }, pressed && styles.pressed]}>
              <Text style={[typography.supporting, styles.grow, { color: colors.textPrimary }]}>第 {position + 1} 组 · {WORKOUT_SET_TYPE_LABELS[set.type]}</Text>
              <Text style={[typography.supporting, { color: colors.textSecondary }]}>{set.effort ? formatWorkoutSetEffort(set.effort) : '未填写'}</Text>
              <ChevronRight size={16} color={colors.actionPrimary} />
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function WorkoutSetEffortEditor({ title, initial, onClose, onSave, saveLabel = '保存评分', defaultUnit = 'rpe', autoFocus = false }: {
  title: string;
  initial: WorkoutSetEffort | undefined;
  onClose: () => void;
  onSave: (effort: WorkoutSetEffort | null) => string | undefined;
  saveLabel?: string;
  defaultUnit?: WorkoutSetEffort['unit'];
  autoFocus?: boolean;
}) {
  const { theme: { colors } } = useAppearance();
  const [unit, setUnit] = useState<WorkoutSetEffort['unit']>(initial?.unit ?? defaultUnit);
  const [raw, setRaw] = useState(initial ? String(initial.value) : '');
  const [error, setError] = useState<string>();

  const apply = (effort: WorkoutSetEffort | null) => {
    const message = onSave(effort);
    if (message) setError(message);
    else onClose();
  };
  const save = () => {
    const result = parseWorkoutSetEffort(raw, unit);
    if (result.kind === 'value') apply(result.effort);
    else setError(result.kind === 'invalid' ? result.message : '请输入一个评分。需要删除时，可点「清空评分」。');
  };

  return (
    <View style={styles.editor}>
      <Text accessibilityRole="header" style={[styles.link, { color: colors.textPrimary }]}>{title}</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="评分单位" style={styles.options}>
        {units.map((choice) => {
          const selected = unit === choice;
          return (
            <Pressable key={choice} accessibilityRole="radio" accessibilityState={{ checked: selected }}
              onPress={() => {
                if (selected) return;
                setUnit(choice);
                setRaw('');
                setError(undefined);
              }}
              style={({ pressed }) => [styles.unitChoice, {
                backgroundColor: selected ? colors.actionPrimary : colors.surfaceRaised,
                borderColor: selected ? colors.actionPrimary : colors.controlBorder,
              }, pressed && styles.pressed]}>
              <Text style={[styles.link, { color: selected ? colors.onActionPrimary : colors.actionPrimary }]}>{labels[choice].title}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>{labels[unit].hint}</Text>
      <TextInput autoFocus={autoFocus} accessibilityLabel={`${unit.toUpperCase()} 数值`} aria-invalid={error !== undefined}
        accessibilityHint={error} inputMode={unit === 'rpe' ? 'decimal' : 'numeric'}
        keyboardType={unit === 'rpe' ? 'decimal-pad' : 'number-pad'} returnKeyType="done"
        placeholder={labels[unit].placeholder} placeholderTextColor={colors.textTertiary}
        onChangeText={(value) => { setRaw(value); setError(undefined); }} onSubmitEditing={save} value={raw}
        style={[styles.input, { backgroundColor: colors.surfaceRaised, borderColor: error ? colors.danger : colors.controlBorder, color: colors.textPrimary }]}
      />
      {error ? <Text accessibilityLiveRegion="polite" accessibilityRole="alert" style={[typography.supporting, { color: colors.danger }]}>{error}</Text> : null}
      <View style={styles.options}>
        <Pressable accessibilityRole="button" onPress={save}
          style={({ pressed }) => [styles.submit, { backgroundColor: colors.actionPrimary }, pressed && styles.pressed]}>
          <Text style={[styles.link, { color: colors.onActionPrimary }]}>{saveLabel}</Text>
        </Pressable>
        {initial ? (
          <Pressable accessibilityRole="button" onPress={() => apply(null)} style={({ pressed }) => [styles.submit, pressed && styles.pressed]}>
            <Text style={[styles.link, { color: colors.actionPrimary }]}>清空评分</Text>
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.submit, pressed && styles.pressed]}>
          <Text style={[styles.link, { color: colors.actionPrimary }]}>取消编辑</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  toggle: { minHeight: touchTargets.minimum, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.xs, gap: spacing.xs },
  grow: { flex: 1, minWidth: 0 },
  link: { ...typography.supporting, fontWeight: '600', flexShrink: 1 },
  panel: { borderRadius: radii.control, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  setChoice: { minHeight: touchTargets.android, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.xs },
  editor: { paddingVertical: spacing.sm, gap: spacing.sm },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  unitChoice: { minHeight: touchTargets.android, justifyContent: 'center', borderRadius: radii.control, borderWidth: 1, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  input: { ...typography.body, minHeight: touchTargets.android, borderWidth: 1, borderRadius: radii.control, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  submit: { minHeight: touchTargets.android, justifyContent: 'center', alignItems: 'center', borderRadius: radii.control, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  pressed: { opacity: 0.72 },
});
