import { useRouter } from 'expo-router';
import { ArrowLeft, Check, Clock, Flag, Pause, Play, Plus, Trash2 } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { Alert as RNAlert, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { StatePanel } from '@/components/StatePanel';
import { exerciseById } from '@/data';
import { computeExerciseSummary, completedCount, formatDuration, totalRestSeconds, WORKOUT_SET_TYPE_LABELS } from '@/services/training-cycle-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import type { WorkoutExerciseResult, WorkoutSet, WorkoutSetPatch, WorkoutSetType } from '@/types/training';

const SET_TYPE_OPTIONS: WorkoutSetType[] = ['working', 'warmup', 'drop', 'timed'];

function patchSetValue(key: 'reps' | 'weightKg' | 'durationSeconds', value: number | undefined): WorkoutSetPatch {
  return typeof value === 'number' ? ({ [key]: value } as WorkoutSetPatch) : {};
}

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
  const workoutRestStartedAt = useUserStore((state) => state.workoutRestStartedAt);
  const updateWorkoutExercise = useUserStore((state) => state.updateWorkoutExercise);
  const updateWorkoutSet = useUserStore((state) => state.updateWorkoutSet);
  const addWorkoutSet = useUserStore((state) => state.addWorkoutSet);
  const removeWorkoutSet = useUserStore((state) => state.removeWorkoutSet);
  const updateWorkoutNote = useUserStore((state) => state.updateWorkoutNote);
  const startRestTimer = useUserStore((state) => state.startRestTimer);
  const stopRestTimer = useUserStore((state) => state.stopRestTimer);
  const discardWorkout = useUserStore((state) => state.discardWorkout);
  const completeWorkout = useUserStore((state) => state.completeWorkout);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [weightInput, setWeightInput] = useState('');

  // 每 1 秒刷新一次当前时间，驱动计时器与总时长展示；离线设备不依赖后台精确计时。
  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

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
  const elapsedSeconds = Math.max(0, Math.floor((nowTick - new Date(activeWorkout.startedAt).getTime()) / 1000));
  const restSeconds = totalRestSeconds(activeWorkout.restSeconds, workoutRestStartedAt, new Date(nowTick).toISOString());
  const isResting = workoutRestStartedAt !== null;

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
    const parsedWeight = parseFloat(weightInput);
    const bodyWeightKg = parsedWeight > 0 && parsedWeight <= 300 ? parsedWeight : undefined;
    confirmWeb(
      '完成打卡',
      uncompleted > 0
        ? `还有 ${uncompleted} 个动作未勾选，将以"未完成"保存。确定完成打卡吗？`
        : '所有动作已完成，将生成训练记录并推进周期。确定完成吗？',
      () => { completeWorkout(bodyWeightKg ? { bodyWeightKg } : undefined); router.replace('/(tabs)/training'); },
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
        <View style={styles.metricsRow}>
          <Metric label="训练时长" value={formatDuration(elapsedSeconds)} />
          <Metric label="组间休息" value={formatDuration(restSeconds)} />
        </View>
        <View style={styles.progressRow}>
          <Text style={styles.progressText}>{done} / {total} 完成</Text>
          <View style={styles.track}><View style={[styles.trackFill, { width: `${total ? Math.round((done / total) * 100) : 0}%` }]} /></View>
        </View>
      </View>

      {isResting ? (
        <RestBanner
          restSeconds={restSeconds}
          targetSeconds={90}
          onStop={stopRestTimer}
        />
      ) : null}

      <View style={styles.list}>
        {activeWorkout.exercises.map((item) => (
          <WorkoutRow
            exercise={item}
            exerciseName={exerciseById.get(item.exerciseId)?.chineseName ?? item.chineseNameSnapshot}
            isResting={isResting}
            key={item.planExerciseId}
            onAddSet={(type) => addWorkoutSet(item.planExerciseId, type)}
            onNoteChange={(value) => updateWorkoutNote(item.planExerciseId, value)}
            onRemoveSet={(setId) => removeWorkoutSet(item.planExerciseId, setId)}
            onToggle={() => toggleCompleted(item.planExerciseId)}
            onUpdateSet={(setId, patch) => updateWorkoutSet(item.planExerciseId, setId, patch)}
          />
        ))}
      </View>

      <Pressable accessibilityRole="button" onPress={isResting ? stopRestTimer : startRestTimer} style={[styles.restButton, isResting && styles.restButtonActive]}>
        {isResting ? <Pause color={colors.ink} size={17} /> : <Play color={colors.signal} size={17} />}
        <Text style={[styles.restButtonText, isResting && styles.restButtonTextActive]}>{isResting ? `停止休息 · ${formatDuration(restSeconds)}` : '开始组间休息'}</Text>
      </Pressable>
      <Text style={styles.restHint}>休息计时只作提示参考，暂停或切后台不会推进周期，也不计入训练总时长。</Text>

      <View style={styles.weightSection}>
        <Text style={styles.weightLabel}>训练后体重（可选）</Text>
        <TextInput
          accessibilityLabel="训练后体重"
          keyboardType="decimal-pad"
          onChangeText={setWeightInput}
          placeholder="如 75.5"
          placeholderTextColor={colors.textDim}
          style={styles.weightField}
          value={weightInput}
        />
        <Text style={styles.weightUnit}>kg</Text>
      </View>

      <Pressable accessibilityRole="button" onPress={confirmComplete} style={styles.finishButton}>
        <Flag color={colors.ink} size={18} />
        <Text style={styles.finishText}>完成打卡</Text>
      </Pressable>
      <Text style={styles.finishHint}>未勾选的动作会以“未完成”保存；完成打卡后周期推进到下一练。所有次数与重量均由你自行记录，仅作训练参考。</Text>
    </Screen>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.metric}>
      <Text style={styles.metricValue}>{value}</Text>
      <Text style={styles.metricLabel}>{label}</Text>
    </View>
  );
}

