import { useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronRight, ClipboardCheck, History } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Screen } from '@/components/Screen';
import { PageHeader } from '@/components/PageHeader';
import { StatePanel } from '@/components/StatePanel';
import { SimpleMenuRow } from '@/components/shared/SimpleMenuRow';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { SaveWorkoutCombination } from '@/components/training/SaveWorkoutCombination';
import { RecordedWorkoutGoals } from '@/components/training/WorkoutGoalProgress';
import { WorkoutLogCorrections } from '@/components/training/WorkoutLogCorrections';
import { useWorkoutPosition } from '@/components/training/use-workout-position';
import { workoutVolumeEntry } from '@/components/training/workout-volume-entry';
import { formatWorkoutTimestamp, workoutLogRowDisplay, workoutLogTitle, workoutTimeMetrics } from '@/components/training/workout-log-display';
import { projectWorkoutGoals } from '@/services/workout-goal-service';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { formatWorkoutSetEffort } from '@/services/workout-set-effort';
import { formatWorkoutSetSides, WORKOUT_SET_SIDE_LABELS } from '@/services/workout-set-sides';
import { workoutVolumeGaps, type WorkoutVolumeGap, type WorkoutVolumeTarget } from '@/services/workout-log-revision-service';
import { completedCount, WORKOUT_SET_TYPE_LABELS } from '@/services/training-cycle-service';
import { selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutExerciseResult, WorkoutSet } from '@/types/training';

const { layout, radii, spacing, touchTargets, typography } = appearanceTokens;

