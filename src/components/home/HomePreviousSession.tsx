import { StyleSheet, Text, View } from 'react-native';
import { WorkoutTrialEditor } from '@/components/training/WorkoutTrialEditor';
import { WorkoutRecordLink } from '@/components/training/WorkoutReferenceLink';
import { WorkoutVolumeDetails } from '@/components/training/WorkoutVolumeDetails';
import type { HomeSessionReview, WorkoutRowComparison } from '@/services/home-session-service';
import { workoutVolumeGaps } from '@/services/workout-log-revision-service';
import { selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { radii, spacing, typography } = appearanceTokens;

export function HomePreviousSession({ review }: { review: HomeSessionReview }) {
  const { theme: { colors } } = useAppearance();
  const { byLog, logs } = useUserStore(selectWorkoutLogHistory);
  const previous = byLog.get(review.logId)?.effective;
  const name = previous?.source === 'plan' && previous.sessionNameSnapshot.trim() || '同一单元';
  const gaps = workoutVolumeGaps(previous && review.canOpenLog ? [previous] : [], logs);
  const grouped = new Map<string, WorkoutRowComparison[]>();
  for (const item of review.comparisons) {
    const list = grouped.get(item.logId) ?? [];
    list.push(item);
    grouped.set(item.logId, list);
  }
  const same = grouped.get(review.logId);
  grouped.delete(review.logId);
  const names = (rows: WorkoutRowComparison[]) => [...new Set(rows.map((item) => item.name))].join('、');
  const title = [review.localDate, same && '可对照' + names(same)].filter(Boolean).join(' · ');
  const muted = [typography.supporting, { color: colors.textSecondary }];
  const values = (items: WorkoutRowComparison[]) => items.map((item) => (
    <Text key={item.planExerciseId} style={muted}>{item.name} · 第 {item.setNumber} 组 · {item.value}</Text>
  ));
  return (
    <View style={[styles.details, { backgroundColor: colors.surfaceRaised }]}>
      <Text accessibilityRole="header" style={[styles.heading, { color: colors.textPrimary }]}>{review.headline}</Text>
      {review.arrangement && <Text style={muted}>{review.arrangement}</Text>}
      <WorkoutVolumeDetails title="上次" gaps={gaps} anchorLabel={review.headline}>
        {previous && review.canOpenLog ? <WorkoutRecordLink title={title} logId={review.logId} source={same?.[0]} />
          : <Text style={muted}>{name} · {title} · 无法唯一定位</Text>}
        {review.details.map((detail, index) => <Text key={index} style={muted}>{detail}</Text>)}
        {same && values(same)}
      </WorkoutVolumeDetails>
      {[...grouped].map(([id, rows]) => (
        <View key={id}>
          <WorkoutRecordLink title={'最近可对照的' + names(rows) + ' · ' + rows[0]!.localDate} logId={id} source={rows[0]} />
          {values(rows)}
        </View>
      ))}
      {!review.comparisons.length && <Text style={muted}>暂无同条件记录</Text>}
      {review.canOpenLog && <WorkoutTrialEditor logId={review.logId} />}
    </View>
  );
}

const styles = StyleSheet.create({
  heading: { ...typography.supporting, fontWeight: '600' },
  details: { borderRadius: radii.control, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: spacing.xs },
});
