import { useRouter } from 'expo-router';
import { ArrowLeft, Check, Flag, Minus, Plus, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { Alert as RNAlert, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { StatePanel } from '@/components/StatePanel';
import { exerciseById } from '@/data';
import { completedCount } from '@/services/training-cycle-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import type { WorkoutExerciseResult } from '@/types/training';

function confirmWeb(title: string, message: string, onConfirm: () => void): void {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if (window.confirm(`${title}\n\n${message}`)) onConfirm();
    return;
  }
  RNAlert.alert(title, message, [
    { text: '取消', style: 'cancel' },
    { text: '确认', onPress: onConfirm },
  ]);
}

function confirmWebDanger(title: string, message: string, onConfirm: () => void): void {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if (window.confirm(`${title}\n\n${message}`)) onConfirm();
    return;
  }
  RNAlert.alert(title, message, [
    { text: '取消', style: 'cancel' },
    { text: '确认', style: 'destructive', onPress: onConfirm },
  ]);
}

export default function ActiveWorkoutScreen() {
  const router = useRouter();
  const activeWorkout = useUserStore((state) => state.activeWorkout);
  const plans = useUserStore((state) => state.plans);
  const updateWorkoutExercise = useUserStore((state) => state.updateWorkoutExercise);
  const discardWorkout = useUserStore((state) => state.discardWorkout);
  const completeWorkout = useUserStore((state) => state.completeWorkout);
  const [localNote, setLocalNote] = useState<Record<string, string>>({});

  if (!activeWorkout) {
    return (
      <Screen contentStyle={styles.screen}>
        <StatePanel actionLabel="返回首页" message="当前没有进行中的训练。" onAction={() => router.back()} title="没有正在进行的打卡" />
      </Screen>
    );
  }

  const plan = plans.find((item) => item.id === activeWorkout.planId);
  const session = plan?.sessions.find((item) => item.id === activeWorkout.planSessionId);
  if (!plan || !session) {
    return (
      <Screen contentStyle={styles.screen}>
        <StatePanel actionLabel="返回首页" message="该训练关联的计划已不存在。" onAction={() => router.back()} title="计划已删除" />
      </Screen>
    );
  }

  const done = completedCount(activeWorkout.exercises);
  const total = activeWorkout.exercises.length;

  const toggleCompleted = (planExerciseId: string) => {
    const target = activeWorkout.exercises.find((item) => item.planExerciseId === planExerciseId);
    if (!target) return;
    updateWorkoutExercise(planExerciseId, { completed: !target.completed });
  };

  const confirmDiscard = () => {
    confirmWebDanger('放弃本次训练', '草稿将被删除，周期不会推进。确定继续吗？', () => { discardWorkout(); router.back(); });
  };

  const confirmComplete = () => {
    const uncompleted = total - done;
    if (done < 1) {
      confirmWeb('还差一步', '至少需要完成一个动作才能打卡。', () => undefined);
      return;
    }
    confirmWeb(
      '完成打卡',
      uncompleted > 0
        ? `还有 ${uncompleted} 个动作未勾选，将以“未完成”保存。确定完成打卡吗？`
        : '所有动作已完成，将生成训练记录并推进周期。确定完成吗？',
      () => { completeWorkout(); router.replace('/(tabs)/profile'); },
    );
  };

  return (
    <Screen scroll contentStyle={styles.content}>
      <View style={styles.nav}>
        <Pressable accessibilityLabel="退出训练" onPress={() => router.back()} style={styles.navButton}><ArrowLeft color={colors.text} size={21} /></Pressable>
        <Text style={styles.navTitle}>训练打卡</Text>
        <Pressable accessibilityLabel="放弃训练" onPress={confirmDiscard} style={styles.navButton}><Trash2 color={colors.danger} size={19} /></Pressable>
      </View>

      <View style={styles.header}>
        <Text style={styles.eyebrow}>CYCLE {activeWorkout.cycleNumber}</Text>
        <Text style={styles.title}>{session.name}</Text>
        <Text style={styles.intro}>{plan.name} · 第 {session.order + 1} 练 / {plan.splitCount} · 周期 {activeWorkout.cycleNumber}</Text>
        <View style={styles.progressRow}>
          <Text style={styles.progressText}>{done} / {total} 完成</Text>
          <View style={styles.track}><View style={[styles.trackFill, { width: `${total ? Math.round((done / total) * 100) : 0}%` }]} /></View>
        </View>
      </View>

      <View style={styles.list}>
        {activeWorkout.exercises.map((item) => (
          <WorkoutRow
            exercise={item}
            exerciseName={exerciseById.get(item.exerciseId)?.chineseName ?? item.chineseNameSnapshot}
            key={item.planExerciseId}
            note={localNote[item.planExerciseId] ?? ''}
            onNoteChange={(value) => setLocalNote((current) => ({ ...current, [item.planExerciseId]: value }))}
            onToggle={() => toggleCompleted(item.planExerciseId)}
            onUpdate={(patch) => updateWorkoutExercise(item.planExerciseId, patch)}
          />
        ))}
      </View>

      <Pressable accessibilityRole="button" onPress={confirmComplete} style={styles.finishButton}>
        <Flag color={colors.ink} size={18} />
        <Text style={styles.finishText}>完成打卡</Text>
      </Pressable>
      <Text style={styles.finishHint}>未勾选的动作会以“未完成”保存；完成打卡后周期推进到下一练。</Text>
    </Screen>
  );
}