export default function WorkoutLogDetailScreen() {
  const { byId: exerciseById } = useExerciseCatalog();
  const params = useLocalSearchParams<{
    id: string; referenceExercise?: string; referenceSet?: string; referenceRow?: string;
    exerciseKey?: string; setId?: string; field?: string; side?: string;
  }>();
  const router = useRouter();
  const [entry] = useState(() => workoutVolumeEntry(params));
  const [target, setTarget] = useState<WorkoutVolumeTarget | undefined>(entry ?? undefined);
  const consumed = useRef(false);
  useEffect(() => {
    if (consumed.current || entry === undefined) return;
    consumed.current = true;
    router.setParams({ exerciseKey: undefined, setId: undefined, field: undefined, side: undefined });
  }, [entry, router]);
  const { width } = useWindowDimensions();
  const { theme: { colors } } = useAppearance();
  const revisionView = useUserStore((state) => selectWorkoutLogHistory(state).byLog.get(params.id));
  const log = revisionView?.effective;
  const gaps = useMemo(() => {
    if (!log) return [];
    const items = workoutVolumeGaps([log]).items;
    if (!revisionView.duplicateLogId) return items;
    return items.map(({ target: _target, ...item }) => ({ ...item, reason: '记录标识重复，无法唯一定位更正。' }));
  }, [log, revisionView]);
  const pendingLogId = useUserStore((state) => state.pendingWorkoutSave?.logId);
  const pendingManualId = useUserStore((state) => state.pendingManualWorkoutSaveId);
  const { scrollRef, contentRef, onViewportLayout, onScroll, onAnchorLayout, registerAnchor, reveal } = useWorkoutPosition();
  const sourceIndex = Number(params.referenceExercise);
  const sourceExercise = log?.exercises[sourceIndex];
  const sourceSet = sourceExercise?.sets?.[Number(params.referenceRow)];
  const matchedSet = sourceSet?.id === params.referenceSet ? sourceSet : undefined;
  useEffect(() => {
    if (sourceExercise) reveal('reference');
  }, [sourceExercise, matchedSet, reveal]);
  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/progress');
  };

  if (entry === null || (target && target.logId !== params.id)) {
    return <Screen layout="standard"><StatePanel title="无法定位这项成绩" message="缺项标识不完整或已变化，请返回原页面重新选择。"
      actionLabel="返回" onAction={goBack} /></Screen>;
  }
  if (pendingLogId === params.id || pendingManualId === params.id) {
    return (
      <Screen layout="standard">
        {target || pendingManualId === params.id ? (
          <StatePanel title="记录待保存" message="这条记录尚未写入，请在保存完成后重新查看。" actionLabel="返回" onAction={goBack} />
        ) : (
          <StatePanel title="打卡待保存" message="继续训练以保存这条打卡记录。" actionLabel="继续保存打卡"
            onAction={() => router.navigate('/workout/active')} />
        )}
      </Screen>
    );
  }
  if (!log || !revisionView) {
    return (
      <Screen layout="standard">
        <StatePanel actionLabel="返回" message="这条训练记录可能已被清理。" onAction={goBack} title="记录不存在" />
      </Screen>
    );
  }

  const planned = log.source === 'plan';
  const title = workoutLogTitle(log);
  const original = revisionView.original;
  const doneCount = completedCount(log.exercises);
  const gutter = width <= layout.compactWidth ? spacing.lg : spacing.page;

  return (
    <Screen scroll scrollRef={scrollRef} scrollProps={{ onLayout: onViewportLayout, onScroll }} header={(
      <View style={[styles.nav, { paddingHorizontal: gutter }]}>
        <PageHeader title="训练记录" onBack={goBack} style={styles.navHeading} />
      </View>
    )}>
      <View ref={contentRef} onLayout={onAnchorLayout} collapsable={false} style={[styles.content, { paddingHorizontal: gutter }]}>
        <View style={styles.heading}>
          <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>{title}</Text>
          {planned && <Text style={[typography.body, { color: colors.textSecondary }]}>
            {log.planNameSnapshot} · 第 {log.sessionOrderSnapshot + 1} 练 · 第 {log.cycleNumber} 轮
          </Text>}
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>
            {original.source === 'manual' ? `录入于 ${formatWorkoutTimestamp(original.recordedAt)}`
              : `${original.localDate !== log.localDate ? '原始时间 · ' : ''}开始 ${formatWorkoutTimestamp(original.startedAt)} · 完成 ${formatWorkoutTimestamp(original.completedAt)}`}
          </Text>
          {planned && <RecordedWorkoutGoals log={log} goals={projectWorkoutGoals(log)} />}
        </View>

        <SurfaceGroup style={styles.summary}>
          <SummaryItem label="实做动作" value={`${doneCount} / ${log.exercises.length}`} />
          <SummaryItem label="记录日期" value={log.localDate} />
          {workoutTimeMetrics(log).map((item) => <SummaryItem key={item.label} {...item} />)}
        </SurfaceGroup>
        {log.pausedMs ? <Text style={[styles.detail, { color: colors.textSecondary }]}>训练用时已扣除暂停，包含组间休息。</Text> : null}

        <SurfaceGroup>
          <SimpleMenuRow icon={ClipboardCheck} label="查看训练总结" onPress={() => router.push({
            pathname: '/workout/summary/[id]', params: { id: log.id, from: 'log' },
          })} last />
        </SurfaceGroup>

        {log.source === 'free' && <SaveWorkoutCombination key={log.id} log={log} />}
        <WorkoutLogCorrections key={JSON.stringify([log.id, target])} view={revisionView} target={target} onTargetExit={() => {
          setTarget(undefined);
          if (target === entry) goBack();
        }} />

        <View style={styles.list}>
          {log.exercises.map((exercise, index) => {
            const originalId = planned && exercise.source?.kind === 'replacement' ? exercise.source.originalExerciseId : undefined;
            // 同次打卡若保留原动作，优先使用当时的名称快照。
            const originalSnapshot = originalId === undefined ? undefined
              : log.exercises.find((row) => row.planExerciseId === exercise.planExerciseId && row.exerciseId === originalId)?.chineseNameSnapshot;
            const originalName = originalId === undefined ? undefined : originalSnapshot?.trim() || exerciseById.get(originalId)?.chineseName || originalId;
            return (
              <LogRow key={`${exercise.exerciseInstanceId ?? exercise.planExerciseId ?? exercise.exerciseId}-${index}`}
                exercise={exercise} planned={planned} originalName={originalName}
                gaps={gaps.filter((item) => item.exerciseNumber === index + 1)} onCorrect={setTarget}
                {...(index === sourceIndex ? { source: {
                  set: matchedSet, ref: (node: View | null) => registerAnchor('reference', node), onLayout: onAnchorLayout,
                } } : {})}
                onOpenHistory={() => router.push({ pathname: '/exercise/history/[id]', params: { id: exercise.exerciseId } })} />
            );
          })}
        </View>
      </View>
    </Screen>
  );
}

