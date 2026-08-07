import { useRouter } from 'expo-router';
import { ChevronRight, ClipboardCheck, Dumbbell, Flame, Home as HomeIcon, Play, Sparkles, Target } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { ExerciseCard } from '@/components/ExerciseCard';
import { MuscleMap } from '@/components/MuscleMap';
import { Screen } from '@/components/Screen';
import { SearchField } from '@/components/SearchField';
import { SectionHeader } from '@/components/SectionHeader';
import { exerciseById, exercises, muscleTaxonomy } from '@/data';
import { rankExercises } from '@/services/recommendation-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';

const quickEntries = [
  { label: '徒手训练', params: { equipment: 'body weight' }, icon: HomeIcon },
  { label: '哑铃训练', params: { equipment: 'dumbbell' }, icon: Dumbbell },
  { label: '杠铃训练', params: { equipment: 'barbell' }, icon: Target },
  { label: '固定器械', params: { equipment: 'leverage machine' }, icon: Dumbbell },
  { label: '绳索训练', params: { equipment: 'cable' }, icon: Target },
  { label: '弹力带', params: { equipment: 'band' }, icon: Sparkles },
  { label: '新手动作', params: { beginner: '1' }, icon: Sparkles },
  { label: '复合动作', params: { type: 'compound' }, icon: Flame },
  { label: '孤立动作', params: { type: 'isolation' }, icon: Target },
] as const;
export default function HomeScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const [query, setQuery] = useState('');
  const [mapSide, setMapSide] = useState<'front' | 'back'>('front');
  const profile = useUserStore((state) => state.profile);
  const plans = useUserStore((state) => state.plans);
  const activePlanId = useUserStore((state) => state.activePlanId);
  const activeWorkout = useUserStore((state) => state.activeWorkout);
  const recentViewed = useUserStore((state) => state.recentViewed);
  const recentSearches = useUserStore((state) => state.recentSearches);
  const favorites = useUserStore((state) => state.favorites);
  const addRecentSearch = useUserStore((state) => state.addRecentSearch);
  const clearRecentSearches = useUserStore((state) => state.clearRecentSearches);

  const recommendationPool = useMemo(() => {
    const accessible = exercises.filter(
      (exercise) =>
        exercise.environment.includes(profile.location) &&
        (exercise.equipment === 'body weight' || profile.availableEquipment.includes(exercise.equipment)),
    );
    return accessible.length ? accessible : exercises;
  }, [profile]);
  const recommendations = useMemo(() => rankExercises(recommendationPool, profile.goal, profile, 8), [profile, recommendationPool]);
  const beginnerRecommendations = useMemo(() => rankExercises(recommendationPool, 'beginner', profile, 6), [profile, recommendationPool]);
  const recentExercises = recentViewed.map((id) => exerciseById.get(id)).filter((item) => item !== undefined).slice(0, 6);
  const favoriteExercises = favorites.map((id) => exerciseById.get(id)).filter((item) => item !== undefined).slice(0, 6);
  const popularMuscles = muscleTaxonomy.filter((item) => ['pectoralis-major', 'latissimus', 'quadriceps', 'glute-max', 'side-deltoid'].includes(item.id));

  const activePlan = plans.find((item) => item.id === activePlanId) ?? plans[0];
  const currentSession = activePlan ? activePlan.sessions[activePlan.currentSessionIndex] : undefined;
  const workoutCompleted = activeWorkout ? activeWorkout.exercises.filter((item) => item.completed).length : 0;
  const workoutTotal = activeWorkout?.exercises.length ?? 0;
  const startWorkout = useUserStore((state) => state.startWorkout);

  const beginWorkout = () => {
    if (!activePlan) return;
    startWorkout(activePlan.id);
    router.push('/workout/active');
  };

  const submitSearch = () => {
    if (!query.trim()) return;
    addRecentSearch(query);
    router.push({ pathname: '/library', params: { q: query.trim() } });
  };

  return (
    <Screen scroll contentStyle={styles.content}>
      <View style={styles.header}>
        <View>
          <Text style={styles.brand}>KINETIC / 动作图谱</Text>
          <Text style={styles.greeting}>今天练得更明白。</Text>
        </View>
        <Pressable accessibilityLabel="查看个人设置" onPress={() => router.push('/profile')} style={styles.avatar}>
          <Text style={styles.avatarText}>练</Text>
        </Pressable>
      </View>

      <SearchField onChangeText={setQuery} onSubmit={submitSearch} value={query} />
      {recentSearches.length ? (
        <View style={styles.recentSearchWrap}>
          <View style={styles.recentSearchHeader}>
            <Text style={styles.recentSearchTitle}>最近搜索</Text>
            <Pressable onPress={clearRecentSearches}><Text style={styles.clearSearch}>清除</Text></Pressable>
          </View>
          <ScrollView horizontal contentContainerStyle={styles.recentSearches} showsHorizontalScrollIndicator={false}>
            {recentSearches.map((item) => (
              <Pressable key={item} onPress={() => router.push({ pathname: '/library', params: { q: item } })} style={styles.searchChip}>
                <Text style={styles.searchChipText}>{item}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}

      {!activePlan ? (
        <Pressable onPress={() => router.push('/plans')} style={styles.hero}>
          <View style={styles.heroTop}>
            <View style={styles.heroBadge}><ClipboardCheck color={colors.ink} size={15} /><Text style={styles.heroBadgeText}>打卡</Text></View>
            <Text style={styles.heroScore}>创建计划</Text>
          </View>
          <View style={styles.heroBody}>
            <View style={styles.heroCopy}>
              <Text style={styles.heroTitle}>创建循环训练计划</Text>
              <Text numberOfLines={1} style={styles.heroEnglish}>三至七分化 · 周期推进</Text>
              <Text style={styles.heroReason}>完成一次训练后，计划自动推进到下一练；你的训练记录会沉淀到“我的”和日历中。</Text>
            </View>
            <View style={styles.heroArrow}><ChevronRight color={colors.ink} size={23} /></View>
          </View>
          <View style={styles.track}><View style={[styles.trackFill, { width: '100%' }]} /></View>
        </Pressable>
      ) : activeWorkout ? (
        <Pressable onPress={() => router.push('/workout/active')} style={styles.hero}>
          <View style={styles.heroTop}>
            <View style={styles.heroBadge}><ClipboardCheck color={colors.ink} size={15} /><Text style={styles.heroBadgeText}>打卡</Text></View>
            <Text style={styles.heroScore}>继续训练</Text>
          </View>
          <View style={styles.heroBody}>
            <View style={styles.heroCopy}>
              <Text style={styles.heroTitle}>{activePlan.name}</Text>
              <Text numberOfLines={1} style={styles.heroEnglish}>周期 {activeWorkout.cycleNumber} · 第 {(currentSession?.order ?? 0) + 1} 练 · {currentSession?.name}</Text>
              <Text style={styles.heroReason}>已完成 {workoutCompleted} / {workoutTotal} 个动作。上次训练还没完成，继续今天的打卡吧。</Text>
            </View>
            <View style={styles.heroArrow}><Play color={colors.ink} size={23} /></View>
          </View>
          <View style={styles.track}><View style={[styles.trackFill, { width: `${workoutTotal ? Math.round((workoutCompleted / workoutTotal) * 100) : 0}%` }]} /></View>
        </Pressable>
      ) : (
        <Pressable onPress={beginWorkout} style={styles.hero}>
          <View style={styles.heroTop}>
            <View style={styles.heroBadge}><ClipboardCheck color={colors.ink} size={15} /><Text style={styles.heroBadgeText}>打卡</Text></View>
            <Text style={styles.heroScore}>开始训练</Text>
          </View>
          <View style={styles.heroBody}>
            <View style={styles.heroCopy}>
              <Text style={styles.heroTitle}>{currentSession?.name ?? activePlan.name}</Text>
              <Text numberOfLines={1} style={styles.heroEnglish}>{activePlan.name} · 周期 {activePlan.cycleNumber}</Text>
              <Text style={styles.heroReason}>第 {activePlan.currentSessionIndex + 1} 练，共 {currentSession?.exercises.length ?? 0} 个动作。完成打卡后进入下一练。</Text>
            </View>
            <View style={styles.heroArrow}><Play color={colors.ink} size={23} /></View>
          </View>
          <View style={styles.track}><View style={[styles.trackFill, { width: `${Math.round(((activePlan.currentSessionIndex + 1) / activePlan.splitCount) * 100)}%` }]} /></View>
        </Pressable>
      )}

      <View style={styles.section}>
        <SectionHeader eyebrow="QUICK START" title="按条件开始" />
        <View style={styles.quickGrid}>
          {quickEntries.map(({ label, params, icon: Icon }) => (
            <Pressable
              key={label}
              onPress={() => router.push({ pathname: '/library', params })}
              style={({ pressed }) => [styles.quickCard, pressed && styles.pressed]}
            >
              <Icon color={colors.signal} size={21} />
              <Text style={styles.quickLabel}>{label}</Text>
              <ChevronRight color={colors.textDim} size={17} />
            </Pressable>
          ))}
        </View>
      </View>

      <View style={styles.section}>
        <SectionHeader eyebrow="BODY MAP" title="从身体区域找动作" />
        <View style={[styles.mapGrid, width >= 760 && styles.mapGridWide]}>
          <View style={styles.mapWrap}>
            <MuscleMap
              onRegionPress={(id) => router.push(`/muscle/${id}`)}
              onSideChange={setMapSide}
              side={mapSide}
            />
          </View>
          <View style={styles.muscleLinks}>
            <Text style={styles.muscleHint}>点击人体区域，或从常用肌群开始。以下排序来自本地训练规则，不代表用户热度。</Text>
            {popularMuscles.map((muscle) => (
              <Pressable key={muscle.id} onPress={() => router.push(`/muscle/${muscle.id}`)} style={styles.muscleRow}>
                <View><Text style={styles.muscleName}>{muscle.zh}</Text><Text style={styles.muscleEn}>{muscle.en}</Text></View>
                <ChevronRight color={colors.signal} size={18} />
              </Pressable>
            ))}
          </View>
        </View>
      </View>

      <View style={styles.section}>
        <SectionHeader eyebrow="FOR YOU" title="按你的目标推荐" actionLabel="查看全部" onAction={() => router.push('/muscles')} />
        <ScrollView horizontal contentContainerStyle={styles.horizontal} showsHorizontalScrollIndicator={false}>
          {recommendations.slice(0, 6).map((item) => (
            <ExerciseCard compact exercise={item.exercise} key={item.exercise.id} reason={item.reasons[0]} score={item.score} />
          ))}
        </ScrollView>
      </View>

      <View style={styles.section}>
        <SectionHeader eyebrow="START SMART" title="新手优先动作" actionLabel="查看全部" onAction={() => router.push({ pathname: '/library', params: { beginner: '1' } })} />
        <ScrollView horizontal contentContainerStyle={styles.horizontal} showsHorizontalScrollIndicator={false}>
          {beginnerRecommendations.map((item) => (
            <ExerciseCard compact exercise={item.exercise} key={item.exercise.id} reason={item.reasons[0]} score={item.score} />
          ))}
        </ScrollView>
      </View>

      {recentExercises.length ? (
        <View style={styles.section}>
          <SectionHeader eyebrow="RECENT" title="最近查看" />
          <ScrollView horizontal contentContainerStyle={styles.horizontal} showsHorizontalScrollIndicator={false}>
            {recentExercises.map((exercise) => <ExerciseCard compact exercise={exercise} key={exercise.id} />)}
          </ScrollView>
        </View>
      ) : null}

      {favoriteExercises.length ? (
        <View style={styles.section}>
          <SectionHeader eyebrow="SAVED" title="你的收藏" actionLabel="管理" onAction={() => router.push('/favorites')} />
          <ScrollView horizontal contentContainerStyle={styles.horizontal} showsHorizontalScrollIndicator={false}>
            {favoriteExercises.map((exercise) => <ExerciseCard compact exercise={exercise} key={exercise.id} />)}
          </ScrollView>
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.xl },
  brand: { ...typography.data, color: colors.signal, fontSize: 11 },
  greeting: { ...typography.display, color: colors.text, fontSize: 28, marginTop: 5 },
  avatar: { width: 43, height: 43, borderRadius: 15, backgroundColor: colors.signal, alignItems: 'center', justifyContent: 'center' },
  avatarText: { ...typography.title, color: colors.ink, fontSize: 17 },
  recentSearchWrap: { marginTop: spacing.md },
  recentSearchHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm },
  recentSearchTitle: { ...typography.label, color: colors.textMuted, fontSize: 11 },
  clearSearch: { ...typography.label, color: colors.signal, fontSize: 11 },
  recentSearches: { gap: spacing.sm, paddingRight: spacing.lg },
  searchChip: { paddingHorizontal: spacing.md, paddingVertical: 8, borderRadius: radii.pill, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  searchChipText: { ...typography.body, color: colors.text, fontSize: 11 },
  hero: { marginTop: spacing.lg, borderRadius: radii.lg, backgroundColor: colors.signal, padding: spacing.lg, overflow: 'hidden' },
  heroTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  heroBadge: { flexDirection: 'row', gap: 5, alignItems: 'center' },
  heroBadgeText: { ...typography.label, color: colors.ink, fontSize: 12 },
  heroScore: { ...typography.data, color: '#514711', fontSize: 12 },
  heroBody: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.md, marginTop: spacing.xl },
  heroCopy: { flex: 1 },
  heroTitle: { ...typography.display, color: colors.ink, fontSize: 30 },
  heroEnglish: { ...typography.body, color: '#665A1B', fontSize: 12, marginTop: 3 },
  heroReason: { ...typography.body, color: '#3D371B', fontSize: 13, lineHeight: 19, marginTop: spacing.md, maxWidth: 460 },
  heroArrow: { width: 46, height: 46, borderRadius: 23, backgroundColor: 'rgba(10,12,14,0.12)', alignItems: 'center', justifyContent: 'center' },
  track: { height: 4, borderRadius: 2, backgroundColor: 'rgba(10,12,14,0.18)', marginTop: spacing.lg, overflow: 'hidden' },
  trackFill: { height: '100%', backgroundColor: colors.ink },
  section: { marginTop: spacing.xxl },
  quickGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
  quickCard: { flexBasis: '48%', flexGrow: 1, minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, backgroundColor: colors.surface },
  quickLabel: { ...typography.label, color: colors.text, fontSize: 13, flex: 1 },
  pressed: { opacity: 0.72 },
  mapGrid: { gap: spacing.md, marginTop: spacing.md },
  mapGridWide: { flexDirection: 'row', alignItems: 'stretch' },
  mapWrap: { flex: 1, minWidth: 260 },
  muscleLinks: { flex: 1, minWidth: 260, borderWidth: 1, borderColor: colors.border, borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.lg },
  muscleHint: { ...typography.body, color: colors.textMuted, fontSize: 12, lineHeight: 18, marginBottom: spacing.sm },
  muscleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: colors.border },
  muscleName: { ...typography.label, color: colors.text, fontSize: 14 },
  muscleEn: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 2 },
  horizontal: { gap: spacing.md, paddingTop: spacing.md, paddingRight: spacing.lg },
});
