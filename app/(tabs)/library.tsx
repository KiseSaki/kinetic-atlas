import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Scale } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { FilterModal } from '@/components/FilterModal';
import { ExerciseCard } from '@/components/ExerciseCard';
import { SearchField } from '@/components/SearchField';
import { StatePanel } from '@/components/StatePanel';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useExercises } from '@/hooks/use-exercises';
import { countActiveFilters, emptyFilters, filterExercises, filtersFromRouteParams, searchScore } from '@/services/filter-service';
import { scoreExercise } from '@/services/recommendation-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import type { ExerciseFilters, NormalizedExercise } from '@/types/exercise';

function firstParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}

export default function LibraryScreen() {
  const params = useLocalSearchParams<{ q?: string; equipment?: string; beginner?: string; type?: string }>();
  const router = useRouter();
  const { data = [], isLoading, isError, refetch } = useExercises();
  const listRef = useRef<FlashListRef<NormalizedExercise>>(null);
  const [filterVisible, setFilterVisible] = useState(false);
  const compareIds = useUserStore((state) => state.compareIds);
  const profile = useUserStore((state) => state.profile);
  const recentSearches = useUserStore((state) => state.recentSearches);
  const addRecentSearch = useUserStore((state) => state.addRecentSearch);
  const clearRecentSearches = useUserStore((state) => state.clearRecentSearches);

  const routeQuery = firstParam(params.q);
  const routeEquipment = firstParam(params.equipment);
  const routeBeginner = firstParam(params.beginner);
  const routeType = firstParam(params.type);
  const routeKey = [routeQuery, routeEquipment, routeBeginner, routeType].join('|');
  const routeInput = {
    routeKey,
    query: routeQuery,
    filters: filtersFromRouteParams({
      equipment: routeEquipment,
      beginner: routeBeginner,
      type: routeType,
    }),
  };
  const [input, setInput] = useState(routeInput);
  const currentInput = input.routeKey === routeKey ? input : routeInput;
  const query = currentInput.query;
  const filters = currentInput.filters;
  const setQuery = (nextQuery: string) => setInput({ ...currentInput, routeKey, query: nextQuery });
  const setFilters = (nextFilters: ExerciseFilters) => setInput({ ...currentInput, routeKey, filters: nextFilters });
  const debouncedQuery = useDebouncedValue(query);

  const filtered = useMemo(() => {
    const result = filterExercises(data, debouncedQuery, filters);
    if (!debouncedQuery.trim()) return result;
    const personalizedScore = (exercise: (typeof result)[number]) => {
      const base = scoreExercise(exercise, profile.goal, profile).score;
      const excludedPenalty = profile.excludedEquipment.includes(exercise.equipment) ? 30 : 0;
      const avoidedPenalty = exercise.movementPatterns.some((pattern) => profile.avoidedPatterns.includes(pattern)) ? 40 : 0;
      return base - excludedPenalty - avoidedPenalty;
    };
    return [...result].sort((a, b) => {
      const relevance = searchScore(b, debouncedQuery) - searchScore(a, debouncedQuery);
      return relevance || personalizedScore(b) - personalizedScore(a);
    });
  }, [data, debouncedQuery, filters, profile]);
  const activeCount = countActiveFilters(filters);

  useEffect(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [debouncedQuery, filters]);

  if (isError) {
    return <View style={styles.screen}><StatePanel actionLabel="重新读取" kind="error" message="本地动作元数据读取失败。请重新加载；媒体服务不可用不会影响元数据浏览。" onAction={() => void refetch()} title="动作库暂时不可用" /></View>;
  }

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.eyebrow}>EXERCISE INDEX</Text>
        <View style={styles.titleRow}>
          <Text style={styles.title}>动作库</Text>
          <Text style={styles.count}>{isLoading ? '读取中' : `${filtered.length} / ${data.length}`}</Text>
        </View>
        <SearchField
          filterCount={activeCount}
          onChangeText={setQuery}
          onFilterPress={() => setFilterVisible(true)}
          onSubmit={() => addRecentSearch(query)}
          value={query}
        />
        {recentSearches.length ? (
          <View style={styles.recentSearchWrap}>
            <View style={styles.recentSearchHeader}>
              <Text style={styles.recentSearchTitle}>最近搜索</Text>
              <Pressable accessibilityLabel="清除最近搜索" accessibilityRole="button" onPress={clearRecentSearches}>
                <Text style={styles.clearSearch}>清除</Text>
              </Pressable>
            </View>
            <ScrollView horizontal contentContainerStyle={styles.recentSearches} showsHorizontalScrollIndicator={false}>
              {recentSearches.map((item) => (
                <Pressable accessibilityLabel={`使用最近搜索 ${item}`} accessibilityRole="button" key={item} onPress={() => setQuery(item)} style={styles.searchChip}>
                  <Text style={styles.searchChipText}>{item}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        ) : null}
      </View>
      <FlashList
        ref={listRef}
        contentContainerStyle={styles.list}
        data={filtered}
        keyExtractor={(item) => item.id}
        keyboardDismissMode="on-drag"
        ListEmptyComponent={
          isLoading ? (
            <StatePanel message="正在准备 1,324 条真实动作数据。" title="加载动作库" />
          ) : (
            <StatePanel actionLabel="清空筛选" message="尝试更短的关键词，或减少器械、部位和难度条件。" onAction={() => { setQuery(''); setFilters({ ...emptyFilters }); }} title="没有找到匹配动作" />
          )
        }
        renderItem={({ item }) => <View style={styles.item}><ExerciseCard exercise={item} query={debouncedQuery} /></View>}
        showsVerticalScrollIndicator={false}
      />
      {compareIds.length ? (
        <Pressable accessibilityRole="button" onPress={() => router.push('/compare')} style={styles.compareBar}>
          <View style={styles.compareIcon}><Scale color={colors.ink} size={18} /></View>
          <Text style={styles.compareText}>已选 {compareIds.length} 个动作</Text>
          <Text style={styles.compareAction}>{compareIds.length >= 2 ? '开始比较' : '再选一个'}</Text>
        </Pressable>
      ) : null}
      <FilterModal filters={filters} onChange={setFilters} onClose={() => setFilterVisible(false)} visible={filterVisible} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ink },
  header: { paddingTop: 58, paddingHorizontal: spacing.lg, paddingBottom: spacing.md, backgroundColor: colors.ink, zIndex: 2 },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  titleRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 4, marginBottom: spacing.lg },
  title: { ...typography.display, color: colors.text, fontSize: 32 },
  count: { ...typography.data, color: colors.textMuted, fontSize: 12 },
  recentSearchWrap: { marginTop: spacing.md },
  recentSearchHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm },
  recentSearchTitle: { ...typography.label, color: colors.textMuted, fontSize: 11 },
  clearSearch: { ...typography.label, color: colors.signal, fontSize: 11 },
  recentSearches: { gap: spacing.sm, paddingRight: spacing.lg },
  searchChip: { paddingHorizontal: spacing.md, paddingVertical: 8, borderRadius: radii.pill, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  searchChipText: { ...typography.body, color: colors.text, fontSize: 11 },
  list: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: 132 },
  item: { paddingBottom: spacing.md },
  compareBar: { position: 'absolute', left: spacing.lg, right: spacing.lg, bottom: 14, height: 58, borderRadius: radii.lg, backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.signal, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.md },
  compareIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: colors.signal, alignItems: 'center', justifyContent: 'center' },
  compareText: { ...typography.label, color: colors.text, fontSize: 13, flex: 1 },
  compareAction: { ...typography.label, color: colors.signal, fontSize: 12 },
});