function RestBanner({ restSeconds, targetSeconds, onStop }: { restSeconds: number; targetSeconds: number; onStop: () => void }) {
  const reached = restSeconds >= targetSeconds;
  return (
    <View style={[styles.restBanner, reached && styles.restBannerDone]}>
      <Clock color={reached ? colors.ink : colors.cyan} size={18} />
      <View style={styles.restBannerCopy}>
        <Text style={[styles.restBannerTime, reached && styles.restBannerTimeDone]}>{formatDuration(restSeconds)}</Text>
        <Text style={[styles.restBannerMeta, reached && styles.restBannerMetaDone]}>{reached ? '休息完成，可以开始下一组' : `建议休息 ${targetSeconds} 秒`}</Text>
      </View>
      <Pressable accessibilityLabel="结束休息" onPress={onStop} style={[styles.restBannerStop, reached && styles.restBannerStopDone]}><Text style={[styles.restBannerStopText, reached && styles.restBannerStopTextDone]}>结束</Text></Pressable>
    </View>
  );
}

function WorkoutRow({
  exercise,
  exerciseName,
  isResting,
  onToggle,
  onUpdateSet,
  onAddSet,
  onRemoveSet,
  onNoteChange,
}: {
  exercise: WorkoutExerciseResult;
  exerciseName: string;
  isResting: boolean;
  onToggle: () => void;
  onUpdateSet: (setId: string, patch: WorkoutSetPatch) => void;
  onAddSet: (type: WorkoutSetType) => void;
  onRemoveSet: (setId: string) => void;
  onNoteChange: (value: string) => void;
}) {
  const sets = exercise.sets ?? [];
  const summary = useMemo(() => computeExerciseSummary(exercise), [exercise]);
  const detail = [
    summary.actualSets != null ? `${summary.actualSets} 组` : null,
    summary.actualReps != null ? `最高 ${summary.actualReps} 次` : null,
    summary.actualWeightKg != null ? `最重 ${summary.actualWeightKg} kg` : null,
  ].filter((item) => item !== null).join(' · ');
  return (
    <View style={[styles.row, exercise.completed && styles.rowDone]}>
      <View style={styles.rowTop}>
        <Pressable accessibilityLabel={exercise.completed ? '取消完成标记' : '标记为完成'} accessibilityState={{ checked: exercise.completed }} onPress={onToggle} style={[styles.check, exercise.completed && styles.checkOn]}>
          {exercise.completed ? <Check color={colors.ink} size={17} /> : null}
        </Pressable>
        <View style={styles.rowCopy}>
          <Text style={[styles.rowName, exercise.completed && styles.rowNameDone]}>{exerciseName}</Text>
          <Text style={styles.rowMeta}>{exercise.englishNameSnapshot}</Text>
          {detail ? <Text style={styles.rowDetail}>{detail}</Text> : null}
        </View>
      </View>
      <View style={styles.setsWrap}>
        {sets.map((set, index) => (
          <SetRow
            index={index}
            key={set.id}
            onRemove={() => onRemoveSet(set.id)}
            onUpdate={(patch) => onUpdateSet(set.id, patch)}
            set={set}
          />
        ))}
        <Pressable accessibilityRole="button" onPress={() => onAddSet('working')} style={styles.addSetButton}>
          <Plus color={colors.signal} size={15} />
          <Text style={styles.addSetText}>添加一组</Text>
        </Pressable>
        <View style={styles.typeRow}>
          {SET_TYPE_OPTIONS.map((type) => (
            <Pressable accessibilityRole="button" key={type} onPress={() => onAddSet(type)} style={styles.typeChip}>
              <Text style={styles.typeChipText}>+ {WORKOUT_SET_TYPE_LABELS[type]}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      <TextInput
        accessibilityLabel={`${exerciseName}备注`}
        defaultValue={exercise.note ?? ''}
        editable={!isResting}
        onChangeText={onNoteChange}
        placeholder="备注（可选）"
        placeholderTextColor={colors.textDim}
        style={styles.noteInput}
      />
    </View>
  );
}

function SetRow({ set, index, onUpdate, onRemove }: { set: WorkoutSet; index: number; onUpdate: (patch: WorkoutSetPatch) => void; onRemove: () => void }) {
  const isTimed = set.type === 'timed';
  const chipLabel = set.type === 'working' ? `第 ${index + 1} 组` : WORKOUT_SET_TYPE_LABELS[set.type];
  return (
    <View style={styles.setRow}>
      <View style={[styles.setChip, set.type !== 'working' && styles.setChipSpecial]}>
        <Text style={[styles.setChipText, set.type !== 'working' && styles.setChipTextSpecial]}>{chipLabel}</Text>
      </View>
      {isTimed ? (
        <NumberField label="秒" max={3600} min={0} onChange={(value) => onUpdate(patchSetValue('durationSeconds', value))} value={set.durationSeconds} />
      ) : (
        <>
          <NumberField label="次" max={200} min={0} onChange={(value) => onUpdate(patchSetValue('reps', value))} value={set.reps} />
          <NumberField label="kg" max={500} min={0} onChange={(value) => onUpdate(patchSetValue('weightKg', value))} value={set.weightKg} />
        </>
      )}
      <Pressable accessibilityLabel={`移除${chipLabel}`} hitSlop={6} onPress={onRemove} style={styles.setRemove}>
        <Trash2 color={colors.textDim} size={14} />
      </Pressable>
    </View>
  );
}

function NumberField({ label, value, onChange, min = 0, max = 500 }: { label: string; value: number | undefined; onChange: (value: number | undefined) => void; min?: number; max?: number }) {  const step = (delta: number) => {
    const current = value ?? 0;
    const next = Math.min(max, Math.max(min, current + delta));
    onChange(next === min && label !== '秒' ? undefined : next);
  };
  return (
    <View style={styles.numberField}>
      <Text style={styles.numberLabel}>{label}</Text>
      <View style={styles.numberStepper}>
        <Pressable accessibilityLabel={`减少${label}`} onPress={() => step(-1)} style={styles.stepButton}><Text style={styles.stepText}>−</Text></Pressable>
        <Text style={styles.numberValue}>{value ?? '–'}</Text>
        <Pressable accessibilityLabel={`增加${label}`} onPress={() => step(1)} style={styles.stepButton}><Text style={styles.stepText}>+</Text></Pressable>
      </View>
    </View>
  );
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
  metricsRow: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.lg },
  metric: { flex: 1, padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: 'center' },
  metricValue: { ...typography.data, color: colors.cyan, fontSize: 15 },
  metricLabel: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 3 },
  progressRow: { marginTop: spacing.lg },
  progressText: { ...typography.label, color: colors.textMuted, fontSize: 12 },
  track: { height: 5, borderRadius: 3, backgroundColor: colors.surfaceMuted, marginTop: spacing.sm, overflow: 'hidden' },
  trackFill: { height: '100%', backgroundColor: colors.signal },
  restBanner: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.lg, padding: spacing.md, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.cyan, backgroundColor: colors.surface },
  restBannerDone: { backgroundColor: colors.cyan, borderColor: colors.cyan },
  restBannerCopy: { flex: 1 },
  restBannerTime: { ...typography.data, color: colors.cyan, fontSize: 17 },
  restBannerTimeDone: { color: colors.ink },
  restBannerMeta: { ...typography.body, color: colors.textMuted, fontSize: 10, marginTop: 2 },
  restBannerMetaDone: { color: '#0E4A47' },
  restBannerStop: { height: 30, paddingHorizontal: spacing.md, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.cyan, alignItems: 'center', justifyContent: 'center' },
  restBannerStopDone: { backgroundColor: colors.ink },
  restBannerStopText: { ...typography.label, color: colors.cyan, fontSize: 11 },
  restBannerStopTextDone: { color: colors.cyan },
  list: { marginTop: spacing.lg, gap: spacing.md },
  row: { gap: spacing.md, padding: spacing.md, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  rowDone: { borderColor: colors.signal },
  rowTop: { flexDirection: 'row', gap: spacing.md },
  check: { width: 30, height: 30, borderRadius: 10, borderWidth: 2, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  checkOn: { backgroundColor: colors.signal, borderColor: colors.signal },
  rowCopy: { flex: 1, minWidth: 0 },
  rowName: { ...typography.label, color: colors.text, fontSize: 15 },
  rowNameDone: { color: colors.textMuted, textDecorationLine: 'line-through' },
  rowMeta: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 2 },
  rowDetail: { ...typography.body, color: colors.signal, fontSize: 10, marginTop: 3 },
  setsWrap: { gap: spacing.sm, marginTop: spacing.md },
  setRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.md, flexWrap: 'wrap' },
  setChip: { height: 34, paddingHorizontal: spacing.sm, borderRadius: radii.sm, backgroundColor: colors.signalSoft, alignItems: 'center', justifyContent: 'center', minWidth: 48 },
  setChipSpecial: { backgroundColor: colors.surfaceMuted },
  setChipText: { ...typography.label, color: colors.signal, fontSize: 11 },
  setChipTextSpecial: { color: colors.textMuted },
  numberField: { gap: spacing.xs },
  numberLabel: { ...typography.body, color: colors.textDim, fontSize: 10 },
  numberStepper: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  stepButton: { width: 26, height: 26, borderRadius: 8, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  stepText: { ...typography.data, color: colors.text, fontSize: 14 },
  numberValue: { ...typography.data, color: colors.signal, fontSize: 13, minWidth: 24, textAlign: 'center' },
  setRemove: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  addSetButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, height: 34, borderRadius: radii.sm, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.border },
  addSetText: { ...typography.label, color: colors.signal, fontSize: 11 },
  typeRow: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  typeChip: { paddingHorizontal: spacing.md, height: 28, borderRadius: radii.pill, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  typeChipText: { ...typography.label, color: colors.textMuted, fontSize: 10 },
  noteInput: { height: 40, borderRadius: radii.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.ink, color: colors.text, paddingHorizontal: spacing.md, fontSize: 12 },
  restButton: { marginTop: spacing.lg, height: 46, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  restButtonActive: { backgroundColor: colors.cyan, borderColor: colors.cyan },
  restButtonText: { ...typography.label, color: colors.signal, fontSize: 13 },
  restButtonTextActive: { color: colors.ink },
  restHint: { ...typography.body, color: colors.textDim, fontSize: 10, textAlign: 'center', marginTop: spacing.sm },
  weightSection: { marginTop: spacing.lg, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  weightLabel: { ...typography.body, color: colors.textMuted, fontSize: 12 },
  weightField: { flex: 1, height: 40, borderRadius: radii.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.ink, color: colors.text, paddingHorizontal: spacing.md, fontSize: 13 },
  weightUnit: { ...typography.label, color: colors.textMuted, fontSize: 12 },
  finishButton: { marginTop: spacing.xxl, height: 52, borderRadius: radii.pill, backgroundColor: colors.signal, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  finishText: { ...typography.label, color: colors.ink, fontSize: 15 },
  finishHint: { ...typography.body, color: colors.textDim, fontSize: 11, textAlign: 'center', marginTop: spacing.sm, lineHeight: 16 },
});
