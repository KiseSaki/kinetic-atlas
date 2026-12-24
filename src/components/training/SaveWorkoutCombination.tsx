import { ArrowDown, ArrowUp, Check } from 'lucide-react-native';
import { useMemo, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { previewWorkoutCombination } from '@/services/workout-combination-service';
import { selectEffectiveWorkoutLogs, useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { FreeWorkoutLog } from '@/types/training';
import { CombinationButton, CombinationExerciseTargets, CombinationForm, CombinationNameInput, WorkoutCombinationSheet } from './WorkoutCombinationSheet';

const { radii, spacing, touchTargets, typography } = appearanceTokens;

export function SaveWorkoutCombination({ log, onSaved }: { log: FreeWorkoutLog; onSaved?: (name: string) => void }) {
  const { theme: { colors } } = useAppearance();
  const catalog = useExerciseCatalog();
  const waitingForSave = useUserStore((state) => state.pendingWorkoutSave?.logId === log.id);
  const preview = useMemo(() => previewWorkoutCombination(log, catalog), [catalog, log]);
  const [review, setReview] = useState<{ log: FreeWorkoutLog; rows: typeof preview } | null>(null);
  const [message, setMessage] = useState('');

  if (waitingForSave || (!preview.length && !review)) return null;

  return (
    <View style={styles.entry}>
      <CombinationButton label="另存为训练组合" onPress={() => setReview({ log, rows: preview })} />
      {message ? <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.success }]}>{message}</Text> : null}
      {review && <SaveReview log={review.log} preview={review.rows} onClose={() => setReview(null)} onSaved={(name) => {
        setMessage(`已保存「${name}」。`);
        setReview(null);
        onSaved?.(name);
      }} />}
    </View>
  );
}

function SaveReview({ log, preview, onClose, onSaved }: {
  log: FreeWorkoutLog;
  preview: ReturnType<typeof previewWorkoutCombination>;
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const { theme: { colors } } = useAppearance();
  const save = useUserStore((state) => state.saveWorkoutCombination);
  const [name, setName] = useState('');
  const [rows, setRows] = useState(() => preview.map(({ row }) => row));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const byRow = new Map(preview.map((item) => [item.row, item]));
  const ordered = [...rows.flatMap((row) => byRow.get(row) ?? []), ...preview.filter(({ row }) => !rows.includes(row))];

  const toggleRow = (row: number) => {
    setError('');
    setRows((prior) => prior.includes(row) ? prior.filter((id) => id !== row) : [...prior, row]);
  };
  const move = (index: number, direction: -1 | 1) => {
    setRows((prior) => {
      const next = [...prior];
      const other = index + direction;
      if (next[index] === undefined || next[other] === undefined) return prior;
      [next[index], next[other]] = [next[other], next[index]];
      return next;
    });
  };

  const submit = async () => {
    if (saving.current || !name.trim() || !rows.length) return;
    if (!selectEffectiveWorkoutLogs(useUserStore.getState()).includes(log)) {
      setError('训练记录已变化，请关闭后重新查看组合预览。');
      return;
    }
    saving.current = true;
    setBusy(true);
    setError('');
    Keyboard.dismiss();
    try {
      const result = await save(log.id, name, rows);
      if (result.status === 'blocked') setError(result.message);
      else onSaved(result.combination?.name ?? name.trim());
    } catch {
      setError('组合未能保存，请重试。');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  return (
    <WorkoutCombinationSheet title="另存为训练组合" backLabel="取消" busy={busy} onBack={onClose}>
      <CombinationForm>
        <CombinationNameInput name={name} busy={busy} onChange={(value) => { setName(value); setError(''); }} />
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>
          勾选并排序动作。组合仅保留所选动作的顺序、组型和目标。
        </Text>
        <Text accessibilityLiveRegion="polite" style={[typography.label, { color: colors.textSecondary }]}>已选 {rows.length} 个动作</Text>
        {ordered.map((item, index) => {
          const selected = index < rows.length;
          return (
            <View key={item.row} style={[styles.exercise, { backgroundColor: colors.surfaceRaised }]}>
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: selected, disabled: busy }}
                accessibilityLabel={`${selected ? `第 ${index + 1} 项，` : ''}${item.exerciseName}`}
                disabled={busy} onPress={() => toggleRow(item.row)} style={styles.choice}>
                <View style={[styles.check, { borderColor: selected ? colors.actionPrimary : colors.controlBorder,
                  backgroundColor: selected ? colors.actionPrimary : colors.surfaceInset }]}>
                  {selected && <Check size={14} color={colors.onActionPrimary} accessible={false} />}
                </View>
                <Text style={[styles.exerciseLabel, { color: colors.textPrimary }]}>
                  {selected ? `${index + 1}. ` : ''}{item.exerciseName}
                </Text>
              </Pressable>
              {selected && (
                <View style={styles.exerciseDetails}>
                  <CombinationExerciseTargets sets={item.sets} />
                  {rows.length > 1 && <View style={styles.order}>
                    <Pressable accessibilityRole="button" accessibilityLabel={`上移，${item.exerciseName}`}
                      accessibilityState={{ disabled: busy || index === 0 }} disabled={busy || index === 0}
                      onPress={() => move(index, -1)} style={styles.orderButton}>
                      <ArrowUp size={18} color={busy || index === 0 ? colors.textDisabled : colors.actionPrimary} accessible={false} />
                    </Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel={`下移，${item.exerciseName}`}
                      accessibilityState={{ disabled: busy || index === rows.length - 1 }} disabled={busy || index === rows.length - 1}
                      onPress={() => move(index, 1)} style={styles.orderButton}>
                      <ArrowDown size={18} color={busy || index === rows.length - 1 ? colors.textDisabled : colors.actionPrimary} accessible={false} />
                    </Pressable>
                  </View>}
                </View>
              )}
            </View>
          );
        })}
        {error ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.danger }]}>{error}</Text> : null}
        <CombinationButton label={busy ? '保存中…' : '保存组合'} onPress={() => { void submit(); }}
          tone="primary" disabled={busy || !name.trim() || !rows.length} />
      </CombinationForm>
    </WorkoutCombinationSheet>
  );
}

const styles = StyleSheet.create({
  entry: { alignSelf: 'flex-start', gap: spacing.xs, maxWidth: '100%' },
  exercise: { padding: spacing.sm, borderRadius: radii.control },
  choice: { flexDirection: 'row', minHeight: touchTargets.minimum, alignItems: 'center', gap: spacing.sm },
  check: { width: 22, height: 22, borderRadius: radii.small, justifyContent: 'center', alignItems: 'center', borderWidth: 1 },
  exerciseLabel: { ...typography.body, flex: 1, minWidth: 0, fontWeight: '600' },
  exerciseDetails: { gap: spacing.xs, paddingLeft: 22 + spacing.sm },
  order: { flexDirection: 'row', alignSelf: 'flex-end' },
  orderButton: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, justifyContent: 'center', alignItems: 'center' },
});
