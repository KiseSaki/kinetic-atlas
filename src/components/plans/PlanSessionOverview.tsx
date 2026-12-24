import { useRouter } from 'expo-router';
import { ChevronDown, ChevronRight } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ExerciseImage } from '@/components/ExerciseImage';
import { exerciseTargetLabel } from '@/components/exercise-catalog-labels';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { DEFAULT_REST_TARGET_SECONDS } from '@/services/training-cycle-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { ExercisePrescription, PlanSession } from '@/types/training';
import { PlanSupersetSummary } from './PlanSupersetEditor';

const { radii, spacing, touchTargets, typography } = appearanceTokens;

function prescriptionLabel({ sets, repMin, repMax, durationSeconds, restSeconds }: ExercisePrescription): string {
  const labels = [`${sets} 组`];
  if (durationSeconds !== undefined) labels.push(`每组 ${durationSeconds} 秒`);
  else if (repMin !== undefined && repMax !== undefined && repMin !== repMax) labels.push(`${repMin}–${repMax} 次`);
  else if (repMin !== undefined || repMax !== undefined) labels.push(`${repMin ?? repMax} 次`);
  const rest = restSeconds ?? DEFAULT_REST_TARGET_SECONDS;
  labels.push(rest === 0 ? '无组间休息' : `休息 ${rest} 秒`);
  return labels.join(' · ');
}

export function PlanSessionOverview({ sessions, nextIndex, visibleSessionIds }: {
  sessions: PlanSession[];
  nextIndex?: number;
  visibleSessionIds?: readonly string[];
}) {
  const router = useRouter();
  const { byId: exerciseById } = useExerciseCatalog();
  const { theme: { colors } } = useAppearance();
  const [expandedId, setExpandedId] = useState(() => (
    visibleSessionIds ? sessions.find(({ id }) => visibleSessionIds.includes(id)) : sessions[nextIndex ?? 0]
  )?.id ?? null);
  return (
    <SurfaceGroup>
      {sessions.map((session, index) => ({ session, index }))
        .filter(({ session }) => !visibleSessionIds || visibleSessionIds.includes(session.id))
        .map(({ session, index }, visibleIndex) => {
          const orderLabel = `第 ${index + 1} 练`;
          const name = session.name.trim() || orderLabel;
          const expanded = expandedId === session.id;
          const metadata = name === orderLabel ? [] : [orderLabel];
          metadata.push(`${session.exercises.length} 个动作`);
          if (index === nextIndex) metadata.push('下一练');
          if (session.isDeload) metadata.push('减量');
          return (
            <View key={session.id} style={[styles.session, visibleIndex > 0 && styles.divided, { borderColor: colors.divider }]}>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded }} aria-expanded={expanded} onPress={() => setExpandedId(expanded ? null : session.id)}
                style={({ pressed }) => [styles.header, pressed && styles.pressed]}>
                <View style={styles.copy}>
                  <Text style={[styles.title, { color: colors.textPrimary }]}>{name}</Text>
                  <Text style={[styles.meta, { color: colors.textSecondary }]}>{metadata.join(' · ')}</Text>
                </View>
                {expanded ? <ChevronDown size={18} color={colors.textSecondary} /> : <ChevronRight size={18} color={colors.textSecondary} />}
              </Pressable>
              {expanded ? session.supersets?.map((group, index) => (
                <View key={JSON.stringify(group.exerciseIds)} style={[styles.exercise, { borderColor: colors.divider }]}>
                  <PlanSupersetSummary index={index} restSeconds={group.restSeconds} names={group.exerciseIds.map((id) => {
                    const item = session.exercises.find((exercise) => exercise.id === id);
                    return (item && exerciseById.get(item.exerciseId)?.chineseName) || item?.exerciseId || id;
                  })} />
                </View>
              )) : null}
              {expanded ? session.exercises.map(({ id, exerciseId, prescription }) => {
                const exercise = exerciseById.get(exerciseId);
                const label = exercise ? [exerciseTargetLabel(exercise), 'source' in exercise && exercise.archivedAt ? '已归档' : ''].filter(Boolean).join(' · ') : null;
                const details = <View style={styles.copy}>
                  <Text style={[styles.title, { color: colors.textPrimary }]}>{exercise?.chineseName || `动作 ${exerciseId}`}</Text>
                  <Text style={[styles.meta, { color: colors.textSecondary }]}>{prescriptionLabel(prescription)}</Text>
                  {label ? <Text style={[styles.meta, { color: colors.textSecondary }]}>{label}</Text> : null}
                </View>;
                return (
                  exercise ? (
                    <Pressable key={id} accessibilityRole="button" onPress={() => router.push({ pathname: '/exercise/[id]', params: { id: exerciseId } })}
                      style={({ pressed }) => [styles.exercise, { borderColor: colors.divider }, pressed && styles.pressed]}>
                      <ExerciseImage exercise={exercise} containerStyle={styles.image} fallbackIconSize={19} />
                      {details}
                      <ChevronRight size={16} color={colors.textSecondary} />
                    </Pressable>
                  ) : <View key={id} style={[styles.exercise, { borderColor: colors.divider }]}>{details}</View>
                );
              }) : null}
            </View>
          );
        })}
    </SurfaceGroup>
  );
}

const styles = StyleSheet.create({
  session: { paddingHorizontal: spacing.lg },
  divided: { borderTopWidth: StyleSheet.hairlineWidth },
  header: { flexDirection: 'row', minHeight: touchTargets.android, alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm },
  copy: { flex: 1, minWidth: 0 },
  title: { ...typography.body, fontWeight: '600' },
  meta: typography.supporting,
  exercise: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: spacing.sm },
  image: { width: 48, height: 48, borderRadius: radii.small },
  pressed: { opacity: 0.72 },
});
