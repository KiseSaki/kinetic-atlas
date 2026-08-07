import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { StatePanel } from '@/components/StatePanel';
import { computeExerciseSummary, formatDuration, WORKOUT_SET_TYPE_LABELS } from '@/services/training-cycle-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import type { WorkoutExerciseResult, WorkoutSet } from '@/types/training';

function formatClock(iso: string): string {
  const date = new Date(iso);
  const pad = (value: number) => value.toString().padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function WorkoutLogDetailScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const log = useUserStore((state) => state.workoutLogs.find((item) => item.id === params.id));

  if (!log) {
    return (
      <Screen contentStyle={styles.screen}>
        <StatePanel actionLabel="返回日历" message="这条训练记录可能已被清理。" onAction={() => router.back()} title="记录不存在" />
      </Screen>
    );
  }

  const doneCount = log.exercises.filter((item) => item.completed).length;

  return (
    <Screen scroll contentStyle={styles.content}>
      <View style={styles.nav}>
        <Pressable accessibilityLabel="返回" onPress={() => router.back()} style={styles.navButton}><ArrowLeft color={colors.text} size={21} /></Pressable>
        <Text style={styles.navTitle}>训练记录</Text>
        <View style={styles.navSpace} />
      </View>

      <Text style={styles.eyebrow}>WORKOUT LOG</Text>
      <Text style={styles.title}>{log.sessionNameSnapshot}</Text>
      <Text style={styles.intro}>{log.planNameSnapshot} · 第 {log.sessionOrderSnapshot + 1} 练 · 周期 {log.cycleNumber}</Text>
      <Text style={styles.time}>开始 {formatClock(log.startedAt)} · 完成 {formatClock(log.completedAt)}</Text>
      {log.completedCycle ? <Text style={styles.cycleBadge}>✓ 已完成一个完整周期</Text> : null}

      <View style={styles.summary}>
        <SummaryItem label="完成动作" value={`${doneCount} / ${log.exercises.length}`} />
        <SummaryItem label="记录日期" value={log.localDate} />
        <SummaryItem label="组间休息" value={log.restSeconds != null && log.restSeconds > 0 ? formatDuration(log.restSeconds) : '未记录'} />
      </View>

      <View style={styles.list}>
        {log.exercises.map((exercise) => <LogRow exercise={exercise} key={exercise.planExerciseId} />)}
      </View>
    </Screen>
  );
}

function SummaryItem({ label, value }: { label: string; value: string }) {
  return <View style={styles.summaryItem}><Text style={styles.summaryLabel}>{label}</Text><Text style={styles.summaryValue}>{value}</Text></View>;
}

function LogRow({ exercise }: { exercise: WorkoutExerciseResult }) {
  const summary = computeExerciseSummary(exercise);
  const details = [
    summary.actualSets != null ? `${summary.actualSets} 组` : null,
    summary.actualReps != null ? `最高 ${summary.actualReps} 次` : null,
    summary.actualWeightKg != null ? `最重 ${summary.actualWeightKg} kg` : null,
  ].filter((item) => item !== null);
  const hasSets = Array.isArray(exercise.sets) && exercise.sets.length > 0;
  return (
    <View style={[styles.row, exercise.completed && styles.rowDone]}>
      <View style={[styles.check, exercise.completed && styles.checkOn]}><Text style={[styles.checkText, exercise.completed && styles.checkTextOn]}>{exercise.completed ? '✓' : '–'}</Text></View>
      <View style={styles.rowCopy}>
        <Text style={[styles.rowName, exercise.completed && styles.rowNameDone]}>{exercise.chineseNameSnapshot}</Text>
        <Text style={styles.rowMeta}>{exercise.englishNameSnapshot}</Text>
        <View style={styles.rowDetails}>
          {details.map((detail) => <Text key={detail} style={styles.detailChip}>{detail}</Text>)}
        </View>
        {hasSets ? (
          <View style={styles.setList}>
            {exercise.sets!.map((set, index) => <SetChip key={set.id} set={set} index={index} />)}
          </View>
        ) : null}
        {exercise.note ? <Text style={styles.rowNote}>{exercise.note}</Text> : null}
      </View>
    </View>
  );
}

function SetChip({ set, index }: { set: WorkoutSet; index: number }) {
  const label = set.type === 'working' ? `第 ${index + 1} 组` : WORKOUT_SET_TYPE_LABELS[set.type];
  let detail = '';
  if (set.type === 'timed') {
    detail = set.durationSeconds != null ? `${set.durationSeconds} 秒` : '';
  } else {
    const parts = [
      set.reps != null ? `${set.reps} 次` : null,
      set.weightKg != null ? `${set.weightKg} kg` : null,
    ].filter((item) => item !== null);
    detail = parts.join(' · ');
  }
  if (!detail) detail = '未填写';
  return (
    <View style={[styles.setChip, set.type !== 'working' && styles.setChipSpecial]}>
      <Text style={[styles.setChipLabel, set.type !== 'working' && styles.setChipLabelSpecial]}>{label}</Text>
      <Text style={styles.setChipValue}>{detail}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { paddingTop: spacing.sm },
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  nav: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  navButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navTitle: { ...typography.label, color: colors.textMuted, fontSize: 13 },
  navSpace: { width: 42 },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 28, marginTop: 4 },
  intro: { ...typography.body, color: colors.textMuted, fontSize: 12, lineHeight: 18, marginTop: spacing.sm },
  time: { ...typography.body, color: colors.textDim, fontSize: 11, marginTop: spacing.sm },
  cycleBadge: { ...typography.label, color: colors.cyan, fontSize: 12, marginTop: spacing.md },
  summary: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.lg },
  summaryItem: { flex: 1, padding: spacing.lg, borderRadius: radii.md, backgroundColor: colors.signal, alignItems: 'center' },
  summaryLabel: { ...typography.label, color: '#5A4F19', fontSize: 10 },
  summaryValue: { ...typography.data, color: colors.ink, fontSize: 17, marginTop: 4 },
  list: { marginTop: spacing.lg, gap: spacing.md },
  row: { flexDirection: 'row', gap: spacing.md, padding: spacing.md, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  rowDone: { borderColor: colors.signal },
  check: { width: 30, height: 30, borderRadius: 10, borderWidth: 2, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  checkOn: { backgroundColor: colors.signal, borderColor: colors.signal },
  checkText: { ...typography.data, color: colors.textDim, fontSize: 13 },
  checkTextOn: { color: colors.ink },
  rowCopy: { flex: 1, minWidth: 0 },
  rowName: { ...typography.label, color: colors.text, fontSize: 15 },
  rowNameDone: { color: colors.text },
  rowMeta: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 2 },
  rowDetails: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm, flexWrap: 'wrap' },
  detailChip: { paddingHorizontal: spacing.sm, paddingVertical: 4, borderRadius: radii.pill, backgroundColor: colors.signalSoft, ...typography.label, color: colors.signal, fontSize: 11 },
  setList: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm, flexWrap: 'wrap' },
  setChip: { paddingHorizontal: spacing.sm, paddingVertical: 5, borderRadius: radii.md, backgroundColor: colors.surfaceMuted, minWidth: 92 },
  setChipSpecial: { backgroundColor: colors.signalSoft },
  setChipLabel: { ...typography.label, color: colors.textMuted, fontSize: 10 },
  setChipLabelSpecial: { color: colors.signal },
  setChipValue: { ...typography.body, color: colors.text, fontSize: 12, marginTop: 2 },
  rowNote: { ...typography.body, color: colors.textMuted, fontSize: 12, marginTop: spacing.sm },
});
