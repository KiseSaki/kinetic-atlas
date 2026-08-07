import { Heart, Plus, Scale } from 'lucide-react-native';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Chip } from './Chip';
import { ExerciseImage } from './ExerciseImage';
import { HighlightedText } from './HighlightedText';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import type { NormalizedExercise } from '@/types/exercise';
import { difficultyLabels, equipmentLabel, exerciseTypeLabels, targetLabel } from '@/utils/labels';

interface ExerciseCardProps {
  exercise: NormalizedExercise;
  query?: string | undefined;
  compact?: boolean;
  score?: number;
  reason?: string | undefined;
}

export function ExerciseCard({ exercise, query, compact = false, score, reason }: ExerciseCardProps) {
  const router = useRouter();
  const favorites = useUserStore((state) => state.favorites);
  const compareIds = useUserStore((state) => state.compareIds);
  const toggleFavorite = useUserStore((state) => state.toggleFavorite);
  const toggleCompare = useUserStore((state) => state.toggleCompare);
  const isFavorite = favorites.includes(exercise.id);
  const inCompare = compareIds.includes(exercise.id);

  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(`/exercise/${exercise.id}`)}
      style={({ pressed }) => [styles.card, compact && styles.cardCompact, pressed && styles.pressed]}
    >
      <ExerciseImage
        containerStyle={[styles.imageWrap, compact ? styles.imageWrapCompact : undefined]}
        exercise={exercise}
      />
      <View style={styles.content}>
        <View style={styles.titleRow}>
          <View style={styles.titleCopy}>
            <HighlightedText numberOfLines={1} query={query} style={styles.title} value={exercise.chineseName} />
            <HighlightedText numberOfLines={1} query={query} style={styles.subtitle} value={exercise.name} />
          </View>
          {typeof score === 'number' ? (
            <View style={styles.score}>
              <Text style={styles.scoreNumber}>{score}</Text>
              <Text style={styles.scoreLabel}>适配分</Text>
            </View>
          ) : (
            <Pressable
              accessibilityLabel={isFavorite ? '取消收藏' : '收藏动作'}
              hitSlop={8}
              onPress={(event) => {
                event.stopPropagation();
                toggleFavorite(exercise.id);
              }}
              style={styles.iconButton}
            >
              <Heart color={isFavorite ? colors.signal : colors.textMuted} fill={isFavorite ? colors.signal : 'none'} size={19} />
            </Pressable>
          )}
        </View>
        <View style={styles.primaryMeta}>
          <Text style={styles.target}>{targetLabel(exercise.target)}</Text>
          <Text style={styles.dot}>·</Text>
          <Text style={styles.equipment}>{equipmentLabel(exercise.equipment)}</Text>
        </View>
        {reason ? <Text numberOfLines={2} style={styles.reason}>{reason}</Text> : null}
        {!compact ? (
          <View style={styles.footer}>
            <View style={styles.chips}>
              <Chip label={difficultyLabels[exercise.difficulty]} />
              <Chip label={exerciseTypeLabels[exercise.exerciseType]} tone="cyan" />
            </View>
            <Pressable
              accessibilityLabel={inCompare ? '移出比较' : '加入比较'}
              onPress={(event) => {
                event.stopPropagation();
                toggleCompare(exercise.id);
              }}
              style={[styles.compare, inCompare && styles.compareActive]}
            >
              {inCompare ? <Scale color={colors.ink} size={15} /> : <Plus color={colors.textMuted} size={15} />}
              <Text style={[styles.compareText, inCompare && styles.compareTextActive]}>{inCompare ? '已加入' : '比较'}</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', gap: spacing.md, padding: spacing.sm, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  cardCompact: { width: 292, minHeight: 128 },
  pressed: { opacity: 0.76, transform: [{ scale: 0.995 }] },
  imageWrap: { width: 110, height: 126, borderRadius: radii.md, alignSelf: 'flex-start' },
  imageWrapCompact: { width: 104, height: 108 },
  content: { flex: 1, minWidth: 0, paddingVertical: spacing.xs, paddingRight: spacing.xs },
  titleRow: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
  titleCopy: { flex: 1, minWidth: 0 },
  title: { ...typography.title, color: colors.text, fontSize: 16 },
  subtitle: { ...typography.body, color: colors.textMuted, fontSize: 11, marginTop: 3 },
  iconButton: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  primaryMeta: { flexDirection: 'row', alignItems: 'center', marginTop: spacing.sm },
  target: { ...typography.label, color: colors.signal, fontSize: 12 },
  dot: { color: colors.textDim, paddingHorizontal: 5 },
  equipment: { ...typography.body, color: colors.textMuted, fontSize: 12 },
  reason: { ...typography.body, color: colors.textMuted, fontSize: 12, lineHeight: 17, marginTop: spacing.sm },
  footer: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto', paddingTop: spacing.sm },
  chips: { flexDirection: 'row', gap: spacing.xs },
  compare: { flexDirection: 'row', gap: 3, alignItems: 'center', paddingHorizontal: 8, height: 30, borderRadius: radii.pill, backgroundColor: colors.surfaceMuted },
  compareActive: { backgroundColor: colors.signal },
  compareText: { ...typography.label, color: colors.textMuted, fontSize: 11 },
  compareTextActive: { color: colors.ink },
  score: { width: 48, alignItems: 'flex-end' },
  scoreNumber: { ...typography.data, color: colors.signal, fontSize: 23 },
  scoreLabel: { ...typography.label, color: colors.textDim, fontSize: 9 },
});
