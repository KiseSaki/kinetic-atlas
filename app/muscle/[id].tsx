import { useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronDown, ChevronRight } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Chip } from '@/components/Chip';
import { ExerciseLibraryRow } from '@/components/ExerciseLibraryRow';
import { MuscleMap } from '@/components/MuscleMap';
import { useReducedMotionPreference } from '@/components/navigation/use-pill-motion';
import { PageHeader } from '@/components/PageHeader';
import { Screen } from '@/components/Screen';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { StatePanel } from '@/components/StatePanel';
import { exercises, muscleTaxonomy } from '@/data';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { hasMuscleTrainingMaterial, rankAvailableMuscleExercises } from '@/services/muscle-training';
import { recommendationNotice } from '@/services/recommendation-service';
import { useUserStore } from '@/stores/user-store';
import type { AppearanceColors } from '@/theme/appearance';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { NormalizedExercise, TrainingGoal } from '@/types/exercise';
import { goalLabels } from '@/utils/labels';

const { spacing, typography, touchTargets } = appearanceTokens;
const goals: TrainingGoal[] = ['hypertrophy', 'strength', 'beginner', 'home', 'bodyweight', 'dumbbell', 'gym', 'isolation'];
type RankingCategory = 'all' | 'compound' | 'isolation' | 'beginner' | 'bodyweight' | 'dumbbell' | 'barbell' | 'machine';
const categories: { id: RankingCategory; label: string }[] = [
  { id: 'all', label: '综合推荐' }, { id: 'compound', label: '复合动作' }, { id: 'isolation', label: '孤立动作' },
  { id: 'beginner', label: '新手优先' }, { id: 'bodyweight', label: '徒手' }, { id: 'dumbbell', label: '哑铃' },
  { id: 'barbell', label: '杠铃' }, { id: 'machine', label: '器械' },
];

function byCategory(items: NormalizedExercise[], category: RankingCategory): NormalizedExercise[] {
  if (category === 'all') return items;
  if (category === 'compound' || category === 'isolation') return items.filter((item) => item.exerciseType === category);
  if (category === 'beginner') return items.filter((item) => item.difficulty === 'beginner');
  if (category === 'bodyweight') return items.filter((item) => item.equipment === 'body weight');
  if (category === 'dumbbell' || category === 'barbell') return items.filter((item) => item.equipment === category);
  return items.filter((item) => ['leverage machine', 'cable', 'smith machine', 'sled machine'].includes(item.equipment));
}

