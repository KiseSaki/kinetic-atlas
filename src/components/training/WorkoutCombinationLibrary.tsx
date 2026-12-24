import { ChevronRight, Layers } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { SimpleMenuRow } from '@/components/shared/SimpleMenuRow';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { missingWorkoutCombinationExercises } from '@/services/workout-combination-service';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutCombination, WorkoutDraft } from '@/types/training';
import { CombinationButton, CombinationExerciseTargets, CombinationForm, CombinationNameInput, WorkoutCombinationSheet } from './WorkoutCombinationSheet';
import { WorkoutExercisePicker } from './WorkoutExercisePicker';

const { radii, spacing, touchTargets, typography } = appearanceTokens;

type CombinationDialog =
  | { kind: 'list' }
  | { kind: 'detail' | 'rename' | 'delete'; combination: WorkoutCombination }
  | { kind: 'replace'; combination: WorkoutCombination; row: number }
  | { kind: 'conflict'; combination: WorkoutCombination; draft: WorkoutDraft };

export function WorkoutCombinationLibrary({ onStarted, onResume }: { onStarted: () => void; onResume: () => void }) {
  const catalog = useExerciseCatalog();
  const { byId: exerciseById } = catalog;
  const { theme: { colors } } = useAppearance();
  const combinations = useUserStore((state) => state.workoutCombinations);
  const profile = useUserStore((state) => state.profile);
  const [dialog, setDialog] = useState<CombinationDialog | null>(null);
  const [replacements, setReplacements] = useState<Record<number, string>>({});
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const acting = useRef(false);
  const combination = dialog && dialog.kind !== 'list' ? dialog.combination : null;
  const missing = combination ? missingWorkoutCombinationExercises(combination, catalog) : [];
  const missingRows = new Set(missing.map(({ row }) => row));
  const needsReplacement = missing.some(({ row }) => replacements[row] === undefined);

  const open = (next: CombinationDialog | null) => {
    setError('');
    setMessage('');
    setDialog(next);
  };
  const back = () => {
    if (!dialog || acting.current) return;
    if (dialog.kind === 'list') open(null);
    else if (dialog.kind === 'detail') open({ kind: 'list' });
    else open({ kind: 'detail', combination: dialog.combination });
  };
  const resume = () => {
    open(null);
    onResume();
  };
  const start = (discardDraft?: WorkoutDraft) => {
    if (!combination || needsReplacement || acting.current) return;
    const state = useUserStore.getState();
    if (!discardDraft && state.pendingWorkoutSave) {
      resume();
      return;
    }
    if (!discardDraft && state.activeWorkout) {
      open({ kind: 'conflict', combination, draft: state.activeWorkout });
      return;
    }
    acting.current = true;
    try {
      const result = state.startWorkoutCombination(combination, replacements, discardDraft ? { discardDraft } : undefined);
      if (result.status !== 'blocked') {
        open(null);
        onStarted();
        return;
      }
      setError(result.message);
    } catch {
      setError('暂时无法开始组合训练，请重试。');
    }
    acting.current = false;
  };
  const saveChange = async () => {
    if (!combination || !dialog || (dialog.kind !== 'rename' && dialog.kind !== 'delete') || acting.current) return;
    if (dialog.kind === 'rename' && !name.trim()) return;
    acting.current = true;
    setBusy(true);
    setError('');
    Keyboard.dismiss();
    try {
      const state = useUserStore.getState();
      const result = dialog.kind === 'rename'
        ? await state.renameWorkoutCombination(combination, name)
        : await state.deleteWorkoutCombination(combination);
      if (result.status === 'blocked') setError(result.message);
      else {
        open({ kind: 'list' });
        setMessage(dialog.kind === 'rename' ? '组合已重命名。' : '组合已删除。');
      }
    } catch {
      setError('变更未能保存，请重试。');
    } finally {
      acting.current = false;
      setBusy(false);
    }
  };

  const bodyText = [typography.body, { color: colors.textPrimary }];
  const supportingText = [typography.supporting, { color: colors.textSecondary }];
  const replacement = dialog?.kind === 'replace' ? missing.find(({ row }) => row === dialog.row) : undefined;
  const dialogTitle = dialog?.kind === 'rename' ? '重命名组合'
    : dialog?.kind === 'delete' ? '删除训练组合'
      : dialog?.kind === 'conflict' ? '有一份训练草稿'
        : replacement ? `替换「${replacement.exerciseName}」` : '训练组合';

  return (
    <>
      <SimpleMenuRow icon={Layers} label="训练组合" value={combinations.length ? `${combinations.length} 个` : undefined}
        onPress={() => { acting.current = false; open({ kind: 'list' }); }} last />
      {dialog && (
        <WorkoutCombinationSheet title={dialogTitle} backLabel={dialog.kind === 'list' ? '关闭' : '返回'} busy={busy} onBack={back}>
          {replacement ? (
            <WorkoutExercisePicker visible embedded kind="add" profile={profile} onClose={back} onPick={(exerciseId) => {
              setReplacements((prior) => ({ ...prior, [replacement.row]: exerciseId }));
              back();
              return undefined;
            }} />
          ) : (
            <CombinationForm key={dialog.kind}>
              {dialog.kind === 'list' && (
                combinations.length ? combinations.map((item) => (
                  <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`${item.name}，${item.exercises.length} 个动作`}
                    onPress={() => { setReplacements({}); open({ kind: 'detail', combination: item }); }}
                    style={({ pressed }) => [styles.entry, { backgroundColor: colors.surfaceRaised, borderColor: colors.divider }, pressed && styles.pressed]}>
                    <View style={styles.label}>
                      <Text style={[styles.emphasis, { color: colors.textPrimary }]}>{item.name}</Text>
                      <Text style={supportingText}>{item.exercises.length} 个动作</Text>
                    </View>
                    <ChevronRight size={18} color={colors.textSecondary} accessible={false} />
                  </Pressable>
                )) : <Text style={supportingText}>还没有训练组合。完成自由训练后，可在训练记录中另存。</Text>
              )}
              {combination && dialog.kind === 'detail' && (
                <>
                  <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>{combination.name}</Text>
                  {needsReplacement && (
                    <Text accessibilityLiveRegion="polite" style={supportingText}>先为缺失动作选择替换，再开始训练。替换仅用于这次草稿。</Text>
                  )}
                  {combination.exercises.map((exercise, row) => {
                    const replacementId = replacements[row];
                    const replacementName = replacementId === undefined ? undefined : exerciseById.get(replacementId)?.chineseName;
                    const unavailable = missingRows.has(row);
                    return (
                      <View key={row} style={[styles.exercise, { backgroundColor: colors.surfaceRaised }]}>
                        <Text style={bodyText}>{row + 1}. {exercise.exerciseName}</Text>
                        <CombinationExerciseTargets sets={exercise.sets} />
                        {unavailable && (
                          <>
                            <Text style={[typography.supporting, { color: replacementName ? colors.textSecondary : colors.danger }]}>
                              {replacementName ? `本次替换为「${replacementName}」` : '动作库中已找不到此动作。'}
                            </Text>
                            <CombinationButton label={replacementName ? '更改替换' : '选择替换'} accessibilityLabel={`替换${exercise.exerciseName}`}
                              onPress={() => open({ kind: 'replace', combination, row })} />
                          </>
                        )}
                      </View>
                    );
                  })}
                  <CombinationButton label="开始组合训练" tone="primary" disabled={needsReplacement} onPress={() => start()} />
                  <View style={styles.actions}>
                    <CombinationButton label="重命名" onPress={() => { setName(combination.name); open({ kind: 'rename', combination }); }} />
                    <CombinationButton label="删除组合" tone="danger" onPress={() => open({ kind: 'delete', combination })} />
                  </View>
                </>
              )}
              {dialog.kind === 'rename' && (
                <>
                  <CombinationNameInput name={name} busy={busy} onChange={(value) => { setName(value); setError(''); }} />
                  <CombinationButton label={busy ? '保存中…' : '保存名称'} tone="primary" disabled={busy || !name.trim()}
                    onPress={() => { void saveChange(); }} />
                </>
              )}
              {dialog.kind === 'delete' && (
                <>
                  <Text style={bodyText}>删除「{dialog.combination.name}」？原训练记录会保留。</Text>
                  <CombinationButton label={busy ? '删除中…' : '确认删除'} tone="danger" disabled={busy} onPress={() => { void saveChange(); }} />
                </>
              )}
              {dialog.kind === 'conflict' && (
                <>
                  <Text style={bodyText}>
                    {dialog.draft.pausedAt ? '查看已暂停的' : '继续'}「{dialog.draft.source === 'free' ? '自由训练' : dialog.draft.planSnapshot?.sessionName ?? '计划训练'}」，
                    或放弃草稿后开始「{dialog.combination.name}」。
                  </Text>
                  <CombinationButton label={dialog.draft.pausedAt ? '查看已暂停的训练' : '继续原训练'} tone="primary" onPress={resume} />
                  <CombinationButton label="放弃草稿并开始组合训练" tone="danger" onPress={() => start(dialog.draft)} />
                </>
              )}
              {message ? <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.success }]}>{message}</Text> : null}
              {error ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.danger }]}>{error}</Text> : null}
            </CombinationForm>
          )}
        </WorkoutCombinationSheet>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  entry: { flexDirection: 'row', alignItems: 'center', minHeight: touchTargets.android, gap: spacing.sm,
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radii.control, borderWidth: 1 },
  pressed: { opacity: 0.78 },
  emphasis: { ...typography.body, fontWeight: '600' },
  label: { flex: 1, minWidth: 0 },
  exercise: { padding: spacing.md, borderRadius: radii.control, gap: spacing.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