function WorkoutRow({ exercise, exerciseName, onToggle, onUpdate, note, onNoteChange }: { exercise: WorkoutExerciseResult; exerciseName: string; onToggle: () => void; onUpdate: (patch: Partial<WorkoutExerciseResult>) => void; note: string; onNoteChange: (value: string) => void }) {
  return (
    <View style={[styles.row, exercise.completed && styles.rowDone]}>
      <Pressable accessibilityLabel={exercise.completed ? '取消完成标记' : '标记为完成'} accessibilityState={{ checked: exercise.completed }} onPress={onToggle} style={[styles.check, exercise.completed && styles.checkOn]}>
        {exercise.completed ? <Check color={colors.ink} size={17} /> : null}
      </Pressable>
      <View style={styles.rowCopy}>
        <Text style={[styles.rowName, exercise.completed && styles.rowNameDone]}>{exerciseName}</Text>
        <Text style={styles.rowMeta}>{exercise.englishNameSnapshot}</Text>
        <View style={styles.rowInputs}>
          <NumberField label="组数" onChange={(value) => onUpdate(cleanPatch({ actualSets: value }))} value={exercise.actualSets} />
          <NumberField label="次数" onChange={(value) => onUpdate(cleanPatch({ actualReps: value }))} value={exercise.actualReps} />
          <NumberField label="重量(kg)" onChange={(value) => onUpdate(cleanPatch({ actualWeightKg: value }))} value={exercise.actualWeightKg} />
        </View>
        <TextInput
          accessibilityLabel={`${exerciseName}备注`}
          onChangeText={onNoteChange}
          onEndEditing={() => onUpdate(cleanPatch({ note: note.trim() || undefined }))}
          placeholder="备注（可选）"
          placeholderTextColor={colors.textDim}
          style={styles.noteInput}
          value={note}
        />
      </View>
    </View>
  );
}

function NumberField({ label, value, onChange }: { label: string; value: number | undefined; onChange: (value: number | undefined) => void }) {
  const step = (delta: number) => onChange(Math.max(0, (value ?? 0) + delta) || undefined);
  return (
    <View style={styles.numberField}>
      <Text style={styles.numberLabel}>{label}</Text>
      <View style={styles.numberStepper}>
        <Pressable accessibilityLabel={`减少${label}`} onPress={() => step(-1)} style={styles.stepButton}><Minus color={colors.text} size={13} /></Pressable>
        <Text style={styles.numberValue}>{value ?? '–'}</Text>
        <Pressable accessibilityLabel={`增加${label}`} onPress={() => step(1)} style={styles.stepButton}><Plus color={colors.text} size={13} /></Pressable>
      </View>
    </View>
  );
}

function cleanPatch(patch: Record<string, number | string | undefined>): Partial<WorkoutExerciseResult> {
  const result: Record<string, number | string> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) result[key] = value;
  }
  return result;
}

const styles = StyleSheet.create({
  screen: { paddingTop: spacing.sm },
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  nav: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  navButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navTitle: { ...typography.label, color: colors.textMuted, fontSize: 13 },
  header: {},
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 28, marginTop: 4 },
  intro: { ...typography.body, color: colors.textMuted, fontSize: 12, lineHeight: 18, marginTop: spacing.sm },
  progressRow: { marginTop: spacing.lg },
  progressText: { ...typography.label, color: colors.textMuted, fontSize: 12 },
  track: { height: 5, borderRadius: 3, backgroundColor: colors.surfaceMuted, marginTop: spacing.sm, overflow: 'hidden' },
  trackFill: { height: '100%', backgroundColor: colors.signal },
  list: { marginTop: spacing.lg, gap: spacing.md },
  row: { flexDirection: 'row', gap: spacing.md, padding: spacing.md, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  rowDone: { borderColor: colors.signal },
  check: { width: 30, height: 30, borderRadius: 10, borderWidth: 2, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  checkOn: { backgroundColor: colors.signal, borderColor: colors.signal },
  rowCopy: { flex: 1, minWidth: 0 },
  rowName: { ...typography.label, color: colors.text, fontSize: 15 },
  rowNameDone: { color: colors.textMuted, textDecorationLine: 'line-through' },
  rowMeta: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 2 },
  rowInputs: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.md, flexWrap: 'wrap' },
  numberField: { gap: spacing.xs },
  numberLabel: { ...typography.body, color: colors.textDim, fontSize: 10 },
  numberStepper: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  stepButton: { width: 28, height: 28, borderRadius: 9, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  numberValue: { ...typography.data, color: colors.signal, fontSize: 14, minWidth: 26, textAlign: 'center' },
  noteInput: { marginTop: spacing.sm, height: 40, borderRadius: radii.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.ink, color: colors.text, paddingHorizontal: spacing.md, fontSize: 12 },
  finishButton: { marginTop: spacing.xxl, height: 52, borderRadius: radii.pill, backgroundColor: colors.signal, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  finishText: { ...typography.label, color: colors.ink, fontSize: 15 },
  finishHint: { ...typography.body, color: colors.textDim, fontSize: 11, textAlign: 'center', marginTop: spacing.sm },
});
