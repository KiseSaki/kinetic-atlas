import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft, Plus, Trash2, X } from 'lucide-react-native';
import { type PropsWithChildren, useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { ExerciseImage } from '@/components/ExerciseImage';
import { exerciseTargetLabel } from '@/components/exercise-catalog-labels';
import { Screen } from '@/components/Screen';
import { StatePanel } from '@/components/StatePanel';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { MAX_COMPARE_EXERCISES, MIN_COMPARE_EXERCISES } from '@/services/compare-selection';
import { getExerciseSourceConflict } from '@/data';
import { recommendationEquipmentCondition, recommendationNotice, scoreExercise } from '@/services/recommendation-service';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { CatalogExercise } from '@/types/exercise';
import { difficultyLabels, equipmentLabel, exerciseTypeLabels, goalLabels } from '@/utils/labels';

const { layout, radii, spacing, touchTargets, typography } = appearanceTokens;

const facts = [
  { label: '主要目标', value: exerciseTargetLabel },
  { label: '器械', value: (exercise: CatalogExercise) => equipmentLabel(exercise.equipment) },
  { label: '难度', value: (exercise: CatalogExercise) => 'source' in exercise ? '未标注' : difficultyLabels[exercise.difficulty] },
  { label: '类型', value: (exercise: CatalogExercise) => exerciseTypeLabels[exercise.exerciseType] },
];

const metrics = [
  { key: 'stability', label: '稳定性' },
  { key: 'rangeOfMotion', label: '活动范围' },
  { key: 'progressiveOverload', label: '渐进负荷' },
  { key: 'equipmentAccess', label: '器械适配' },
  { key: 'lateralityFit', label: '侧别适配' },
] as const;

export default function CompareScreen() {
  const router = useRouter();
  const { fromLibrary } = useLocalSearchParams<{ fromLibrary?: string }>();
  const { width } = useWindowDimensions();
  const { theme: { colors } } = useAppearance();
  const { byId: exerciseById } = useExerciseCatalog();
  const compareIds = useUserStore((state) => state.compareIds);
  const profile = useUserStore((state) => state.profile);
  const toggleCompare = useUserStore((state) => state.toggleCompare);
  const clearCompare = useUserStore((state) => state.clearCompare);
  const items = useMemo(
    () => compareIds.map((id) => exerciseById.get(id)).filter((exercise) => exercise !== undefined),
    [compareIds, exerciseById],
  );
  const ratings = useMemo(() => items.map((exercise) => {
    if ('source' in exercise) return { exercise, rating: null, equipmentCondition: '', notice: '' };
    return {
      exercise,
      rating: getExerciseSourceConflict(exercise.id) ? null : scoreExercise(exercise, profile.goal, profile),
      equipmentCondition: recommendationEquipmentCondition(exercise, profile),
      notice: recommendationNotice(exercise, profile),
    };
  }), [items, profile]);
  const hasRatings = ratings.some(({ rating }) => rating !== null);
  const hasLimitations = hasRatings || ratings.some(({ notice }) => notice);
  const gutter = width <= layout.compactWidth ? spacing.lg : spacing.page;
  const contentWidth = Math.min(704, width - gutter * 2);
  const columnWidth = Math.min(224, Math.max(items.length === 3 ? 156 : 112,
    (contentWidth - (items.length - 1) * spacing.md) / Math.max(items.length, 1),
  ));
  const tableWidth = columnWidth * items.length + (items.length - 1) * spacing.md;
  const canCompare = items.length >= MIN_COMPARE_EXERCISES;
  const firstItem = items[0];

  function goBack() {
    if (router.canGoBack()) router.back();
    else router.replace('/library');
  }

  function selectMore() {
    if (fromLibrary === '1' && router.canGoBack()) router.back();
    else router.replace({ pathname: '/library', params: { compare: '1' } });
  }

  return (
    <Screen
      scroll
      contentStyle={styles.content}
      header={(
        <View style={[styles.nav, { paddingHorizontal: gutter }]}>
          <Pressable accessibilityRole="button" accessibilityLabel="返回" onPress={goBack} style={styles.iconButton}>
            <ArrowLeft color={colors.textPrimary} size={21} />
          </Pressable>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>动作比较</Text>
          {items.length > 0 && (
            <Pressable accessibilityRole="button" accessibilityLabel="清空比较" onPress={clearCompare} style={styles.iconButton}>
              <Trash2 color={colors.danger} size={18} />
            </Pressable>
          )}
        </View>
      )}
    >
      <View style={{ paddingHorizontal: gutter }}>
        <View style={styles.context}>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>
            {canCompare ? `训练目标 · ${goalLabels[profile.goal]}` : `已选 ${items.length} / ${MAX_COMPARE_EXERCISES}`}
          </Text>
          {canCompare && items.length < MAX_COMPARE_EXERCISES && (
            <Pressable accessibilityRole="button" onPress={selectMore} style={styles.more}>
              <Plus color={colors.actionPrimary} size={17} />
              <Text style={[typography.supporting, { color: colors.actionPrimary }]}>添加动作</Text>
            </Pressable>
          )}
          {items.length === MAX_COMPARE_EXERCISES && tableWidth > contentWidth && (
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>横滑查看全部</Text>
          )}
        </View>
        {canCompare ? (
          <ScrollView horizontal contentContainerStyle={styles.tableScroll}>
            <View style={{ width: tableWidth }}>
              <View style={styles.columns}>
                {items.map((exercise) => (
                  <CompareItem key={exercise.id} exercise={exercise} onRemove={() => toggleCompare(exercise.id)} />
                ))}
              </View>
              {hasRatings ? <CompareRow label="当前目标适配分">
                {ratings.map(({ exercise, rating, equipmentCondition }) => (
                  <Text key={exercise.id} style={[rating && !equipmentCondition ? typography.metric : typography.supporting, styles.cell, { color: colors.actionPrimary }]}>
                    {equipmentCondition ? '—' : rating?.score ?? '未评估'}
                  </Text>
                ))}
              </CompareRow> : null}
              {facts.map(({ label, value }) => (
                <CompareRow key={label} label={label}>
                  {items.map((exercise) => <Text key={exercise.id} style={[typography.body, styles.cell, { color: colors.textPrimary }]}>{value(exercise)}</Text>)}
                </CompareRow>
              ))}
              {hasRatings ? metrics.map(({ key, label }) => (
                <CompareRow key={key} label={label}>
                  {ratings.map(({ exercise, rating, equipmentCondition }) => (
                    <View key={exercise.id} style={styles.cell}>
                      {key === 'equipmentAccess' && equipmentCondition ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>见主要局限</Text> : rating ? <>
                        <Text style={[styles.metric, { color: colors.textPrimary }]}>{rating.breakdown[key]}</Text>
                        <View aria-hidden style={[styles.track, { backgroundColor: colors.divider }]}>
                          <View style={[styles.trackFill, { backgroundColor: colors.progress, width: `${rating.breakdown[key]}%` }]} />
                        </View>
                      </> : <Text style={[typography.supporting, { color: colors.textSecondary }]}>未评估</Text>}
                    </View>
                  ))}
                </CompareRow>
              )) : null}
              {hasRatings ? <CompareRow label="推荐理由">
                {ratings.map(({ exercise, rating, notice }) => (
                  <View key={exercise.id} style={styles.cell}>
                    {rating ? rating.reasons.filter((reason) => reason !== notice).map((reason) => <Text key={reason} style={[typography.supporting, { color: colors.textPrimary }]}>• {reason}</Text>)
                      : <Text style={[typography.supporting, { color: colors.textSecondary }]}>未评估</Text>}
                  </View>
                ))}
              </CompareRow> : null}
              {hasLimitations ? <CompareRow label="主要局限">
                {ratings.map(({ exercise, rating, notice }) => <Text key={exercise.id} style={[typography.supporting, styles.cell, { color: colors.textSecondary }]}>{notice || (rating ? rating.limitations[0] ?? '暂无明显局限记录' : '未评估')}</Text>)}
              </CompareRow> : null}
            </View>
          </ScrollView>
        ) : (
          <>
            {firstItem && <View style={styles.single}>
              <CompareItem exercise={firstItem} onRemove={() => toggleCompare(firstItem.id)} />
            </View>}
            <StatePanel
              actionLabel="去选择动作"
              message="选择 2 至 3 个动作。"
              onAction={selectMore}
              title={items.length ? '还差一个动作' : '先选择要比较的动作'}
            />
          </>
        )}
      </View>
    </Screen>
  );
}

function CompareItem({ exercise, onRemove }: { exercise: CatalogExercise; onRemove: () => void }) {
  const { theme: { colors } } = useAppearance();
  return (
    <View style={styles.cell}>
      <View style={styles.media}>
        <ExerciseImage containerStyle={styles.image} contentFit="contain" exercise={exercise} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`移出比较 ${exercise.chineseName}`}
          onPress={onRemove}
          style={[styles.iconButton, styles.remove, { backgroundColor: colors.surfaceRaised }]}
        >
          <X color={colors.textPrimary} size={16} />
        </Pressable>
      </View>
      <Text style={[styles.name, { color: colors.textPrimary }]}>{exercise.chineseName}</Text>
      {exercise.name ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>{exercise.name}</Text> : null}
    </View>
  );
}