function SummaryItem({ label, value }: { label: string; value: string }) {
  const { theme: { colors } } = useAppearance();
  return (
    <View style={styles.summaryItem}>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>{label}</Text>
      <Text style={[styles.summaryValue, { color: colors.textPrimary }]}>{value}</Text>
    </View>
  );
}

interface SourceAnchor {
  set: WorkoutSet | undefined;
  ref: (node: View | null) => void;
  onLayout: () => void;
}

function LogRow({ exercise, planned, originalName, onOpenHistory, source, gaps, onCorrect }: {
  exercise: WorkoutExerciseResult;
  planned: boolean;
  originalName: string | undefined;
  onOpenHistory: () => void;
  source?: SourceAnchor;
  gaps: readonly WorkoutVolumeGap[];
  onCorrect: (target: WorkoutVolumeTarget) => void;
}) {
  const { theme: { colors } } = useAppearance();
  const { recorded, details, volumeNote } = workoutLogRowDisplay(exercise, gaps);
  const name = exercise.chineseNameSnapshot.trim() || exercise.englishNameSnapshot.trim() || exercise.exerciseId;
  const status = recorded ? recorded.sets.length ? '已记录' : '仅汇总' : exercise.skipped ? '已跳过' : '未完成';
  const context = [
    exercise.englishNameSnapshot.trim() === name ? null : exercise.englishNameSnapshot,
    originalName ? '本次替换' : planned && exercise.source?.kind === 'temporary' ? '临时动作' : null,
    status,
  ].filter(Boolean).join(' · ');

  return (
    <View style={[styles.row, { backgroundColor: colors.surfaceRaised }]}>
      <View ref={source?.set ? undefined : source?.ref} onLayout={source?.onLayout} collapsable={false}>
        <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>{name}</Text>
        {source && !source.set ? <Text style={[styles.detail, { color: colors.actionPrimary }]}>参考动作</Text> : null}
      </View>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>{context}</Text>
      {originalName && <Text style={[typography.supporting, { color: colors.textSecondary }]}>原计划动作 · {originalName}</Text>}
      {details.length > 0 && (
        <Text style={[typography.supporting, { color: colors.textPrimary }]}>{details.join(' · ')}</Text>
      )}
      {volumeNote && <Text style={[styles.detail, { color: colors.textSecondary }]}>{volumeNote}</Text>}
      {recorded?.sets.length ? (
        <View style={styles.setList}>
          {recorded.sets.map((set, index) => {
            const position = exercise.sets?.length === recorded.sets.length ? index : exercise.sets?.indexOf(set) ?? index;
            return <SetChip key={`${set.id}-${index}`} set={set} index={position} name={name}
              gaps={gaps.filter((gap) => gap.kind === 'field' && gap.setNumber === position + 1)} onCorrect={onCorrect}
              {...(source?.set === set ? { source } : {})} />;
          })}
        </View>
      ) : null}
      {exercise.note ? <Text style={[typography.body, { color: colors.textSecondary }]}>{exercise.note}</Text> : null}
      <Pressable accessibilityRole="button" accessibilityLabel={`动作历史，${name}`} onPress={onOpenHistory}
        style={({ pressed }) => [styles.historyLink, { borderTopColor: colors.divider }, pressed && styles.pressed]}>
        <History color={colors.actionPrimary} size={18} accessible={false} />
        <Text style={[styles.historyLabel, { color: colors.actionPrimary }]}>动作历史</Text>
        <ChevronRight color={colors.actionPrimary} size={16} accessible={false} />
      </Pressable>
    </View>
  );
}

