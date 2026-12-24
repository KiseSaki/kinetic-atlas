import { ChevronRight } from 'lucide-react-native';
import type { PropsWithChildren } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { EstimatedOneRepMax, PersonalRecord, PersonalRecordGroup } from '@/services/personal-record-service';
import { WORKOUT_SET_TYPE_LABELS } from '@/services/training-cycle-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { spacing, touchTargets, typography } = appearanceTokens;
const recordNumber = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });

export function formatPersonalRecordNumber(value: number) {
  if (value > 0 && value < 0.01) return String(value);
  return recordNumber.format(value);
}

export function formatPersonalRecordPair(previous: number, current: number): [string, string] {
  const oldLabel = formatPersonalRecordNumber(previous);
  const newLabel = formatPersonalRecordNumber(current);
  // 原始值有差别时，即使通常精度下相同也应让变化可见。
  return previous !== current && oldLabel === newLabel ? [String(previous), String(current)] : [oldLabel, newLabel];
}

export function personalRecordGroupLabel(group: PersonalRecordGroup) {
  const side = group.side === 'left' ? '左侧' : group.side === 'right' ? '右侧' : undefined;
  return [
    `第 ${group.instanceIndex + 1} 项 · 第 ${group.setIndex + 1} 组`,
    WORKOUT_SET_TYPE_LABELS[group.setType],
    side,
    `${formatPersonalRecordNumber(group.weightKg)} kg × ${formatPersonalRecordNumber(group.reps)} 次`,
  ].filter(Boolean).join(' · ');
}

export function PersonalRecordRow({ record, localDate, showExercise = false, onOpen }: {
  record: PersonalRecord;
  localDate: string;
  showExercise?: boolean;
  onOpen?: () => void;
}) {
  const { theme: { colors } } = useAppearance();
  const isReps = record.metric === 'reps-at-weight';
  const title = isReps ? `同重量次数（${formatPersonalRecordNumber(record.group.weightKg)} kg）`
    : record.metric === 'weight' ? '最大重量' : '单组最大容量';
  const unit = isReps ? '次' : 'kg';
  const baseline = record.kind === 'baseline';
  const [previous, value] = baseline ? [undefined, formatPersonalRecordNumber(record.value)] : formatPersonalRecordPair(record.previous, record.value);
  return (
    <RecordRow {...(onOpen ? { onOpen } : {})}>
      {showExercise && <Text style={[styles.emphasis, { color: colors.textPrimary }]}>{record.group.exerciseName}</Text>}
      <View style={styles.line}>
        <Text style={[styles.metric, { color: colors.textPrimary }]}>{title}</Text>
        <Text style={[styles.status, { color: baseline ? colors.textSecondary : colors.success }]}>{baseline ? '基线' : '新纪录'}</Text>
      </View>
      <View style={styles.line}>
        {previous !== undefined && <Text style={[styles.value, { color: colors.textSecondary }]}>旧值 {previous} {unit}</Text>}
        <Text style={[styles.value, { color: colors.textPrimary }]}>{previous === undefined ? '' : '新值 '}{value} {unit}</Text>
      </View>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>{localDate} · {personalRecordGroupLabel(record.group)}</Text>
    </RecordRow>
  );
}

export function PersonalRecordEstimateRow({ estimate, localDate, showExercise = false, onOpen }: {
  estimate: EstimatedOneRepMax;
  localDate: string;
  showExercise?: boolean;
  onOpen?: () => void;
}) {
  const { theme: { colors } } = useAppearance();
  return (
    <RecordRow {...(onOpen ? { onOpen } : {})}>
      {showExercise && <Text style={[styles.emphasis, { color: colors.textPrimary }]}>{estimate.group.exerciseName}</Text>}
      <Text style={[styles.value, { color: colors.textPrimary }]}>估算 1RM · {formatPersonalRecordNumber(estimate.value)} kg</Text>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>{localDate} · {personalRecordGroupLabel(estimate.group)}</Text>
    </RecordRow>
  );
}

function RecordRow({ onOpen, children }: PropsWithChildren<{ onOpen?: () => void }>) {
  const { theme: { colors } } = useAppearance();
  const rowStyle = [styles.row, { borderBottomColor: colors.divider }];
  const copy = <View style={styles.copy}>{children}</View>;
  if (!onOpen) return <View style={rowStyle}>{copy}</View>;
  return (
    <Pressable accessibilityRole="button" onPress={onOpen} style={({ pressed }) => [rowStyle, pressed && styles.pressed]}>
      {copy}
      <ChevronRight size={18} color={colors.actionPrimary} accessible={false} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: touchTargets.android,
    paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth },
  copy: { flex: 1, minWidth: 0, gap: spacing.xs },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: spacing.md, rowGap: spacing.xs },
  emphasis: { ...typography.body, fontWeight: '600' },
  metric: { ...typography.body, flexShrink: 1 },
  status: { ...typography.supporting, fontWeight: '600', flexShrink: 1 },
  value: { ...typography.body, fontWeight: '600', fontVariant: typography.metric.fontVariant, flexShrink: 1 },
  pressed: { opacity: 0.76 },
});
