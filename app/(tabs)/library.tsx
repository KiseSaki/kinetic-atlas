import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { useFocusEffect, useIsFocused, useLocalSearchParams, usePathname, useRouter, useScrollToTop } from 'expo-router';
import { ArrowLeft, Plus, Scale, ScanLine, X } from 'lucide-react-native';
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { FilterModal } from '@/components/FilterModal';
import { ExerciseLibraryRow } from '@/components/ExerciseLibraryRow';
import { useReducedMotionPreference } from '@/components/navigation/use-pill-motion';
import { useContentReveal } from '@/hooks/use-content-reveal';
import { useFloatingFocusClearance } from '@/hooks/use-floating-focus-clearance';
import { Screen } from '@/components/Screen';
import { FloatingTabBarContext, screenBottomPadding } from '@/components/screen-layout';
import { SearchField } from '@/components/SearchField';
import { StatePanel } from '@/components/StatePanel';
import { getExerciseSourceConflict } from '@/data';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { useExercises } from '@/hooks/use-exercises';
import { useLibraryScrollPosition } from '@/hooks/use-library-scroll-position';
import { useWebInert } from '@/hooks/use-web-inert';
import { MAX_COMPARE_EXERCISES, MIN_COMPARE_EXERCISES } from '@/services/compare-selection';
import { rankLibraryRecommendations } from '@/services/exercise-service';
import { countActiveFilters, emptyFilters, filterExercises, filtersFromRouteParams, searchScore } from '@/services/filter-service';
import { availableMuscleExercises, getMuscleTrainingScope, hasMuscleTrainingMaterial } from '@/services/muscle-training';
import { recommendationNotice, scoreExercise } from '@/services/recommendation-service';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { CatalogExercise, ExerciseFilters, NormalizedExercise } from '@/types/exercise';
import { goalLabels } from '@/utils/labels';

const minimumCompareBarHeight = 60;
const compareBarBottom = 14;
const { iconSizes, layout, radii, spacing, typography, touchTargets } = appearanceTokens;
const libraryWidth = layout.contentWidth;
const libraryViews = [
  { value: 'results', label: '全部动作' },
  { value: 'recommended', label: '推荐' },
  { value: 'recent', label: '最近查看' },
] as const;
type LibraryView = (typeof libraryViews)[number]['value'];

function firstParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}