function CompareRow({ label, children }: PropsWithChildren<{ label: string }>) {
  const { theme: { colors } } = useAppearance();
  return (
    <View style={[styles.row, { borderTopColor: colors.divider }]}>
      <Text accessibilityRole="header" style={[styles.label, { color: colors.textSecondary }]}>{label}</Text>
      <View style={styles.columns}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  nav: { width: '100%', maxWidth: 744, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingTop: spacing.lg },
  iconButton: { width: touchTargets.android, height: touchTargets.android, alignItems: 'center', justifyContent: 'center', borderRadius: radii.control },
  title: { ...typography.title, fontWeight: '800', flex: 1, minWidth: 0 },
  content: { width: '100%', maxWidth: 744, alignSelf: 'center' },
  context: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: spacing.md, minHeight: 44, marginBottom: spacing.sm },
  more: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: spacing.xs },
  tableScroll: { flexGrow: 1 },
  columns: { flexDirection: 'row', gap: spacing.md },
  cell: { flex: 1, minWidth: 0 },
  single: { flexDirection: 'row', maxWidth: 224 },
  media: { position: 'relative' },
  image: { width: '100%', aspectRatio: 1.2, borderRadius: radii.control },
  remove: { position: 'absolute', top: spacing.xs, right: spacing.xs },
  name: { ...typography.section, marginTop: spacing.sm },
  row: { paddingVertical: spacing.md, marginTop: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth },
  label: { ...typography.supporting, fontWeight: '600', marginBottom: spacing.xs },
  metric: { ...typography.body, fontVariant: typography.metric.fontVariant },
  track: { height: 4, marginTop: spacing.xs, borderRadius: 2, overflow: 'hidden' },
  trackFill: { height: '100%' },
});
