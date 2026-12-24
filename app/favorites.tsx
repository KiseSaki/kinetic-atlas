import { FlashList } from '@shopify/flash-list';
import { useRouter } from 'expo-router';
import { ChevronDown, ChevronRight, Clock3, Scale } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ExerciseLibraryRow } from '@/components/ExerciseLibraryRow';
import { useReducedMotionPreference } from '@/components/navigation/use-pill-motion';
import { PageHeader } from '@/components/PageHeader';
import { Screen } from '@/components/Screen';
import { screenBottomPadding } from '@/components/screen-layout';
import { StatePanel } from '@/components/StatePanel';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { iconSizes, spacing, touchTargets, typography } = appearanceTokens;

export default function FavoritesScreen() {
  const { byId: exerciseById } = useExerciseCatalog();
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const reduced = useReducedMotionPreference();
  const [showRecent, setShowRecent] = useState(false);
  const favorites = useUserStore((state) => state.favorites);
  const recentViewed = useUserStore((state) => state.recentViewed);
  const compareIds = useUserStore((state) => state.compareIds);
  const favoriteExercises = favorites.map((id) => exerciseById.get(id)).filter((item) => item !== undefined);
  const recentExercises = recentViewed.map((id) => exerciseById.get(id)).filter((item) => item !== undefined).slice(0, 8);

  return (
    <Screen layout="standard">
      <PageHeader title="我的收藏" onBack={() => router.canGoBack() ? router.back() : router.replace('/profile')}
        actions={compareIds.length > 0 ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`比较 ${compareIds.length} 个动作`}
            onPress={() => router.push('/compare')} style={styles.compare}>
            <Scale color={colors.actionPrimary} size={iconSizes.navigation} accessible={false} />
          </Pressable>
        ) : undefined} />
      <FlashList
        automaticallyAdjustContentInsets={false}
        contentContainerStyle={styles.list}
        data={favoriteExercises}
        keyExtractor={(item) => item.id}
        ListEmptyComponent={<StatePanel actionLabel="去动作库" onAction={() => router.push('/library')} title="还没有收藏动作" />}
        ListFooterComponent={recentExercises.length ? (
          <View style={styles.recent}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: showRecent }} aria-expanded={showRecent}
              style={styles.recentTitle} onPress={() => setShowRecent(!showRecent)}>
              <Clock3 color={colors.textSecondary} size={iconSizes.navigation} accessible={false} />
              <Text style={[styles.label, { color: colors.textPrimary }]}>最近查看</Text>
              {showRecent ? <ChevronDown color={colors.textTertiary} size={18} /> : <ChevronRight color={colors.textTertiary} size={18} />}
            </Pressable>
            {showRecent && recentExercises.map((exercise, index) => <ExerciseLibraryRow key={exercise.id} exercise={exercise}
              first={index === 0} last={index === recentExercises.length - 1} reducedMotion={reduced} />)}
          </View>
        ) : null}
        renderItem={({ item, index }) => <ExerciseLibraryRow exercise={item} first={index === 0}
          last={index === favoriteExercises.length - 1} reducedMotion={reduced} />}
        showsVerticalScrollIndicator={false}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  compare: { width: touchTargets.android, height: touchTargets.android, alignItems: 'center', justifyContent: 'center' },
  list: { paddingBottom: screenBottomPadding() },
  recent: { marginTop: spacing.lg },
  recentTitle: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: touchTargets.android },
  label: { ...typography.body, flex: 1, minWidth: 0 },
});
