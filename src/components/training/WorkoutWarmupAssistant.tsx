import { useRef, useState } from 'react';
import { Keyboard, Modal, Pressable, StyleSheet, Text, TextInput, View, type ScrollView } from 'react-native';
import { PlanAction, PlanFeedback } from '@/components/plans/PlanPage';
import { Screen } from '@/components/Screen';
import { parseWorkoutNumberInput } from '@/services/workout-number-input';
import { previewWorkoutWarmups, workoutWarmupReplacementCount, type WorkoutWarmupInput } from '@/services/workout-warmup-service';
import type { WorkoutDraftEditResult } from '@/services/training-cycle-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutDraftExercise, WorkoutExerciseSetScope } from '@/types/training';
import { useWorkoutKeyboardInset } from './use-workout-position';

const { radii, spacing, touchTargets, typography } = appearanceTokens;
type StageFields = { id: number; percentage: string; reps: string };
type ReadyPreview = Extract<ReturnType<typeof previewWorkoutWarmups>, { status: 'ready' }>;
type ReviewedWarmups = {
  input: WorkoutWarmupInput;
  result: ReadyPreview;
  expectedExercise: WorkoutDraftExercise;
};

export function WorkoutWarmupAssistant({ exercise, scope, onApply, onClose }: {
  exercise: WorkoutDraftExercise;
  scope: WorkoutExerciseSetScope;
  onApply: (expectedExercise: WorkoutDraftExercise, input: WorkoutWarmupInput) => WorkoutDraftEditResult;
  onClose: () => void;
}) {
  const { theme: { colors } } = useAppearance();
  const keyboardInset = useWorkoutKeyboardInset();
  const [target, setTarget] = useState('');
  const [increment, setIncrement] = useState('');
  const [stages, setStages] = useState<StageFields[]>([{ id: 0, percentage: '', reps: '' }]);
  const [review, setReview] = useState<ReviewedWarmups | null>(null);
  const [error, setError] = useState<string | null>(null);
  const nextStageId = useRef(1);
  const scrollRef = useRef<ScrollView>(null);
  const revealPreview = useRef(false);
  const replacementCount = review ? workoutWarmupReplacementCount(scope, review.expectedExercise) : 0;

  const clearPreview = () => {
    setReview(null);
    setError(null);
  };
  const editStage = (id: number, field: 'percentage' | 'reps', raw: string) => {
    setStages((prior) => prior.map((stage) => stage.id === id ? { ...stage, [field]: raw } : stage));
    clearPreview();
  };
  const calculate = () => {
    const targetWeight = parseWorkoutNumberInput(target, 'weightKg');
    const availableIncrement = parseWorkoutNumberInput(increment, 'weightKg');
    if (targetWeight.kind !== 'value' || targetWeight.value <= 0) {
      setError('请输入大于 0 的正式重量。');
      return;
    }
    if (availableIncrement.kind !== 'value' || availableIncrement.value <= 0) {
      setError('请输入大于 0 的器械步进。');
      return;
    }
    const levels: WorkoutWarmupInput['stages'][number][] = [];
    for (const [index, stage] of stages.entries()) {
      const percentage = parseWorkoutNumberInput(stage.percentage, 'weightKg');
      const reps = parseWorkoutNumberInput(stage.reps, 'reps');
      if (percentage.kind !== 'value' || percentage.value <= 0 || percentage.value > 100) {
        setError(`第 ${index + 1} 档的比例须大于 0 且不超过 100%。`);
        return;
      }
      if (reps.kind !== 'value') {
        setError(`第 ${index + 1} 档请输入有效的正整数次数。`);
        return;
      }
      levels.push({ percentage: percentage.value, reps: reps.value });
    }
    const input = { targetWeightKg: targetWeight.value, incrementKg: availableIncrement.value, stages: levels };
    const result = previewWorkoutWarmups(input);
    if (result.status === 'blocked') {
      setError(result.message);
      return;
    }
    setError(null);
    Keyboard.dismiss();
    revealPreview.current = true;
    setReview({ input, result, expectedExercise: exercise });
  };
  const apply = () => {
    if (!review) return;
    const result = onApply(review.expectedExercise, review.input);
    if (result.status === 'blocked') {
      setError(result.message);
      return;
    }
    Keyboard.dismiss();
    onClose();
  };

  return (
    <Modal visible animationType="fade" presentationStyle="fullScreen" onRequestClose={onClose}>
      <Screen modal scroll scrollRef={scrollRef} style={{ marginBottom: keyboardInset }} contentStyle={styles.content}
        scrollProps={{ automaticallyAdjustKeyboardInsets: true, keyboardShouldPersistTaps: 'handled', keyboardDismissMode: 'on-drag' }}
        header={(
          <View style={[styles.header, { borderBottomColor: colors.divider, backgroundColor: colors.page }]}>
            <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>热身组辅助</Text>
            <Pressable accessibilityRole="button" onPress={onClose} style={styles.close}>
              <Text style={[styles.actionLabel, { color: colors.actionPrimary }]}>关闭</Text>
            </Pressable>
          </View>
        )}
      >
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>
          {exercise.chineseNameSnapshot} · 按输入计算，确认添加后在正式组前逐组记录。
        </Text>
        <View style={styles.fields}>
          <WarmupField label="正式重量（kg）" value={target} onChange={(value) => { setTarget(value); clearPreview(); }} />
          <WarmupField label="器械步进（kg）" value={increment} onChange={(value) => { setIncrement(value); clearPreview(); }} />
        </View>
        {stages.map((stage, index) => (
          <View key={stage.id} style={[styles.stage, { backgroundColor: colors.surfaceRaised, borderColor: colors.divider }]}>
            <View style={styles.stageHeader}>
              <Text style={[styles.title, { color: colors.textPrimary }]}>第 {index + 1} 档</Text>
              {stages.length > 1 ? (
                <Pressable accessibilityRole="button" accessibilityLabel={`移除第 ${index + 1} 档`} onPress={() => {
                  setStages((prior) => prior.filter(({ id }) => id !== stage.id));
                  clearPreview();
                }} style={styles.close}>
                  <Text style={[styles.actionLabel, { color: colors.actionPrimary }]}>移除</Text>
                </Pressable>
              ) : null}
            </View>
            <View style={styles.fields}>
              <WarmupField label="比例（%）" accessibilityLabel={`第 ${index + 1} 档比例（%）`} value={stage.percentage}
                onChange={(value) => editStage(stage.id, 'percentage', value)} />
              <WarmupField label="次数" accessibilityLabel={`第 ${index + 1} 档次数`} value={stage.reps}
                integer onChange={(value) => editStage(stage.id, 'reps', value)} />
            </View>
          </View>
        ))}
        <View style={styles.actions}>
          <PlanAction onPress={() => {
            const id = nextStageId.current++;
            setStages((prior) => [...prior, { id, percentage: '', reps: '' }]);
            clearPreview();
          }}>添加一档</PlanAction>
          <PlanAction tone={review ? 'secondary' : 'primary'} onPress={calculate}>生成热身预览</PlanAction>
        </View>
        {error && !review ? <PlanFeedback error message={error} /> : null}
        {review ? (
          <View style={styles.result} onLayout={(event) => {
            if (revealPreview.current) {
              revealPreview.current = false;
              scrollRef.current?.scrollTo({ y: event.nativeEvent.layout.y, animated: false });
            }
          }}>
            <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>待添加的热身组</Text>
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>按 {review.input.incrementKg} kg 的步进向下取整。修改上方输入后可重新生成。</Text>
            {review.result.rows.map((row, index) => (
              <View key={index} style={[styles.resultRow, { backgroundColor: colors.surfaceInset }]}>
                <Text style={[typography.body, { color: colors.textPrimary }]}>{`第 ${index + 1} 档 · ${row.percentage}% · ${row.weightKg} kg × ${row.reps} 次`}</Text>
                <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                  {row.rounded ? `原值 ${row.unroundedWeightKg} kg → 向下取整为 ${row.weightKg} kg` : `原值 ${row.unroundedWeightKg} kg · 符合步进`}
                </Text>
              </View>
            ))}
            {replacementCount ? (
              <Text style={[typography.supporting, { color: colors.textSecondary }]}>将替换 {replacementCount} 个此前生成的未确认热身组。手动添加和已确认的组都保留。</Text>
            ) : null}
            {error ? <PlanFeedback error message={error} /> : null}
            <PlanAction tone="primary" onPress={apply}>{`添加 ${review.result.rows.length} 个热身组`}</PlanAction>
          </View>
        ) : null}
      </Screen>
    </Modal>
  );
}

