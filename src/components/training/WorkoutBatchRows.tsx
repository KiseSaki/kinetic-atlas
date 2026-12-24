import { useRef } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  parseWorkoutBatchNumber, type WorkoutBatchEntryRow, type WorkoutBatchEntryValue,
} from '@/services/workout-batch-entry-service';
import { formatWorkoutSetEffort, parseWorkoutSetEffort } from '@/services/workout-set-effort';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutSetDraft } from '@/types/training';
import { editableTargetNumber } from './workout-set-input';

const { typography, radii, spacing, touchTargets } = appearanceTokens;

export function startBatchEdit(row: WorkoutBatchEntryRow, index: number) {
  const { weightKg, reps, effort } = row.after;
  return {
    index,
    weightKg: weightKg === undefined ? '' : editableTargetNumber.format(weightKg),
    reps: reps === undefined ? '' : String(reps),
    rir: effort?.unit === 'rir' ? String(effort.value) : '',
    effortChanged: false,
  };
}

type RowEdit = ReturnType<typeof startBatchEdit>;

export function readBatchEdit(edit: RowEdit, prior: WorkoutBatchEntryValue): { value: WorkoutBatchEntryValue } | { error: string } {
  const weight = parseWorkoutBatchNumber(edit.weightKg, 'weightKg');
  const reps = parseWorkoutBatchNumber(edit.reps, 'reps');
  if (weight.kind === 'invalid') return { error: weight.reason };
  if (reps.kind !== 'value') return { error: reps.kind === 'empty' ? '请填写次数。' : reps.reason };
  const value = { ...prior, weightKg: weight.kind === 'empty' ? null : weight.value, reps: reps.value };
  // 未动评分时保留原来的 RPE 或 RIR，空白不能自动抹掉原评分。
  if (edit.effortChanged) {
    const effort = parseWorkoutSetEffort(edit.rir, 'rir');
    if (effort.kind === 'invalid') return { error: effort.message };
    value.effort = effort.kind === 'empty' ? null : effort.effort;
  }
  return { value };
}

function values(set?: WorkoutSetDraft) {
  if (!set || (set.weightKg === undefined && set.reps === undefined && !set.effort)) return '未填写';
  const weight = set.weightKg === undefined ? '重量未知' : editableTargetNumber.format(set.weightKg) + ' kg';
  const reps = set.reps === undefined ? '未填次数' : set.reps + ' 次';
  return weight + ' × ' + reps + (set.effort ? ' · ' + formatWorkoutSetEffort(set.effort) : '');
}

const group = (number: number) => '第 ' + number + ' 组';

export function WorkoutBatchRow({ row, onEdit, onKeep, register, busy }: {
  row: WorkoutBatchEntryRow;
  onEdit: () => void;
  onKeep: () => void;
  register: (button: View | null) => void;
  busy: boolean;
}) {
  const { theme: { colors } } = useAppearance();
  const title = group(row.setNumber);
  const change = row.appended ? '临时追加' : row.overwrites || row.effortConflict ? '覆盖已填内容' : '';
  return (
    <View style={[styles.row, { borderTopColor: colors.divider }]}>
      <View style={styles.line}>
        <Text style={[styles.title, styles.grow, { color: colors.textPrimary }]}>
          {title}{change && <Text style={[typography.supporting, { color: colors.textSecondary }]}>{' · ' + change}</Text>}
        </Text>
        <Pressable ref={register} accessibilityRole="button" accessibilityLabel={'修改' + title} disabled={busy}
          onPress={onEdit} style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
          <Text style={[styles.action, { color: colors.actionPrimary }]}>修改</Text>
        </Pressable>
      </View>
      {!row.appended && <Text style={[typography.supporting, { color: colors.textSecondary }]}>原值 · {values(row.before)}</Text>}
      <Text style={[styles.values, { color: colors.textPrimary }]}>
        填入 · {values(row.after)}{row.effortConflict && !row.after.effort ? ' · 清除评分' : ''}
      </Text>
      {row.effortConflict && <Pressable accessibilityRole="button" accessibilityLabel={title + '保留原评分'} disabled={busy}
        onPress={onKeep} style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
        <Text style={[styles.action, { color: colors.actionPrimary }]}>保留原评分</Text>
      </Pressable>}
    </View>
  );
}

export function WorkoutBatchEdit({ row, edit, onChange }: {
  row: WorkoutBatchEntryRow;
  edit: RowEdit;
  onChange: (next: RowEdit) => void;
}) {
  const { theme: { colors, scheme } } = useAppearance();
  const title = group(row.setNumber);
  const reps = useRef<TextInput>(null);
  const rir = useRef<TextInput>(null);
  const muted = [typography.supporting, { color: colors.textSecondary }];
  return (
    <View style={styles.edit}>
      <Text style={muted}>{row.appended ? '临时追加' : '原值 · ' + values(row.before)}</Text>
      <View style={styles.fields}>
        {(['weightKg', 'reps', 'rir'] as const).map((key) => {
          const weight = key === 'weightKg';
          const label = weight ? '重量（kg）' : key === 'reps' ? '次数' : 'RIR';
          return <View key={key} style={[styles.field, weight && styles.weight]}>
            <Text style={muted}>{label}</Text>
            <TextInput accessibilityLabel={title + label} ref={key === 'rir' ? rir : weight ? undefined : reps}
              autoFocus={weight} selectTextOnFocus autoCorrect={false} keyboardAppearance={scheme}
              inputMode={weight ? 'decimal' : 'numeric'} enterKeyHint={key === 'rir' ? 'done' : 'next'}
              onSubmitEditing={() => { if (weight) reps.current?.focus(); else if (key === 'reps') rir.current?.focus(); }}
              value={edit[key]} onChangeText={(text) => onChange({ ...edit, [key]: text, effortChanged: edit.effortChanged || key === 'rir' })}
              style={[styles.input, { backgroundColor: colors.surfaceRaised, color: colors.textPrimary, borderColor: colors.controlBorder }]} />
          </View>;
        })}
      </View>
      <Text style={muted}>重量留空表示未知，0 kg 表示明确无负重。</Text>
      <Text style={muted}>{edit.effortChanged && !edit.rir.trim() ? '将清除这组的评分。'
        : row.after.effort?.unit === 'rpe' && !edit.effortChanged ? '保留原 RPE。填写 RIR 会替换原评分。'
          : 'RIR 可不填。做完后一次也做不了，填 0。'}</Text>
      {row.after.effort && !(edit.effortChanged && !edit.rir.trim()) &&
        <Pressable accessibilityRole="button" accessibilityLabel={title + '清除评分'}
          onPress={() => onChange({ ...edit, rir: '', effortChanged: true })} style={styles.link}>
          <Text style={[styles.action, { color: colors.actionPrimary }]}>清除评分</Text>
        </Pressable>}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { borderTopWidth: StyleSheet.hairlineWidth, paddingBottom: spacing.sm, gap: spacing.xs },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  grow: { flex: 1, minWidth: 0 },
  title: { ...typography.body, fontWeight: '600' },
  action: { ...typography.supporting, fontWeight: '600' },
  values: { ...typography.body, fontVariant: typography.metric.fontVariant },
  link: { minHeight: touchTargets.minimum, minWidth: touchTargets.minimum, alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start' },
  edit: { gap: spacing.md },
  fields: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  field: { flexBasis: 68, flexGrow: 1, gap: spacing.xs },
  weight: { flexBasis: 100 },
  input: { ...typography.body, minHeight: touchTargets.android, paddingHorizontal: spacing.sm, borderWidth: 1, borderRadius: radii.control },
  pressed: { opacity: 0.72 },
});
