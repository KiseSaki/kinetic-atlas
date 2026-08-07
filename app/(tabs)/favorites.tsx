import { FlashList } from '@shopify/flash-list';
import { useRouter } from 'expo-router';
import { Clock3, Scale } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ExerciseCard } from '@/components/ExerciseCard';
import { StatePanel } from '@/components/StatePanel';
import { exerciseById } from '@/data';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';

export default function FavoritesScreen() {
  const router = useRouter();
  const favorites = useUserStore((state) => state.favorites);
  const recentViewed = useUserStore((state) => state.recentViewed);
  const compareIds = useUserStore((state) => state.compareIds);
  const favoriteExercises = favorites.map((id) => exerciseById.get(id)).filter((item) => item !== undefined);
  const recentExercises = recentViewed.map((id) => exerciseById.get(id)).filter((item) => item !== undefined).slice(0, 8);

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.eyebrow}>YOUR LIBRARY</Text>
        <Text style={styles.title}>收藏</Text>
        <View style={styles.summary}>
          <Text style={styles.summaryText}>{favoriteExercises.length} 个已收藏动作</Text>
          {compareIds.length ? (
            <Pressable onPress={() => router.push('/compare')} style={styles.compare}>
              <Scale color={colors.ink} size={16} /><Text style={styles.compareText}>比较 {compareIds.length}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
      <FlashList
        contentContainerStyle={styles.list}
        data={favoriteExercises}
        keyExtractor={(item) => item.id}
        ListEmptyComponent={<StatePanel actionLabel="去动作库看看" message="收藏常练动作，之后可以快速查看步骤、替代动作，或加入动作比较。" onAction={() => router.push('/library')} title="还没有收藏动作" />}
        ListFooterComponent={recentExercises.length ? (
          <View style={styles.recent}>
            <View style={styles.recentTitle}><Clock3 color={colors.cyan} size={18} /><Text style={styles.recentTitleText}>最近查看</Text></View>
            {recentExercises.map((exercise) => <View key={exercise.id} style={styles.item}><ExerciseCard compact exercise={exercise} /></View>)}
          </View>
        ) : null}
        renderItem={({ item }) => <View style={styles.item}><ExerciseCard exercise={item} /></View>}
        showsVerticalScrollIndicator={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ink },
  header: { paddingTop: 58, paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 32, marginTop: 4 },
  summary: { marginTop: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  summaryText: { ...typography.body, color: colors.textMuted, fontSize: 13 },
  compare: { flexDirection: 'row', gap: 6, alignItems: 'center', height: 36, paddingHorizontal: spacing.md, backgroundColor: colors.signal, borderRadius: radii.pill },
  compareText: { ...typography.label, color: colors.ink, fontSize: 12 },
  list: { paddingHorizontal: spacing.lg, paddingBottom: 120 },
  item: { paddingBottom: spacing.md },
  recent: { marginTop: spacing.xl, paddingTop: spacing.lg, borderTopWidth: 1, borderTopColor: colors.border, gap: spacing.md },
  recentTitle: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.xs },
  recentTitleText: { ...typography.title, color: colors.text, fontSize: 18 },
});
