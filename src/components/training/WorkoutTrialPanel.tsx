import { ChevronDown, ChevronUp } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { PlanAction, PlanFeedback } from '@/components/plans/PlanPage';
import type { WorkoutTrial } from '@/services/workout-trial-service';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import { WorkoutRecordLink } from './WorkoutReferenceLink';
import { WorkoutTrialHistory, WorkoutTrialHistorySave } from './WorkoutTrialHistory';
import { useWorkoutReferenceTime } from './use-workout-reference-time';
import { trialSourceLabel, trialValues, useWorkoutTrial } from './use-workout-trial';

const { spacing, typography, touchTargets, radii } = appearanceTokens;
export const trialStorageNotice = '同一时间只设一份约定，仅存本机，不随备份、同步或 AI 请求发送。';

export function WorkoutTrialClear({ trial, done = false, disabled = false }: {
  trial: WorkoutTrial;
  done?: boolean;
  disabled?: boolean;
}) {
  const { theme: { colors } } = useAppearance();
  const [confirming, setConfirming] = useState<WorkoutTrial>();
  const [error, setError] = useState('');
  const busy = useUserStore((state) => state.pendingWorkoutTrial) || disabled;
  const clear = async () => {
    const store = useUserStore.getState();
    if (trial !== confirming || store.pendingWorkoutTrial) return;
    const result = await store.clearWorkoutTrial(trial);
    if (result.status === 'blocked') setError(result.message);
  };
  if (confirming !== trial) return (
    <Pressable accessibilityRole="button" disabled={busy} accessibilityState={{ disabled: busy }}
      onPress={() => { setError(''); setConfirming(trial); }} style={styles.link}>
      <Text style={[styles.action, { color: busy ? colors.textDisabled : colors.actionPrimary }]}>{done ? '结束约定' : '取消约定'}</Text>
    </Pressable>
  );
  return (
    <View style={styles.group}>
      <Text style={[typography.supporting, { color: colors.textPrimary }]}>清除这份约定？已填的组、训练记录和计划都保留。</Text>
      {error ? <PlanFeedback error message={error} /> : null}
      <PlanAction disabled={busy} onPress={() => setConfirming(undefined)}>保留约定</PlanAction>
      <PlanAction disabled={busy} tone="danger" onPress={() => void clear()}>{done ? '确认结束约定' : '确认取消约定'}</PlanAction>
    </View>
  );
}

interface PanelProps {
  planId?: string;
  sessionId?: string;
  logId?: string;
  compact?: boolean;
}

/** 首页只挂到所看的单元。训练中心也能处理来源已经丢失的本机约定。 */
export function WorkoutTrialPanel(props: PanelProps) {
  const trial = useUserStore((state) => state.workoutTrial);
  const error = useUserStore((state) => state.workoutTrialReadError);
  if (props.planId && (props.planId !== trial?.source.planId || props.sessionId !== trial?.source.planSessionId)) return null;
  return <>
    {error && !props.planId && !props.logId && <PlanFeedback error message={error} />}
    {!error && trial && <CurrentTrial {...props} />}
    {!props.planId && <WorkoutTrialHistory logId={props.logId} />}
  </>;
}

function CurrentTrial({ logId, compact }: PanelProps) {
  const { theme: { colors } } = useAppearance();
  const { now } = useWorkoutReferenceTime();
  const { trial, assessment, context, pending } = useWorkoutTrial(now);
  const [expanded, setExpanded] = useState(!compact);
  if (!trial || !assessment) return null;
  const { status, result, sourcePosition } = assessment;
  const { target, source } = trial;
  // 未记全的组仍可回到本次记录核对，其他同单元的历史不挂上这份结果。
  const related = trial.adoption ? context.history.logs.filter((log) => log.sourceDraftId === trial.adoption?.draftId) : [];
  const actual = related.length === 1 && !context.history.byLog.get(related[0]!.id)?.duplicateLogId ? related[0] : undefined;
  if (logId && logId !== source.logId && logId !== actual?.id) return null;
  const label = trialSourceLabel(context, trial);
  const heading = result ? '约定结果' : status === 'review' ? '约定待核对' : status === 'unused' || status === 'skipped' ? '本次未使用约定' : '下次约定';
  const Icon = expanded ? ChevronUp : ChevronDown;
  const muted = [typography.supporting, { color: colors.textSecondary }];
  return (
    <View style={compact ? undefined : [styles.panel, { backgroundColor: colors.surfaceRaised }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={[heading, label, trialValues(target)].join('，')}
        aria-expanded={expanded} accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
        <Text style={[styles.action, styles.fill, { color: colors.actionPrimary }]}>
          {expanded ? heading : heading + ' · ' + label + ' · ' + trialValues(target)}
        </Text>
        <Icon size={16} color={colors.actionPrimary} accessible={false} />
      </Pressable>
      {expanded && <View style={styles.group}>
        <Text style={[typography.body, { color: colors.textPrimary }]}>{label}</Text>
        <Text accessibilityLiveRegion="polite" style={[styles.action, { color: colors.textPrimary }]}>
          约定 {trialValues(target)}{result ? ' · 实做 ' + trialValues(result) : ''}
        </Text>
        <Text style={muted}>{assessment.message}</Text>
        <Text style={muted}>约定时原组 · {source.localDate} · {trialValues(source)}</Text>
        {sourcePosition && <WorkoutRecordLink title="查看原场次" logId={sourcePosition.logId} source={sourcePosition} />}
        {result && <WorkoutRecordLink title={'查看本次实做 · ' + result.localDate} logId={result.logId} source={result} />}
        {!result && actual && <WorkoutRecordLink title={'查看本次记录 · ' + actual.localDate} logId={actual.id} />}
        {result ? <WorkoutTrialHistorySave trial={trial} result={result} disabled={pending} />
          : <Text style={muted}>{trialStorageNotice}</Text>}
        <WorkoutTrialClear trial={trial} done={!!result || status === 'unused'} />
      </View>}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: touchTargets.minimum, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xs },
  link: { minHeight: touchTargets.minimum, justifyContent: 'center', alignItems: 'flex-start' },
  action: { ...typography.supporting, fontWeight: '600' },
  group: { gap: spacing.sm },
  panel: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radii.control },
  fill: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.72 },
});
