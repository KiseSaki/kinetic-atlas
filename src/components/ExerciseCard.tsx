import { Heart, Plus, Scale } from 'lucide-react-native';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Chip } from './Chip';
import { exerciseTargetLabel } from './exercise-catalog-labels';
import { ExerciseImage } from './ExerciseImage';
import { HighlightedText } from './HighlightedText';
import { isCustomExerciseItem } from '@/services/custom-exercise-service';
import { useUserStore } from '@/stores/user-store';
import { useScreenTheme } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { CatalogExercise } from '@/types/exercise';
import { difficultyLabels, equipmentLabel, exerciseTypeLabels } from '@/utils/labels';

const { radii, spacing, typography } = appearanceTokens;

interface ExerciseCardProps {
  exercise: CatalogExercise;
  query?: string | undefined;
  compact?: boolean;
  score?: number;
  reason?: string | undefined;
}

export function ExerciseCard({ exercise, query, compact = false, score, reason }: ExerciseCardProps) {
  const router = useRouter();
  const { colors } = useScreenTheme();
  const accent = colors.actionPrimary;
  const favorites = useUserStore((state) => state.favorites);
  const compareIds = useUserStore((state) => state.compareIds);
  const toggleFavorite = useUserStore((state) => state.toggleFavorite);
  const toggleCompare = useUserStore((state) => state.toggleCompare);
  const isFavorite = favorites.includes(exercise.id);
  const inCompare = compareIds.includes(exercise.id);
  const custom = isCustomExerciseItem(exercise);

  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(`/exercise/${exercise.id}`)}
      style={({ pressed }) => [
        styles.card, compact && styles.cardCompact,
        { backgroundColor: colors.surfaceRaised },
        pressed && styles.pressed,
      ]}
    >
      <ExerciseImage
        containerStyle={[styles.imageWrap, compact ? styles.imageWrapCompact : undefined]}
        exercise={exercise}
      />
      <View style={styles.content}>
        <View style={styles.titleRow}>
          <View style={styles.titleCopy}>
            <HighlightedText numberOfLines={2} query={query} style={[styles.title, { color: colors.textPrimary }]} value={exercise.chineseName} />
            {exercise.name ? <HighlightedText numberOfLines={2} query={query} style={[typography.label, { color: colors.textSecondary }]} value={exercise.name} /> : null}
          </View>
          {typeof score === 'number' ? (
            <View style={styles.score}>
              <Text style={[typography.metric, { color: accent }]}>{score}</Text>
              <Text style={[typography.label, { color: colors.textTertiary }]}>适配分</Text>
            </View>
          ) : (
            <Pressable
              accessibilityLabel={isFavorite ? '取消收藏' : '收藏动作'}
              accessibilityRole="button"
              accessibilityState={{ selected: isFavorite }}
              onPress={(event) => {
                event.stopPropagation();
                toggleFavorite(exercise.id);
              }}
              style={styles.iconButton}
            >
              <Heart color={isFavorite ? accent : colors.textSecondary} fill={isFavorite ? accent : 'none'} size={19} />
            </Pressable>
          )}
        </View>
        <View style={styles.primaryMeta}>
          <Text style={[typography.label, { color: accent }]}>{exerciseTargetLabel(exercise)}</Text>
          <Text style={{ color: colors.textTertiary }}>·</Text>
          <Text style={[typography.label, { color: colors.textSecondary }]}>{equipmentLabel(exercise.equipment)}</Text>
        </View>
        {reason ? <Text numberOfLines={2} style={[styles.reason, { color: colors.textSecondary }]}>{reason}</Text> : null}
        {!compact ? (
          <View style={styles.footer}>
            <View style={styles.chips}>
              <Chip label={custom ? exercise.archivedAt ? '已归档' : '自定义' : difficultyLabels[exercise.difficulty]} />
              <Chip label={exerciseTypeLabels[exercise.exerciseType]} tone="cyan" />
            </View>
            <Pressable
              accessibilityLabel={inCompare ? '移出比较' : '加入比较'}
              accessibilityRole="button"
              accessibilityState={{ selected: inCompare }}
              onPress={(event) => {
                event.stopPropagation();
                toggleCompare(exercise.id);
              }}
              style={[
                styles.compare, { backgroundColor: inCompare ? colors.actionPrimary : colors.surfaceInset },
              ]}
            >
              {inCompare
                ? <Scale color={colors.onActionPrimary} size={15} />
                : <Plus color={colors.textSecondary} size={15} />}
              <Text style={[typography.label, { color: inCompare ? colors.onActionPrimary : colors.textSecondary }]}>{inCompare ? '已加入' : '比较'}</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', gap: spacing.md, padding: spacing.sm, borderRadius: radii.panel },
  cardCompact: { minHeight: 128 },
  pressed: { opacity: 0.76, transform: [{ scale: 0.995 }] },
  imageWrap: { width: '34%', maxWidth: 110, minWidth: 64, height: 126, borderRadius: radii.control, alignSelf: 'flex-start' },
  imageWrapCompact: { width: 104, height: 108 },
  content: { flex: 1, minWidth: 0, paddingVertical: spacing.xs, paddingRight: spacing.xs },
  titleRow: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
  titleCopy: { flex: 1, minWidth: 0 },
  title: { ...typography.body, fontWeight: '600' },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  primaryMeta: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center', marginTop: spacing.sm },
  reason: { ...typography.supporting, marginTop: spacing.sm },
  footer: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto', paddingTop: spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  compare: { flexDirection: 'row', gap: spacing.xs, alignItems: 'center', paddingHorizontal: spacing.sm, minHeight: 44, borderRadius: radii.control },
  score: { alignItems: 'flex-end' },
});
