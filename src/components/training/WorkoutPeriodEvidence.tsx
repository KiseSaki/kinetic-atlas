import { ChevronDown, ChevronRight } from 'lucide-react-native';
import { useState, type PropsWithChildren } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { WorkoutLogHistory } from '@/services/workout-log-revision-service';
import type { WorkoutPeriodFact } from '@/services/workout-period-service';
import { WORKOUT_SET_SIDE_LABELS } from '@/services/workout-set-sides';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import { workoutLogTitle } from './workout-log-display';
import { locateWorkoutPeriodSource } from './workout-period-source-location';
import { WorkoutRecordLink } from './WorkoutReferenceLink';

const { spacing, touchTargets, typography } = appearanceTokens;
const sourcePageSize = 5;
const sourceClock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
type Source = WorkoutPeriodFact['sources'][number];
type LogIndex = WorkoutLogHistory['byLog'];

export function PeriodDisclosure({ label, children }: PropsWithChildren<{ label: string }>) {
  const { theme: { colors } } = useAppearance();
  const [open, setOpen] = useState(false);
  const Icon = open ? ChevronDown : ChevronRight;
  return <View style={styles.group}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} aria-expanded={open}
      onPress={() => setOpen(!open)} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
      <Text style={[styles.actionText, { color: colors.actionPrimary }]}>{label}</Text>
      <Icon size={16} color={colors.actionPrimary} accessible={false} />
    </Pressable>
    {open && children}
  </View>;
}

function periodSourceKey({ logId, exerciseInstanceId, exerciseId, setId, side }: Source) {
  return JSON.stringify([logId, exerciseInstanceId, exerciseId, setId, side]);
}

/** 原日志或逐组位置失效后，保留提示，避免导航到另一组或另一条更正分支。 */
function PeriodSourceLink({ source, byLog }: { source: Source; byLog: LogIndex }) {
  const { theme: { colors } } = useAppearance();
  const located = locateWorkoutPeriodSource(source, byLog.get(source.logId));
  if (located.status === 'unavailable') return <Text style={[typography.supporting, { color: colors.textSecondary }]}>
    {source.localDate} · {located.reason}
  </Text>;

  const { log, row, position } = located;
  const time = log.source === 'manual' ? undefined : new Date(log.completedAt);
  const title = [source.localDate, time && Number.isFinite(time.getTime()) ? sourceClock.format(time) : '', workoutLogTitle(log),
    row && position ? `第 ${position.exerciseNumber} 项 ${row.chineseNameSnapshot.trim() || row.exerciseId}` : '',
    position?.setNumber ? `第 ${position.setNumber} 组` : '', source.side ? WORKOUT_SET_SIDE_LABELS[source.side] : '',
  ].filter(Boolean).join(' · ');
  return <WorkoutRecordLink title={title} logId={log.id} source={position} />;
}

function SourceRows({ sources, byLog }: { sources: readonly Source[]; byLog: LogIndex }) {
  const { theme: { colors } } = useAppearance();
  const [limit, setLimit] = useState(sourcePageSize);
  return <View style={styles.group}>
    {sources.slice(0, limit).map((source) => <PeriodSourceLink key={periodSourceKey(source)} source={source} byLog={byLog} />)}
    {sources.length > limit && <Pressable accessibilityRole="button" onPress={() => setLimit(limit + sourcePageSize)} style={styles.action}>
      <Text style={[styles.actionText, { color: colors.actionPrimary }]}>显示更多来源（还有 {sources.length - limit} 条）</Text>
    </Pressable>}
  </View>;
}

export function WorkoutPeriodSources({ sources, byLog }: { sources: readonly Source[]; byLog: LogIndex }) {
  if (!sources.length) return null;
  const entries = [...new Map(sources.map((item) => [periodSourceKey(item), item])).values()];
  return entries.length === 1 ? <PeriodSourceLink source={entries[0]!} byLog={byLog} />
    : <PeriodDisclosure label={`查看 ${entries.length} 条记录来源`}><SourceRows sources={entries} byLog={byLog} /></PeriodDisclosure>;
}

export function WorkoutPeriodFactRows({ facts, byLog }: { facts: readonly WorkoutPeriodFact[]; byLog: LogIndex }) {
  const { theme: { colors } } = useAppearance();
  return facts.map((fact) => <View key={fact.id} style={[styles.fact, { borderColor: colors.divider }]}>
    <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}>{fact.title}</Text>
    <Text style={[typography.supporting, { color: colors.textSecondary }]}>{fact.detail}</Text>
    <WorkoutPeriodSources sources={fact.sources} byLog={byLog} />
  </View>);
}

const styles = StyleSheet.create({
  group: { gap: spacing.xs },
  fact: { gap: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: spacing.sm },
  action: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', maxWidth: '100%', gap: spacing.xs, minHeight: touchTargets.minimum, paddingVertical: spacing.xs },
  actionText: { ...typography.supporting, fontWeight: '600', flexShrink: 1 },
  pressed: { opacity: 0.72 },
});