export default function LibraryScreen() {
  const params = useLocalSearchParams<{ q?: string; equipment?: string; beginner?: string; type?: string; compare?: string; muscle?: string; goal?: string }>();
  const router = useRouter();
  const fromAtlas = usePathname() === '/muscles/browse';
  const libraryFocused = useIsFocused();
  const { width } = useWindowDimensions();
  const gutter = width <= layout.compactWidth ? spacing.lg : spacing.page;
  const librarySurface = useWebInert(!libraryFocused);
  const { theme: { colors } } = useAppearance();
  const reduced = useReducedMotionPreference();
  const { data = [], isLoading, isError, refetch } = useExercises();
  const { byId: exerciseById, selectable } = useExerciseCatalog();
  const listRef = useRef<FlashListRef<CatalogExercise>>(null);
  const atlasLinkRef = useRef<View>(null);
  const restoreAtlasLink = useRef(false);
  const focusedScopedEntry = useRef(false);
  const [filterVisible, setFilterVisible] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [compareBarHeight, setCompareBarHeight] = useState(minimumCompareBarHeight);
  const tabBar = useContext(FloatingTabBarContext);
  const overlayHeight = tabBar?.overlayHeight ?? 0;
  const setModalVisible = tabBar?.setModalVisible;
  const compareIds = useUserStore((state) => state.compareIds);
  const profile = useUserStore((state) => state.profile);
  const recentViewed = useUserStore((state) => state.recentViewed);
  const recentSearches = useUserStore((state) => state.recentSearches);
  const addRecentSearch = useUserStore((state) => state.addRecentSearch);
  const clearRecentSearches = useUserStore((state) => state.clearRecentSearches);

  const routeQuery = firstParam(params.q);
  const routeEquipment = firstParam(params.equipment);
  const routeBeginner = firstParam(params.beginner);
  const routeType = firstParam(params.type);
  const routeMuscle = firstParam(params.muscle);
  const routeGoal = firstParam(params.goal);
  const routeKey = JSON.stringify([routeQuery, routeEquipment, routeBeginner, routeType, routeMuscle, routeGoal]);
  const routeInput = useMemo(() => ({
    routeKey,
    query: routeQuery,
    muscleId: routeMuscle,
    view: 'results' as LibraryView,
    filters: filtersFromRouteParams({
      equipment: routeEquipment,
      beginner: routeBeginner,
      type: routeType,
    }),
  }), [routeBeginner, routeEquipment, routeKey, routeMuscle, routeQuery, routeType]);
  const [input, setInput] = useState(routeInput);
  const currentInput = input.routeKey === routeKey ? input : routeInput;
  const { view } = currentInput;
  const viewReveal = useContentReveal(view, !reduced && libraryFocused, appearanceTokens.motion.transition);
  const query = view === 'results' ? currentInput.query : '';
  const filters = view === 'results' ? currentInput.filters : emptyFilters;
  const muscleId = view === 'results' ? currentInput.muscleId : '';
  const scope = useMemo(() => getMuscleTrainingScope(muscleId, routeGoal, profile), [muscleId, routeGoal, profile]);
  const setQuery = (nextQuery: string) => setInput({ routeKey, query: nextQuery, filters, muscleId, view: 'results' });
  const setFilters = (nextFilters: ExerciseFilters) => setInput({ routeKey, query, filters: nextFilters, muscleId, view: 'results' });
  const clearConditions = () => setInput({ routeKey, query: '', filters: emptyFilters, muscleId: '', view: 'results' });
  const delayedQuery = useDebouncedValue(query);
  const debouncedQuery = query ? delayedQuery : '';
  const scopedCustom = useMemo(() => scope ? selectable.filter((exercise) =>
    'source' in exercise && exercise.muscleId === scope.muscle.id) : [], [scope, selectable]);

  const filtered = useMemo(() => {
    if (view !== 'results') return [];
    const candidates = scope ? [...availableMuscleExercises(data, scope.muscle, scope.goal, profile), ...scopedCustom] : selectable;
    const result = filterExercises(candidates, debouncedQuery, filters);
    const searching = Boolean(debouncedQuery.trim());
    if (!searching && !scope) return result;
    const personalizedScore = (exercise: NormalizedExercise) => {
      const base = scoreExercise(exercise, scope?.goal ?? profile.goal, profile).score;
      const excludedPenalty = profile.excludedEquipment.includes(exercise.equipment) ? 30 : 0;
      const avoidedPenalty = exercise.movementPatterns.some((pattern) => profile.avoidedPatterns.includes(pattern)) ? 40 : 0;
      return base - excludedPenalty - avoidedPenalty;
    };
    return [...result].sort((a, b) => {
      const relevance = searchScore(b, debouncedQuery) - searchScore(a, debouncedQuery);
      if (relevance) return relevance;
      if ('source' in a) return 'source' in b ? 0 : 1;
      if ('source' in b) return -1;
      return personalizedScore(b) - personalizedScore(a) || (searching ? 0 : a.id.localeCompare(b.id));
    });
  }, [data, debouncedQuery, filters, profile, scope, scopedCustom, selectable, view]);
  const scopedMuscle = scope?.muscle;
  const hasMaterial = useMemo(() => scopedMuscle && (scopedCustom.length > 0 || hasMuscleTrainingMaterial(data, scopedMuscle)), [data, scopedCustom, scopedMuscle]);
  const recommended = useMemo(() => view === 'recommended' ? rankLibraryRecommendations(data, profile.goal, profile) : [], [data, profile, view]);
  const recommendationReasons = useMemo(
    () => new Map(recommended.map(({ exercise }) => [exercise.id, recommendationNotice(exercise, profile)])),
    [profile, recommended],
  );
  const visibleExercises = useMemo(() => {
    if (view === 'recommended') return recommended.map(({ exercise }) => exercise);
    if (view === 'recent') return recentViewed.map((id) => exerciseById.get(id)).filter((exercise) => exercise !== undefined).slice(0, 6);
    return filtered;
  }, [exerciseById, filtered, recentViewed, recommended, view]);
  const activeCount = countActiveFilters(filters) + (scope ? 1 : 0);
  const compareRequested = firstParam(params.compare) === '1';
  const compareMode = comparing || compareRequested;
  const contentOverlay = overlayHeight + (compareMode ? compareBarHeight + compareBarBottom : 0);
  useFloatingFocusClearance(listRef, contentOverlay);
  const canCompare = compareIds.length >= MIN_COMPARE_EXERCISES;
  const selectionLimitReached = compareIds.length === MAX_COMPARE_EXERCISES;
  const exitCompareMode = () => {
    setComparing(false);
    if (compareRequested) router.setParams({ compare: '' });
  };
  const { reset, onScroll, scrollToTopRef, restoreAfterLayout, cancelRestore } = useLibraryScrollPosition(listRef, visibleExercises);
  useScrollToTop(scrollToTopRef);

  useFocusEffect(useCallback(() => {
    if (!filterVisible || !setModalVisible) return;
    setModalVisible(true);
    return () => { setModalVisible(false); };
  }, [filterVisible, setModalVisible]));

  useFocusEffect(useCallback(() => {
    if (Platform.OS !== 'web' || (!restoreAtlasLink.current && (!fromAtlas || focusedScopedEntry.current))) return;
    const frame = requestAnimationFrame(() => {
      const link = atlasLinkRef.current;
      if (!(link instanceof HTMLElement)) return;
      link.focus({ preventScroll: true });
      restoreAtlasLink.current = false;
      if (fromAtlas) focusedScopedEntry.current = true;
    });
    return () => cancelAnimationFrame(frame);
  }, [fromAtlas]));

  useEffect(() => {
    reset();
  }, [debouncedQuery, filters, muscleId, reset, routeKey, view]);

  if (isError) {
    return <Screen rootRef={librarySurface}><StatePanel actionLabel="重新读取" kind="error" message="本地动作元数据读取失败。请重新加载；媒体服务不可用不会影响元数据浏览。" onAction={() => void refetch()} title="动作库暂时不可用" /></Screen>;
  }

  return (
    <Screen rootRef={librarySurface}>
      <View style={[styles.header, { paddingHorizontal: gutter }]}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>动作库</Text>
        <SearchField
          emphasized
          reducedMotion={reduced}
          filterCount={activeCount}
          onChangeText={setQuery}
          onFilterPress={() => setFilterVisible(true)}
          onSubmit={() => addRecentSearch(query)}
          value={query}
        />
        <View style={styles.headerActions}>
          <Pressable
            ref={atlasLinkRef}
            accessibilityRole="button"
            onPress={() => {
              if (fromAtlas && router.canGoBack()) {
                router.back();
              } else {
                restoreAtlasLink.current = !fromAtlas;
                router.navigate('/muscles');
              }
            }}
            style={({ pressed }) => [styles.tool, pressed && styles.pressed]}
          >
            {fromAtlas ? <ArrowLeft color={colors.actionPrimary} size={iconSizes.inline} accessible={false} /> : <ScanLine color={colors.actionPrimary} size={iconSizes.inline} accessible={false} />}
            <Text style={[styles.actionLabel, { color: colors.actionPrimary }]}>{fromAtlas ? '返回图谱' : '肌群图谱'}</Text>
          </Pressable>
          {!compareMode && (
            <>
              <Pressable accessibilityRole="button" onPress={() => setComparing(true)}
                accessibilityLabel={`比较动作${compareIds.length ? `，已选 ${compareIds.length} 个` : ''}`}
                style={({ pressed }) => [styles.tool, pressed && styles.pressed]}>
                <Scale color={colors.actionPrimary} size={iconSizes.inline} accessible={false} />
                <Text style={[styles.actionLabel, { color: colors.actionPrimary }]}>比较{compareIds.length ? ` ${compareIds.length}` : ''}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => router.push('/exercise/custom')}
                style={({ pressed }) => [styles.tool, pressed && styles.pressed]}>
                <Plus color={colors.actionPrimary} size={iconSizes.inline} accessible={false} />
                <Text style={[styles.actionLabel, { color: colors.actionPrimary }]}>自定义动作</Text>
              </Pressable>
            </>
          )}
        </View>
        {scope && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`清除肌群条件，${scope.muscle.zh}，${goalLabels[scope.goal]}`}
            onPress={() => setInput({ ...currentInput, muscleId: '' })}
            style={styles.scope}
          >
            <Text style={[typography.supporting, styles.actionLabel, { color: colors.actionPrimary }]}>{scope.muscle.zh} · {goalLabels[scope.goal]}</Text>
            <X color={colors.actionPrimary} size={16} />
          </Pressable>
        )}
        <View accessibilityRole="tablist" accessibilityLabel="动作列表" style={[styles.views, { borderBottomColor: colors.divider }]}>
          {libraryViews.map(({ value, label }) => (
            <Pressable
              key={value}
              accessibilityRole="tab"
              accessibilityState={{ selected: view === value }}
              aria-selected={view === value}
              onPress={() => setInput({ ...currentInput, view: value })}
              style={({ pressed }) => [styles.view, pressed && { opacity: 0.65 }]}
            >
              {view === value && (
                <Animated.View pointerEvents="none" style={[styles.activeView, {
                  backgroundColor: colors.actionPrimary,
                  opacity: reduced ? 1 : viewReveal.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }),
                }]} />
              )}
              <Text style={[styles.viewLabel, { color: view === value ? colors.actionPrimary : colors.textSecondary, fontWeight: view === value ? '700' : '400' }]}>{label}</Text>
            </Pressable>
          ))}
        </View>
        {view === 'recent' && recentSearches.length > 0 && (
          <View style={styles.recentSearchWrap}>
            <View style={styles.recentSearchHeader}>
              <Text style={[typography.supporting, { color: colors.textSecondary }]}>最近搜索</Text>
              <Pressable accessibilityLabel="清除最近搜索" accessibilityRole="button" onPress={clearRecentSearches} style={styles.clearSearch}>
                <Text style={[typography.supporting, { color: colors.actionPrimary }]}>清除</Text>
              </Pressable>
            </View>
            <ScrollView horizontal contentContainerStyle={styles.recentSearches} showsHorizontalScrollIndicator={false}>
              {recentSearches.map((item) => (
                <Pressable accessibilityLabel={`使用最近搜索 ${item}`} accessibilityRole="button" key={item} onPress={() => setQuery(item)} style={[styles.searchChip, { backgroundColor: colors.surfaceInset }]}>
                  <Text style={[typography.supporting, { color: colors.textPrimary }]}>{item}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        )}
        {!isLoading && view === 'results' && (query.trim() || activeCount > 0) ? (
          <Text accessibilityLiveRegion="polite" style={[styles.count, { color: colors.textSecondary }]}>{visibleExercises.length} 个动作</Text>
        ) : null}
      </View>
      <Animated.View testID="library-results-content" style={[styles.results, !reduced && {
        opacity: viewReveal.interpolate({ inputRange: [0, 1], outputRange: [0.74, 1] }),
        transform: [{ translateY: viewReveal.interpolate({ inputRange: [0, 1], outputRange: [spacing.xs, 0] }) }],
      }]}>
        <FlashList
          ref={listRef}
          automaticallyAdjustContentInsets={false}
          contentContainerStyle={{
            ...styles.list,
            paddingHorizontal: gutter,
            paddingBottom: screenBottomPadding(contentOverlay),
          }}
          data={visibleExercises}
          keyExtractor={(item) => item.id}
          keyboardDismissMode="on-drag"
          maintainVisibleContentPosition={{ disabled: true }}
          onCommitLayoutEffect={restoreAfterLayout}
          onContentSizeChange={restoreAfterLayout}
          onScroll={onScroll}
          onScrollBeginDrag={cancelRestore}
          ListEmptyComponent={
            view === 'recent' ? (
              <StatePanel title="还没有最近查看的动作" />
            ) : isLoading ? (
              <StatePanel kind="loading" message="正在读取本地动作资料。" title="加载动作库" />
            ) : view === 'recommended' ? (
              <StatePanel actionLabel="调整训练偏好" message="当前器械、场地和回避设置下暂无推荐动作。" onAction={() => router.push('/personalization')} title="暂无合适动作" />
            ) : scope && !hasMaterial ? (
              <StatePanel message="动作库暂未记录能明确对应此部位的动作。" title="暂无该部位的专项动作资料" />
            ) : scope ? (
              <StatePanel actionLabel="调整训练偏好" message="当前肌群目标、训练地点、器械或搜索条件下没有合适的动作。" onAction={() => router.push('/personalization')} title="暂无合适动作" />
            ) : (
              <StatePanel actionLabel="清空筛选" message="尝试更短的关键词，或减少器械、部位和难度条件。" onAction={clearConditions} title="没有找到匹配动作" />
            )
          }
          renderItem={({ item, index }) => (
            <ExerciseLibraryRow
              comparing={compareMode}
              exercise={item}
              first={index === 0}
              last={index === visibleExercises.length - 1}
              query={view === 'results' ? debouncedQuery : undefined}
              reason={recommendationReasons.get(item.id) ?? (getExerciseSourceConflict(item.id) ? '动作资料冲突待复核' : undefined)}
              reducedMotion={reduced}
              selected={compareIds.includes(item.id)}
              selectionLimitReached={selectionLimitReached}
            />
          )}
          showsVerticalScrollIndicator={false}
        />
      </Animated.View>
      {compareMode ? (
        <View
          onLayout={(event) => setCompareBarHeight(event.nativeEvent.layout.height)}
          style={[styles.compareBar, { width: Math.min(width, libraryWidth) - gutter * 2, bottom: overlayHeight + compareBarBottom, backgroundColor: colors.surfaceRaised, borderColor: colors.divider }]}
        >
          <Text accessibilityLiveRegion="polite" style={[styles.compareText, { color: colors.textPrimary }]}>
            已选 {compareIds.length} / {MAX_COMPARE_EXERCISES}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !canCompare }}
            disabled={!canCompare}
            onPress={() => router.push({ pathname: '/compare', params: { fromLibrary: '1' } })}
            style={[styles.compareAction, { backgroundColor: canCompare ? colors.actionPrimary : colors.surfaceInset }]}
          >
            <Text style={[styles.compareActionText, { color: canCompare ? colors.onActionPrimary : colors.textDisabled }]}>开始比较</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="退出比较模式" onPress={exitCompareMode} style={styles.exitCompare}>
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>退出</Text>
          </Pressable>
        </View>
      ) : null}
      <FilterModal filters={filters} onChange={setFilters} onClear={clearConditions} onClose={() => setFilterVisible(false)} showQuickFilters visible={filterVisible} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { width: '100%', maxWidth: libraryWidth, alignSelf: 'center', paddingTop: spacing.lg, gap: spacing.xs, zIndex: 2 },
  title: { ...typography.title, fontWeight: '800', marginBottom: spacing.sm },
  count: { ...typography.label, fontVariant: typography.metric.fontVariant, minHeight: 20 },
  headerActions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md, alignItems: 'center' },
  tool: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: touchTargets.android, maxWidth: '100%',
    paddingVertical: spacing.xs,
  },
  actionLabel: { ...typography.supporting, flexShrink: 1 },
  pressed: { opacity: 0.68 },
  scope: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, alignSelf: 'flex-start', flexWrap: 'wrap' },
  views: { flexDirection: 'row', gap: spacing.xs, flexWrap: 'wrap', borderBottomWidth: StyleSheet.hairlineWidth },
  view: { flex: 1, flexBasis: 76, minHeight: touchTargets.android, justifyContent: 'center', padding: spacing.xs },
  viewLabel: { ...typography.supporting, textAlign: 'center' },
  activeView: { position: 'absolute', bottom: 0, width: 24, height: 2, alignSelf: 'center', borderRadius: radii.pill },
  recentSearchWrap: { paddingBottom: spacing.sm },
  recentSearchHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  clearSearch: { minHeight: 44, paddingHorizontal: spacing.xs, justifyContent: 'center' },
  recentSearches: { gap: spacing.sm },
  searchChip: { paddingHorizontal: spacing.md, minHeight: 44, justifyContent: 'center', borderRadius: radii.control },
  results: { flex: 1, width: '100%', maxWidth: libraryWidth, alignSelf: 'center' },
  list: { paddingTop: spacing.sm },
  compareBar: { position: 'absolute', alignSelf: 'center', minHeight: minimumCompareBarHeight, borderRadius: radii.panel, borderWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm, paddingVertical: spacing.sm, paddingHorizontal: spacing.md },
  compareText: { ...typography.supporting, fontVariant: typography.metric.fontVariant, flexGrow: 1, flexShrink: 1 },
  compareAction: { minHeight: 44, borderRadius: radii.control, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, alignItems: 'center', justifyContent: 'center' },
  compareActionText: { ...typography.supporting, fontWeight: '600' },
  exitCompare: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