function SetChip({ set, index, source, name, gaps, onCorrect }: {
  set: WorkoutSet; index: number; source?: SourceAnchor; name: string;
  gaps: readonly WorkoutVolumeGap[]; onCorrect: (target: WorkoutVolumeTarget) => void;
}) {
  const { theme: { colors } } = useAppearance();
  const label = `第 ${index + 1} 组${set.type === 'working' ? '' : ' · ' + WORKOUT_SET_TYPE_LABELS[set.type]}`;
  const value = formatWorkoutSetSides(set) ?? (set.type === 'timed'
    ? set.durationSeconds != null ? `${set.durationSeconds} 秒` : ''
    : [set.weightKg != null ? `${set.weightKg} kg` : null, set.reps != null ? `${set.reps} 次` : null].filter(Boolean).join(' × '));
  return (
    <View ref={source?.ref} onLayout={source?.onLayout} collapsable={false}
      style={[styles.setChip, { backgroundColor: colors.surfaceInset }, source && { borderColor: colors.actionPrimary, borderWidth: 1 }]}>
      <Text style={[typography.supporting, { color: source ? colors.actionPrimary : colors.textSecondary }]}>{source ? '参考组 · ' : ''}{label}</Text>
      <Text style={[styles.detail, { color: colors.textPrimary }]}>{value || '未填写'}</Text>
      {gaps.map(({ key, field, side, target, reason }) => {
        const missing = `${side ? WORKOUT_SET_SIDE_LABELS[side] : ''}${field === 'reps' ? '次数' : '重量'}未记`;
        return target ? (
          <Pressable key={key} accessibilityRole="button" accessibilityLabel={`${name}，${label}，${missing}，更正`}
            onPress={() => onCorrect(target)} style={({ pressed }) => [styles.gapLink, pressed && styles.pressed]}>
            <Text style={[styles.detail, { color: colors.actionPrimary }]}>{missing} · 更正</Text>
            <ChevronRight size={15} color={colors.actionPrimary} accessible={false} />
          </Pressable>
        ) : <Text key={key} style={[styles.detail, { color: colors.textSecondary }]}>{[missing, reason].filter(Boolean).join(' · ')}</Text>;
      })}
      {set.effort ? <Text style={[styles.detail, { color: colors.textSecondary }]}>{formatWorkoutSetEffort(set.effort)}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { width: '100%', maxWidth: layout.contentWidth, alignSelf: 'center', paddingTop: spacing.lg, gap: spacing.lg },
  nav: { width: '100%', maxWidth: layout.contentWidth, alignSelf: 'center' },
  navHeading: { marginBottom: 0 },
  heading: { gap: spacing.xs },
  detail: { ...typography.supporting, flexShrink: 1 },
  summary: { flexDirection: 'row', flexWrap: 'wrap', padding: spacing.lg, gap: spacing.md },
  summaryItem: { flexGrow: 1, flexBasis: 84, minWidth: 0, gap: spacing.xs },
  summaryValue: { ...typography.body, fontWeight: '600', fontVariant: typography.metric.fontVariant },
  list: { gap: spacing.md },
  row: { padding: spacing.md, borderRadius: radii.panel, gap: spacing.xs },
  setList: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginVertical: spacing.xs },
  setChip: { maxWidth: '100%', borderRadius: radii.small, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, gap: spacing.xs },
  gapLink: { minHeight: touchTargets.minimum, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  historyLink: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: touchTargets.minimum,
    borderTopWidth: StyleSheet.hairlineWidth, marginTop: spacing.xs, paddingVertical: spacing.xs },
  historyLabel: { ...typography.body, flex: 1, minWidth: 0 },
  pressed: { opacity: 0.76 },
});