function WarmupField({ label, accessibilityLabel, value, onChange, integer = false }: {
  label: string; accessibilityLabel?: string; value: string; onChange: (value: string) => void; integer?: boolean;
}) {
  const { theme: { colors, scheme } } = useAppearance();
  return (
    <View style={styles.field}>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>{label}</Text>
      <TextInput accessibilityLabel={accessibilityLabel ?? label} inputMode={integer ? 'numeric' : 'decimal'}
        keyboardAppearance={scheme} value={value} onChangeText={onChange}
        style={[styles.input, { backgroundColor: colors.page, borderColor: colors.controlBorder, color: colors.textPrimary }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  header: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', gap: spacing.sm, paddingHorizontal: spacing.lg, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { ...typography.section, flexShrink: 1 },
  close: { minHeight: touchTargets.android, minWidth: touchTargets.minimum, justifyContent: 'center', alignItems: 'center' },
  actionLabel: { ...typography.supporting, fontWeight: '600' },
  content: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingTop: spacing.md, paddingHorizontal: spacing.lg, gap: spacing.md },
  fields: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  field: { flexBasis: 112, flexGrow: 1, minWidth: 0, gap: spacing.xs },
  input: { ...typography.body, minHeight: touchTargets.android, borderWidth: 1, borderRadius: radii.control, paddingHorizontal: spacing.sm },
  stage: { padding: spacing.sm, borderWidth: 1, borderRadius: radii.panel, gap: spacing.xs },
  stageHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: touchTargets.minimum },
  actions: { gap: spacing.sm },
  result: { gap: spacing.sm },
  resultRow: { borderRadius: radii.control, padding: spacing.sm, gap: spacing.xs },
});