export default function MuscleDetailScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { fontScale } = useWindowDimensions();
  const { theme: { colors } } = useAppearance();
  const reduced = useReducedMotionPreference();
  const styles = useMemo(() => muscleStyles(colors), [colors]);
  const { selectable } = useExerciseCatalog();
  const muscle = muscleTaxonomy.find((item) => item.id === params.id);
  const custom = muscle ? selectable.filter((exercise) => 'source' in exercise && exercise.muscleId === muscle.id) : [];
  const profile = useUserStore((state) => state.profile);
  const [goal, setGoal] = useState<TrainingGoal>(profile.goal);
  const [category, setCategory] = useState<RankingCategory>('all');
  const [showFilters, setShowFilters] = useState(false);

  const ranked = useMemo(() => muscle ? rankAvailableMuscleExercises(byCategory(exercises, category), muscle, goal, profile, 20) : [],
    [category, goal, muscle, profile]);
  const hasMaterial = useMemo(() => muscle && hasMuscleTrainingMaterial(exercises, muscle), [muscle]);

  if (!muscle) return <Screen><StatePanel actionLabel="返回肌群" message="该肌群可能尚未加入增强分类。" onAction={() => router.replace('/muscles')} title="未找到肌群" /></Screen>;

  return (
    <Screen scroll layout="standard" contentStyle={styles.content}>
      <PageHeader title={muscle.zh} onBack={() => router.canGoBack() ? router.back() : router.replace('/muscles')} style={styles.header} />
      <SurfaceGroup style={[styles.hero, fontScale > 1.2 && styles.heroStacked]}>
        <View style={styles.heroCopy}>
          <Text style={styles.english}>{muscle.en}</Text>
          <Text style={styles.factValue}>{muscle.location}</Text>
          <Text style={styles.factValue}>{muscle.function}</Text>
        </View>
        <View style={styles.map}><MuscleMap compact primary={[muscle.id]} side={muscle.side} /></View>
      </SurfaceGroup>
      <SurfaceGroup>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: showFilters }} aria-expanded={showFilters}
          onPress={() => setShowFilters(!showFilters)} style={styles.filterToggle}>
          <View style={styles.filterCopy}>
            <Text style={styles.sectionTitle}>推荐条件</Text>
            <Text style={styles.resultsCount}>{goalLabels[goal]} · {categories.find((item) => item.id === category)?.label}</Text>
          </View>
          {showFilters ? <ChevronDown color={colors.textTertiary} size={18} /> : <ChevronRight color={colors.textTertiary} size={18} />}
        </Pressable>
        {showFilters && <View style={styles.filters}>
          <Text style={styles.resultsCount}>训练目标</Text>
          <ScrollView horizontal contentContainerStyle={styles.chips} showsHorizontalScrollIndicator={false}>
            {goals.map((item) => <Chip key={item} label={goalLabels[item]} onPress={() => setGoal(item)} selected={goal === item} />)}
          </ScrollView>
          <Text style={styles.resultsCount}>训练方式</Text>
          <ScrollView horizontal contentContainerStyle={styles.chips} showsHorizontalScrollIndicator={false}>
            {categories.map((item) => <Chip key={item.id} label={item.label} onPress={() => setCategory(item.id)} selected={category === item.id} />)}
          </ScrollView>
        </View>}
      </SurfaceGroup>
      <View style={styles.resultsHeader}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>推荐动作</Text>
        <Text style={styles.resultsCount}>{ranked.length} 项</Text>
      </View>
      <View style={styles.results}>
        {ranked.length ? ranked.map((item, index) => {
          const limitation = recommendationNotice(item.exercise, profile) || item.limitations[0];
          const reason = [`${item.score} 分`, ...item.reasons.filter((value) => value !== limitation), limitation].filter(Boolean).join(' · ');
          return <ExerciseLibraryRow key={item.exercise.id} exercise={item.exercise} reason={reason}
            first={index === 0} last={index === ranked.length - 1} reducedMotion={reduced} />;
        }) : hasMaterial ? (
          <StatePanel
            message="当前目标、训练地点和器械条件下没有匹配的动作。"
            title="暂无合适动作"
            actionLabel="调整训练偏好"
            onAction={() => router.push('/personalization')}
          />
        ) : <StatePanel message="动作库暂未记录能明确对应此部位的动作。" title="暂无该部位的专项动作资料" />}
      </View>
      {custom.length ? (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>已记录的自定义动作</Text>
          {custom.map((exercise, index) => <ExerciseLibraryRow key={exercise.id} exercise={exercise}
            first={index === 0} last={index === custom.length - 1} reducedMotion={reduced} />)}
        </View>
      ) : null}
      <View style={styles.section}>
        {ranked.length > 0 && <Text style={styles.resultsCount}>分数表示训练适配度，供应用内排序使用。</Text>}
        <Text style={styles.resultsCount}>出现疼痛、麻木或明显关节不适时停止训练，并咨询专业人员。</Text>
      </View>
    </Screen>
  );
}

function muscleStyles(colors: AppearanceColors) {
  return StyleSheet.create({
    content: { gap: spacing.lg },
    header: { marginBottom: 0 },
    hero: { flexDirection: 'row' },
    heroStacked: { flexDirection: 'column' },
    heroCopy: { flex: 1, minWidth: 0, padding: spacing.lg, gap: spacing.sm },
    english: { ...typography.supporting, color: colors.textSecondary },
    factValue: { ...typography.body, color: colors.textPrimary },
    map: { width: '34%', maxWidth: 156, padding: spacing.sm, alignSelf: 'center' },
    section: { gap: spacing.sm },
    sectionTitle: { ...typography.section, color: colors.textPrimary },
    chips: { gap: spacing.sm },
    filterToggle: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.lg },
    filterCopy: { flex: 1, minWidth: 0 },
    filters: { gap: spacing.sm, paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
    resultsHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm },
    resultsCount: { ...typography.supporting, color: colors.textSecondary },
    results: { marginTop: -spacing.sm },
  });
}
