import { ChevronDown, ChevronUp } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { PlanAction, PlanFeedback } from '@/components/plans/PlanPage';
import { exerciseCatalog } from '@/services/custom-exercise-service';
import type { WorkoutLogHistory } from '@/services/workout-log-revision-service';
import {
  assessWorkoutTrialHistory, captureWorkoutTrialHistory, workoutTrialHistoryBelongsTo, workoutTrialHistoryKey, workoutTrialHistoryLimit,
  type WorkoutTrialHistoryEntry,
} from '@/services/workout-trial-history-service';
import type { WorkoutTrial, WorkoutTrialResult } from '@/services/workout-trial-service';
import { selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import { useWorkoutTrialHistoryStore, WORKOUT_TRIAL_HISTORY_STORAGE_KEY } from '@/stores/workout-trial-history-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import { WorkoutRecordLink } from './WorkoutReferenceLink';
import { trialValues } from './use-workout-trial';

const { spacing, typography, touchTargets, radii } = appearanceTokens;
const notice = '仅在本机保留约定目标和两组记录的链接，不随备份、同步或 AI 请求发送。';

function useTrialHistoryLoad(manage = false) {
  const status = useWorkoutTrialHistoryStore((state) => state.status);
  const load = useWorkoutTrialHistoryStore((state) => state.load);
  useEffect(() => {
    if (status === 'idle') void load();
  }, [load, status]);
  useEffect(() => {
    if (!manage || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const refresh = (event: StorageEvent) => {
      if (event.key === WORKOUT_TRIAL_HISTORY_STORAGE_KEY || event.key === null) void load();
    };
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, [load, manage]);
}

export function WorkoutTrialHistorySave({ trial, result, disabled }: { trial: WorkoutTrial; result: WorkoutTrialResult; disabled: boolean }) {
  const { theme: { colors } } = useAppearance();
  const { status, entries, saving, save, load, error } = useWorkoutTrialHistoryStore();
  const [message, setMessage] = useState('');
  useTrialHistoryLoad();
  const already = entries.some((item) => item.result.logId === result.logId && item.result.setId === result.setId);
  const full = entries.length >= workoutTrialHistoryLimit;
  const preserve = async () => {
    setMessage('');
    const outcome = await save(() => {
      const state = useUserStore.getState();
      if (state.workoutTrial !== trial || state.pendingWorkoutTrial || state.workoutTrialReadError || state.browserStorageConflict) return;
      const history = selectWorkoutLogHistory(state);
      if (history.byLog.get(result.logId)?.headId !== result.headId) return;
      const entry = captureWorkoutTrialHistory({
        history, plans: state.plans, activePlanId: state.activePlanId, activeWorkout: state.activeWorkout,
        catalog: exerciseCatalog(state.customExercises), now: new Date().toISOString(),
      }, trial);
      if (entry?.result.logId === result.logId && entry.result.setId === result.setId) return entry;
    });
    if (outcome.status === 'blocked') setMessage(outcome.message);
  };
  const muted = [typography.supporting, { color: colors.textSecondary }];
  return (
    <View style={styles.group}>
      {already ? <Text accessibilityLiveRegion="polite" style={muted}>已留存 · 可在「训练工具」查看或清理</Text> : <>
        <Text style={muted}>{notice}</Text>
        {status === 'error' ? <PlanAction disabled={saving} onPress={() => { setMessage(''); void load(); }}>重试读取留存</PlanAction>
          : <PlanAction disabled={disabled || status !== 'ready' || saving || full} onPress={() => void preserve()}>留存这次尝试</PlanAction>}
        {full && <Text style={muted}>最多留存 {workoutTrialHistoryLimit} 次，可先在「训练工具」清理。</Text>}
        {message || (status === 'error' && error) ? <PlanFeedback error message={message || error || ''} /> : null}
      </>}
    </View>
  );
}

function RetainedAttempt({ entry, history }: { entry: WorkoutTrialHistoryEntry; history: WorkoutLogHistory }) {
  const { theme: { colors } } = useAppearance();
  const { source, result, orderIssue, ready } = assessWorkoutTrialHistory(history, entry);
  const muted = [typography.supporting, { color: colors.textSecondary }];
  return (
    <View style={styles.group}>
      <Text style={[styles.action, { color: colors.textPrimary }]}>
        {source.label || result.label || '已留存尝试'} · 约定 {trialValues(entry.target)}
      </Text>
      {!ready && <Text style={muted}>待核对{orderIssue ? ' · ' + orderIssue : ''}</Text>}
      {source.values && <Text style={muted}>来源组 · {trialValues(source.values)}</Text>}
      {source.issue && <Text style={muted}>来源 · {source.issue}</Text>}
      {source.logId && <WorkoutRecordLink title={['查看来源记录', source.date].filter(Boolean).join(' · ')} logId={source.logId} source={source.position} />}
      {result.values && <Text style={[styles.action, { color: colors.textPrimary }]}>本次实做 · {trialValues(result.values)}</Text>}
      {result.issue && <Text style={muted}>实做 · {result.issue}</Text>}
      {result.logId && <WorkoutRecordLink title={['查看实做记录', result.date].filter(Boolean).join(' · ')} logId={result.logId} source={result.position} />}
    </View>
  );
}

export function WorkoutTrialHistory({ logId }: { logId?: string | undefined }) {
  const { theme: { colors } } = useAppearance();
  const { entries, status, saving, error, load, remove, clear } = useWorkoutTrialHistoryStore();
  const history = useUserStore(selectWorkoutLogHistory);
  const [expanded, setExpanded] = useState(false);
  const [confirming, setConfirming] = useState<WorkoutTrialHistoryEntry | readonly WorkoutTrialHistoryEntry[]>();
  const [message, setMessage] = useState('');
  useTrialHistoryLoad(logId === undefined);
  const visible = logId ? entries.filter((entry) => workoutTrialHistoryBelongsTo(history, entry, logId)) : entries;
  if (logId && (status !== 'ready' || !visible.length)) return null;

  const confirm = async (entry?: WorkoutTrialHistoryEntry) => {
    const outcome = entry ? await remove(entry) : await clear(entries);
    if (outcome.status === 'blocked') setMessage(outcome.message);
    else { setMessage(''); setConfirming(undefined); }
  };
  const muted = [typography.supporting, { color: colors.textSecondary }];
  const Icon = expanded ? ChevronUp : ChevronDown;
  const toggle = () => { setExpanded(!expanded); setConfirming(undefined); setMessage(''); };
  const manage = !logId && status === 'ready';
  return (
    <View style={logId ? [styles.panel, { backgroundColor: colors.surfaceRaised }] : undefined}>
      <Pressable accessibilityRole="button" aria-expanded={expanded} accessibilityState={{ expanded }} onPress={toggle} style={styles.row}>
        <Text style={[styles.title, styles.action, { color: colors.actionPrimary }]}>
          留存的尝试{status === 'ready' && visible.length ? ' · ' + visible.length + ' 次' : ''}
        </Text>
        <Icon size={16} color={colors.actionPrimary} accessible={false} />
      </Pressable>
      {expanded && <View style={styles.group}>
        {!logId && <Text style={muted}>{notice}</Text>}
        {status === 'loading' && <Text accessibilityLiveRegion="polite" style={muted}>正在读取本机留存…</Text>}
        {(message || error) && <PlanFeedback error message={message || error || ''} />}
        {status === 'error' && <PlanAction disabled={saving} onPress={() => { setMessage(''); setConfirming(undefined); void load(); }}>重新读取</PlanAction>}
        {status === 'ready' && !visible.length && <Text style={muted}>打卡后，可从约定结果留存本次确认组。最多 {workoutTrialHistoryLimit} 次。</Text>}
        {visible.map((entry) => (
          <View key={workoutTrialHistoryKey(entry)} style={[styles.group, styles.entry, { borderTopColor: colors.controlBorder }]}>
            <RetainedAttempt entry={entry} history={history} />
            {manage && (confirming === entry ? <View style={styles.group}>
              <Text style={muted}>清除这次的本机留存？两场训练记录都保留。</Text>
              <PlanAction disabled={saving} onPress={() => { setMessage(''); setConfirming(undefined); }}>取消</PlanAction>
              <PlanAction disabled={saving} tone="danger" onPress={() => void confirm(entry)}>确认清除这次留存</PlanAction>
            </View> : <PlanAction disabled={saving} onPress={() => { setMessage(''); setConfirming(entry); }}>清除这次留存</PlanAction>)}
          </View>
        ))}
        {manage && visible.length > 1 && (confirming === entries ? <View style={styles.group}>
          <Text style={muted}>清除全部本机留存？所有训练记录都保留。</Text>
          <PlanAction disabled={saving} onPress={() => { setMessage(''); setConfirming(undefined); }}>取消</PlanAction>
          <PlanAction disabled={saving} tone="danger" onPress={() => void confirm()}>确认清除全部留存</PlanAction>
        </View> : <PlanAction disabled={saving} onPress={() => { setMessage(''); setConfirming(entries); }}>清除全部留存</PlanAction>)}
      </View>}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: touchTargets.minimum, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  action: { ...typography.supporting, fontWeight: '600' },
  title: { flex: 1 },
  group: { gap: spacing.sm },
  panel: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radii.control },
  entry: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.md },
});
