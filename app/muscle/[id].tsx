import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft, BadgeInfo, ChevronRight } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Chip } from '@/components/Chip';
import { ExerciseCard } from '@/components/ExerciseCard';
import { MuscleMap } from '@/components/MuscleMap';
import { Screen } from '@/components/Screen';
import { StatePanel } from '@/components/StatePanel';
import { exercises, muscleTaxonomy } from '@/data';
import { rankExercisesForMuscle } from '@/services/recommendation-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import type { NormalizedExercise, TrainingGoal } from '@/types/exercise';
import { goalLabels } from '@/utils/labels';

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

function visualMuscleId(id: string): string {
  if (['upper-chest', 'mid-chest', 'lower-chest'].includes(id)) return 'pectoralis-major';
  if (id === 'side-deltoid') return 'front-deltoid';
  if (id === 'rhomboids') return 'trapezius';
  if (id === 'glute-med') return 'glute-max';
  if (id === 'soleus') return 'gastrocnemius';
  if (id === 'transverse-abdominis') return 'rectus-abdominis';
  return id;
}

export default function MuscleDetailScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const muscle = muscleTaxonomy.find((item) => item.id === params.id);
  const profile = useUserStore((state) => state.profile);
  const [goal, setGoal] = useState<TrainingGoal>(profile.goal);
  const [category, setCategory] = useState<RankingCategory>('all');

  const ranked = useMemo(() => {
    if (!muscle) return [];
    return rankExercisesForMuscle(byCategory(exercises, category), muscle.aliases, goal, profile, 20);
  }, [category, goal, muscle, profile]);

  if (!muscle) return <Screen><StatePanel actionLabel="返回肌群" message="该肌群可能尚未加入增强分类。" onAction={() => router.replace('/muscles')} title="未找到肌群" /></Screen>;

  return (
    <Screen scroll contentStyle={styles.content}>
      <View style={styles.nav}>
        <Pressable accessibilityLabel="返回" onPress={() => router.back()} style={styles.back}><ArrowLeft color={colors.text} size={21} /></Pressable>
        <Text style={styles.navTitle}>肌群详情</Text><View style={styles.navSpace} />
      </View>
      <View style={styles.hero}>
        <View style={styles.heroCopy}>
          <View style={styles.enhanced}><BadgeInfo color={colors.cyan} size={14} /><Text style={styles.enhancedText}>动作知识增强数据</Text></View>
          <Text style={styles.title}>{muscle.zh}</Text>
          <Text style={styles.english}>{muscle.en}</Text>
          <View style={styles.fact}><Text style={styles.factLabel}>位置</Text><Text style={styles.factValue}>{muscle.location}</Text></View>
          <View style={styles.fact}><Text style={styles.factLabel}>主要功能</Text><Text style={styles.factValue}>{muscle.function}</Text></View>
        </View>
        <View style={styles.map}><MuscleMap compact primary={[visualMuscleId(muscle.id)]} side={muscle.side} /></View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionEyebrow}>GOAL</Text><Text style={styles.sectionTitle}>你现在更看重什么？</Text>
        <ScrollView horizontal contentContainerStyle={styles.chips} showsHorizontalScrollIndicator={false}>
          {goals.map((item) => <Chip key={item} label={goalLabels[item]} onPress={() => setGoal(item)} selected={goal === item} />)}
        </ScrollView>
      </View>
      <View style={styles.section}>
        <Text style={styles.sectionEyebrow}>RANKING</Text><Text style={styles.sectionTitle}>按训练方式查看</Text>
        <ScrollView horizontal contentContainerStyle={styles.chips} showsHorizontalScrollIndicator={false}>
          {categories.map((item) => <Chip key={item.id} label={item.label} onPress={() => setCategory(item.id)} selected={category === item.id} tone="cyan" />)}
        </ScrollView>
        <View style={styles.disclaimer}><Text style={styles.disclaimerText}>分数用于产品内排序，反映目标、器械与学习成本的适配度，不是医学或科研结论。</Text></View>
      </View>
      <View style={styles.resultsHeader}><Text style={styles.resultsTitle}>{goalLabels[goal]} · {categories.find((item) => item.id === category)?.label}</Text><Text style={styles.resultsCount}>{ranked.length} 项</Text></View>
      <View style={styles.results}>
        {ranked.length ? ranked.map((item, index) => (
          <View key={item.exercise.id} style={styles.rankItem}>
            <View style={styles.rankTop}>
              <Text style={styles.rankNumber}>{String(index + 1).padStart(2, '0')}</Text>
              <Text style={styles.limitation} numberOfLines={1}>{item.limitations[0] ? `局限：${item.limitations[0]}` : '适合在当前条件下逐步练习'}</Text>
              <ChevronRight color={colors.textDim} size={16} />
            </View>
            <ExerciseCard exercise={item.exercise} reason={item.reasons.join(' · ')} score={item.score} />
          </View>
        )) : <StatePanel message="这个细分肌群在当前数据与条件下没有足够匹配项。可以切换到综合推荐或调整个人器械。" title="暂无合适动作" />}
      </View>
      <View style={styles.notice}><Text style={styles.noticeTitle}>训练注意</Text><Text style={styles.noticeBody}>先用可控动作范围建立稳定轨迹，再逐步增加负荷。出现疼痛、麻木或明显关节不适时停止训练并咨询专业人员。</Text></View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  nav: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  back: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navTitle: { ...typography.label, color: colors.textMuted, fontSize: 13 },
  navSpace: { width: 42 },
  hero: { flexDirection: 'row', borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, overflow: 'hidden' },
  heroCopy: { flex: 1, padding: spacing.xl },
  enhanced: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  enhancedText: { ...typography.data, color: colors.cyan, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 33, marginTop: spacing.md },
  english: { ...typography.body, color: colors.textMuted, fontSize: 13, marginTop: 3 },
  fact: { marginTop: spacing.lg },
  factLabel: { ...typography.label, color: colors.signal, fontSize: 11 },
  factValue: { ...typography.body, color: colors.text, fontSize: 13, lineHeight: 19, marginTop: 4 },
  map: { width: '42%', maxWidth: 220, minWidth: 138, padding: spacing.sm, backgroundColor: colors.surfaceRaised },
  section: { marginTop: spacing.xxl },
  sectionEyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  sectionTitle: { ...typography.title, color: colors.text, fontSize: 21, marginTop: 4 },
  chips: { gap: spacing.sm, paddingTop: spacing.md, paddingRight: spacing.lg },
  disclaimer: { borderLeftWidth: 3, borderLeftColor: colors.cyan, paddingLeft: spacing.md, marginTop: spacing.md },
  disclaimerText: { ...typography.body, color: colors.textMuted, fontSize: 11, lineHeight: 17 },
  resultsHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: spacing.xxl, paddingBottom: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  resultsTitle: { ...typography.label, color: colors.text, fontSize: 14 },
  resultsCount: { ...typography.data, color: colors.textMuted, fontSize: 11 },
  results: { gap: spacing.lg, marginTop: spacing.lg },
  rankItem: { gap: spacing.sm },
  rankTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  rankNumber: { ...typography.data, color: colors.signal, fontSize: 12 },
  limitation: { ...typography.body, color: colors.textDim, fontSize: 10, flex: 1 },
  notice: { marginTop: spacing.xxl, borderRadius: radii.lg, padding: spacing.lg, backgroundColor: colors.signalSoft },
  noticeTitle: { ...typography.label, color: colors.signal, fontSize: 13 },
  noticeBody: { ...typography.body, color: colors.textMuted, fontSize: 12, lineHeight: 19, marginTop: spacing.sm },
});
