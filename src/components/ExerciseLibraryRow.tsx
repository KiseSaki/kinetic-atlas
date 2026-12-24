import { useRouter } from 'expo-router';
import { Check, Heart } from 'lucide-react-native';
import { memo, useLayoutEffect, useState } from 'react';
import { Animated, Easing, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { isCustomExerciseItem } from '@/services/custom-exercise-service';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { CatalogExercise } from '@/types/exercise';
import { difficultyLabels, equipmentLabel } from '@/utils/labels';
import { exerciseTargetLabel } from './exercise-catalog-labels';
import { ExerciseImage } from './ExerciseImage';
import { HighlightedText } from './HighlightedText';

const { layout, radii, spacing, typography, touchTargets } = appearanceTokens;

interface ExerciseLibraryRowProps {
  exercise: CatalogExercise;
  query?: string | undefined;
  reason?: string | undefined;
  comparing?: boolean;
  selected?: boolean;
  selectionLimitReached?: boolean;
  first?: boolean;
  last?: boolean;
  reducedMotion?: boolean;
}

export const ExerciseLibraryRow = memo(function ExerciseLibraryRow({
  exercise, query, reason, comparing = false, selected = false, selectionLimitReached = false,
  first = false, last = false, reducedMotion = false,
}: ExerciseLibraryRowProps) {
  const router = useRouter();
  const { width, fontScale } = useWindowDimensions();
  const { theme: { colors } } = useAppearance();
  const favorite = useUserStore((state) => state.favorites.includes(exercise.id));
  const toggleFavorite = useUserStore((state) => state.toggleFavorite);
  const toggleCompare = useUserStore((state) => state.toggleCompare);
  const unavailable = selectionLimitReached && !selected;
  const custom = isCustomExerciseItem(exercise);
  const compact = width <= layout.compactWidth || fontScale > 1.2;
  const [favoriteScale] = useState(() => new Animated.Value(1));

  useLayoutEffect(() => {
    favoriteScale.setValue(1);
  }, [exercise.id, favoriteScale, reducedMotion]);

  const changeFavorite = () => {
    toggleFavorite(exercise.id);
    if (reducedMotion) return;
    favoriteScale.setValue(0.86);
    Animated.timing(favoriteScale, {
      toValue: 1, duration: appearanceTokens.motion.transition, easing: Easing.out(Easing.back(2)),
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  };

  const difficulty = custom ? exercise.archivedAt ? '已归档' : '自定义' : difficultyLabels[exercise.difficulty];

  return (
    <View style={[styles.row, { backgroundColor: colors.surfaceRaised }, first && styles.first, last && styles.last]}>
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push(`/exercise/${exercise.id}`)}
        style={({ pressed }) => [styles.open, pressed && styles.pressed]}
      >
        {!custom && <View aria-hidden importantForAccessibility="no-hide-descendants">
          <ExerciseImage containerStyle={compact ? styles.smallImage : styles.image}
            contentFit="contain" exercise={exercise} fallbackIconSize={16} />
        </View>}
        <View style={styles.copy}>
          <HighlightedText query={query} style={[styles.name, { color: colors.textPrimary }]} value={exercise.chineseName} />
          {exercise.name ? <HighlightedText query={query} numberOfLines={fontScale > 1.2 ? 0 : 1} style={[typography.label, { color: colors.textSecondary }]} value={exercise.name} /> : null}
          <Text style={[typography.label, { color: colors.textSecondary }]}>
            {exerciseTargetLabel(exercise)} · {equipmentLabel(exercise.equipment)} · {difficulty}
          </Text>
          {reason && <Text style={[typography.label, { color: colors.actionPrimary }]}>{reason}</Text>}
        </View>
      </Pressable>
      <View style={styles.actions}>
        {comparing && (
          <Pressable
            accessibilityLabel={`比较 ${exercise.chineseName}`}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: selected, disabled: unavailable }}
            aria-checked={selected}
            disabled={unavailable}
            onPress={() => toggleCompare(exercise.id)}
            style={({ pressed }) => [styles.action, pressed && styles.pressed]}
          >
            <View style={[
              styles.checkbox, {
                borderColor: selected ? colors.actionPrimary : unavailable ? colors.textDisabled : colors.controlBorder,
                backgroundColor: selected ? colors.actionPrimary : 'transparent',
              },
            ]}>
              {selected && <Check color={colors.onActionPrimary} size={15} strokeWidth={2.6} />}
            </View>
          </Pressable>
        )}
        <Pressable
          accessibilityLabel={`${favorite ? '取消收藏' : '收藏动作'} ${exercise.chineseName}`}
          accessibilityRole="button"
          accessibilityState={{ selected: favorite }}
          aria-pressed={favorite}
          onPress={changeFavorite}
          style={({ pressed }) => [styles.action, pressed && styles.pressed]}
        >
          <Animated.View style={!reducedMotion && { transform: [{ scale: favoriteScale }] }}>
            <Heart accessible={false} color={favorite ? colors.actionPrimary : colors.textSecondary}
              fill={favorite ? colors.actionPrimary : 'none'} size={19} />
          </Animated.View>
        </Pressable>
      </View>
      {!last && <View style={[styles.divider, { backgroundColor: colors.divider }]} />}
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 76 },
  first: { borderTopLeftRadius: radii.panel, borderTopRightRadius: radii.panel },
  last: { borderBottomLeftRadius: radii.panel, borderBottomRightRadius: radii.panel },
  open: { flex: 1, alignSelf: 'stretch', minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md },
  image: { width: 56, height: 56, borderRadius: radii.control },
  smallImage: { width: 44, height: 44, borderRadius: radii.small },
  copy: { flex: 1, minWidth: 0, gap: 2 },
  name: { ...typography.body, fontWeight: '600' },
  actions: { alignItems: 'center', justifyContent: 'center', marginRight: spacing.xs },
  divider: { position: 'absolute', bottom: 0, left: spacing.md, right: spacing.md, height: StyleSheet.hairlineWidth },
  action: { width: touchTargets.android, height: touchTargets.android, alignItems: 'center', justifyContent: 'center', borderRadius: radii.control },
  checkbox: { width: 20, height: 20, borderWidth: 1.5, borderRadius: spacing.xs, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.68 },
});
