import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft, Bookmark, CirclePause, CirclePlay, Info, Plus, RefreshCcw, Scale, ShieldAlert } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Chip } from '@/components/Chip';
import { ExerciseCard } from '@/components/ExerciseCard';
import { ExerciseImage } from '@/components/ExerciseImage';
import { MuscleMap } from '@/components/MuscleMap';
import { Screen } from '@/components/Screen';
import { StatePanel } from '@/components/StatePanel';
import { exerciseById, exercises, getExerciseEnrichment } from '@/data';
import { useExercise } from '@/hooks/use-exercises';
import { resolveGifUrl } from '@/services/media-resolver';
import { rankExercises } from '@/services/recommendation-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import type { NormalizedExercise } from '@/types/exercise';
import { bodyPartLabels, difficultyLabels, equipmentLabel, exerciseTypeLabels, lateralityLabels, targetLabel } from '@/utils/labels';

const targetToVisual: Record<string, string> = {
  pectorals: 'pectoralis-major', biceps: 'biceps', triceps: 'triceps', delts: 'front-deltoid', lats: 'latissimus',
  'upper back': 'trapezius', traps: 'trapezius', abs: 'rectus-abdominis', glutes: 'glute-max', quads: 'quadriceps',
  hamstrings: 'hamstrings', calves: 'gastrocnemius', forearms: 'forearms', spine: 'erector-spinae', adductors: 'adductors',
};

function relatedReason(current: NormalizedExercise, candidate: NormalizedExercise): string {
  if (candidate.target === current.target && candidate.equipment !== current.equipment) return `同练${targetLabel(current.target)}，改用${equipmentLabel(candidate.equipment)}`;
  if (candidate.movementPatterns.some((pattern) => current.movementPatterns.includes(pattern))) return `同属${candidate.movementPatterns[0] ?? '相近'}动作模式`;
  if (candidate.difficulty === 'beginner' && current.difficulty !== 'beginner') return '稳定性与学习成本更适合新手';
  return `可作为${targetLabel(current.target)}训练的动作变化`;
}

type AlternativeCategory = 'sameTarget' | 'samePattern' | 'beginner' | 'bodyweight' | 'dumbbell' | 'machine' | 'regression' | 'progression';

const alternativeCategories: { value: AlternativeCategory; label: string }[] = [
  { value: 'sameTarget', label: '同目标肌群' },
  { value: 'samePattern', label: '同动作模式' },
  { value: 'beginner', label: '新手友好' },
  { value: 'bodyweight', label: '无器械' },
  { value: 'dumbbell', label: '哑铃' },
  { value: 'machine', label: '固定器械' },
  { value: 'regression', label: '退阶' },
  { value: 'progression', label: '进阶' },
];

function alternativeReason(current: NormalizedExercise, candidate: NormalizedExercise, category: AlternativeCategory): string {
  if (category === 'regression') return '降低学习成本或稳定性要求，用于建立动作基础';
  if (category === 'progression') return '提高负荷、幅度或控制要求，用于继续进阶';
  if (category === 'beginner') return '同练目标肌群，动作稳定性和学习成本更适合新手';
  if (category === 'bodyweight') return '同练目标肌群，无需额外器械';
  if (category === 'dumbbell') return '同练目标肌群，改用可独立调节的哑铃';
  if (category === 'machine') return '同练目标肌群，借助器械获得更稳定的轨迹';
  return relatedReason(current, candidate);
}

export default function ExerciseDetailScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { data: exercise, isError, refetch } = useExercise(params.id);
  const [isPlaying, setIsPlaying] = useState(false);
  const [replayKey, setReplayKey] = useState(0);
  const [alternativeCategory, setAlternativeCategory] = useState<AlternativeCategory>('sameTarget');
  const favorites = useUserStore((state) => state.favorites);
  const compareIds = useUserStore((state) => state.compareIds);
  const profile = useUserStore((state) => state.profile);
  const toggleFavorite = useUserStore((state) => state.toggleFavorite);
  const toggleCompare = useUserStore((state) => state.toggleCompare);
  const addRecentViewed = useUserStore((state) => state.addRecentViewed);

  useEffect(() => { if (params.id) addRecentViewed(params.id); }, [addRecentViewed, params.id]);

  const enrichment = exercise ? getExerciseEnrichment(exercise) : undefined;
  const alternatives = useMemo(() => {
    if (!exercise || !enrichment) return [];
    const explicitIds = alternativeCategory === 'regression'
      ? enrichment.regressions
      : alternativeCategory === 'progression'
        ? enrichment.progressions
        : alternativeCategory === 'sameTarget'
          ? enrichment.alternatives
          : [];
    const explicit = explicitIds.map((id) => exerciseById.get(id)).filter((item) => item !== undefined);
    if (alternativeCategory === 'regression' || alternativeCategory === 'progression') {
      return rankExercises(explicit, profile.goal, profile, 6).map((item) => item.exercise);
    }

    const candidates = exercises.filter((item) => {
      if (item.id === exercise.id) return false;
      if (alternativeCategory === 'sameTarget') return item.target === exercise.target;
      if (alternativeCategory === 'samePattern') return item.movementPatterns.some((pattern) => exercise.movementPatterns.includes(pattern));
      if (alternativeCategory === 'beginner') return item.target === exercise.target && item.difficulty === 'beginner';
      if (alternativeCategory === 'bodyweight') return item.target === exercise.target && item.equipment === 'body weight';
      if (alternativeCategory === 'dumbbell') return item.target === exercise.target && item.equipment === 'dumbbell';
      return item.target === exercise.target && ['leverage machine', 'sled machine', 'smith machine', 'assisted'].includes(item.equipment);
    });
    const uniqueCandidates = [...new Map([...explicit, ...candidates].map((item) => [item.id, item])).values()];
    return rankExercises(uniqueCandidates, profile.goal, profile, 6).map((item) => item.exercise);
  }, [alternativeCategory, enrichment, exercise, profile]);

  if (isError) return <Screen><StatePanel actionLabel="重新读取" kind="error" message="动作元数据无法读取。" onAction={() => void refetch()} title="详情加载失败" /></Screen>;
  if (!exercise || !enrichment) return <Screen><StatePanel message="正在读取动作说明与增强信息。" title="加载动作" /></Screen>;

  const isFavorite = favorites.includes(exercise.id);
  const inCompare = compareIds.includes(exercise.id);
  const targetVisual = targetToVisual[exercise.target];
  const primaryVisual = targetVisual ? [targetVisual] : [];
  const secondaryVisual = exercise.secondaryMuscles.map((item) => targetToVisual[item]).filter((item): item is string => Boolean(item));
  const side: 'front' | 'back' = ['back', 'glutes', 'upper back', 'lats', 'hamstrings', 'traps', 'spine', 'triceps'].some((value) => [exercise.category, exercise.target].includes(value)) ? 'back' : 'front';
  const mediaSource = isPlaying ? `${resolveGifUrl(exercise)}?replay=${replayKey}` : undefined;

  return (
    <Screen scroll contentStyle={styles.content}>
      <View style={styles.nav}>
        <Pressable accessibilityLabel="返回" onPress={() => router.back()} style={styles.navButton}><ArrowLeft color={colors.text} size={21} /></Pressable>
        <View style={styles.navActions}>
          <Pressable accessibilityLabel={inCompare ? '移出比较' : '加入比较'} onPress={() => toggleCompare(exercise.id)} style={[styles.navButton, inCompare && styles.navButtonActive]}><Scale color={inCompare ? colors.ink : colors.text} size={19} /></Pressable>
          <Pressable accessibilityLabel={isFavorite ? '取消收藏' : '收藏'} onPress={() => toggleFavorite(exercise.id)} style={[styles.navButton, isFavorite && styles.navButtonActive]}><Bookmark color={isFavorite ? colors.ink : colors.text} fill={isFavorite ? colors.ink : 'none'} size={19} /></Pressable>
        </View>
      </View>

      <View style={styles.mediaCard}>
        <ExerciseImage
          key={`${exercise.id}-${isPlaying}-${replayKey}`}
          containerStyle={styles.media}
          contentFit={isPlaying ? 'contain' : 'cover'}
          exercise={exercise}
          showFailureText
          sourceOverride={mediaSource}
        />
        <View style={styles.mediaControls}>
          <Pressable onPress={() => setIsPlaying((value) => !value)} style={styles.playButton}>
            {isPlaying ? <CirclePause color={colors.ink} size={21} /> : <CirclePlay color={colors.ink} size={21} />}
            <Text style={styles.playText}>{isPlaying ? '暂停演示' : '播放 GIF'}</Text>
          </Pressable>
          {isPlaying ? <Pressable accessibilityLabel="重新播放" onPress={() => setReplayKey((value) => value + 1)} style={styles.replay}><RefreshCcw color={colors.text} size={18} /></Pressable> : null}
        </View>
        <Text style={styles.mediaNote}>默认显示静态图；GIF 仅在主动播放时加载。</Text>
      </View>

      <View style={styles.identity}>
        <View style={styles.confidenceRow}><View style={[styles.confidenceDot, enrichment.confidence === 'curated' && styles.confidenceCurated]} /><Text style={styles.confidenceText}>{enrichment.confidence === 'curated' ? '人工精选动作知识' : '规则推导信息'}</Text></View>
        <Text style={styles.title}>{exercise.chineseName}</Text>
        <Text style={styles.english}>{exercise.name}</Text>
        <View style={styles.chips}><Chip label={targetLabel(exercise.target)} selected /><Chip label={equipmentLabel(exercise.equipment)} /><Chip label={difficultyLabels[exercise.difficulty]} /><Chip label={exerciseTypeLabels[exercise.exerciseType]} tone="cyan" /></View>
      </View>

      <Section title="基础信息" eyebrow="PROFILE">
        <View style={styles.factGrid}>
          <Fact label="身体部位" value={bodyPartLabels[exercise.bodyPart] ?? exercise.bodyPart} />
          <Fact label="主要锻炼" value={targetLabel(exercise.target)} tone="primary" />
          <Fact label="辅助锻炼" value={exercise.secondaryMuscles.length ? exercise.secondaryMuscles.map(targetLabel).join('、') : '原始数据未列出'} tone="secondary" />
          <Fact label="器械" value={equipmentLabel(exercise.equipment)} />
          <Fact label="动作模式" value={exercise.movementPatterns.join('、')} />
          <Fact label="侧别" value={lateralityLabels[exercise.laterality]} />
        </View>
      </Section>

      <Section title="锻炼部位" eyebrow="MUSCLE LOAD">
        <View style={styles.muscleGrid}>
          <View style={styles.muscleMap}><MuscleMap compact primary={primaryVisual} secondary={secondaryVisual} side={side} stabilizers={[]} /></View>
          <View style={styles.legend}>
            <Legend color={colors.primaryMuscle} label="主要锻炼" value={targetLabel(exercise.target)} />
            <Legend color={colors.secondaryMuscle} label="辅助锻炼" value={exercise.secondaryMuscles.map(targetLabel).join('、') || '未列出'} />
            <Legend color={colors.stabilizerMuscle} label="稳定参与" value={enrichment.stabilizerMuscles.join('、') || '增强数据未覆盖'} />
            <View style={styles.infoLine}><Info color={colors.cyan} size={14} /><Text style={styles.infoText}>主要与辅助肌肉保留原始数据；稳定肌群来自增强层。</Text></View>
          </View>
        </View>
      </Section>

      <Section title="动作步骤" eyebrow="HOW TO">
        <View style={styles.steps}>
          {exercise.instructionSteps.zh.map((step, index) => (
            <View key={`${index}-${step.slice(0, 12)}`} style={styles.step}>
              <View style={styles.stepNumber}><Text style={styles.stepNumberText}>{String(index + 1).padStart(2, '0')}</Text></View>
              <Text style={styles.stepText}>{step}</Text>
            </View>
          ))}
        </View>
      </Section>

      <Section title="教练提示" eyebrow="COACHING CUES">
        <View style={styles.coachCard}>
          <View style={styles.breath}><Text style={styles.breathLabel}>呼吸</Text><Text style={styles.breathText}>{enrichment.breathing}</Text></View>
          {enrichment.tempoSuggestion ? <View style={styles.breath}><Text style={styles.breathLabel}>节奏</Text><Text style={styles.breathText}>{enrichment.tempoSuggestion}</Text></View> : null}
          {enrichment.coachingCues.map((cue, index) => <View key={cue} style={styles.cue}><Text style={styles.cueBullet}>{index + 1}</Text><Text style={styles.cueText}>{cue}</Text></View>)}
        </View>
      </Section>

      <Section title="常见错误" eyebrow="FIX IT">
        <View style={styles.mistakes}>
          {enrichment.commonMistakes.map((item) => (
            <View key={item.mistake} style={styles.mistake}>
              <View style={styles.mistakeTop}><ShieldAlert color={colors.danger} size={18} /><Text style={styles.mistakeTitle}>{item.mistake}</Text></View>
              <Text style={styles.mistakeReason}>为什么有问题：{item.reason}</Text>
              <Text style={styles.mistakeCorrection}>这样修正：{item.correction}</Text>
            </View>
          ))}
        </View>
      </Section>

      <Section title="替代动作" eyebrow="SWAP OPTIONS">
        <ScrollView horizontal contentContainerStyle={styles.alternativeFilters} showsHorizontalScrollIndicator={false}>
          {alternativeCategories.map((item) => <Chip key={item.value} label={item.label} onPress={() => setAlternativeCategory(item.value)} selected={alternativeCategory === item.value} />)}
        </ScrollView>
        {alternatives.length ? (
          <ScrollView horizontal contentContainerStyle={styles.alternatives} showsHorizontalScrollIndicator={false}>
            {alternatives.map((item) => <ExerciseCard compact exercise={item} key={item.id} reason={alternativeReason(exercise, item, alternativeCategory)} />)}
          </ScrollView>
        ) : <Text style={styles.noAlternatives}>当前动作的人工增强层尚未提供这一类关联动作。</Text>}
      </Section>

      <View style={styles.caution}>
        <ShieldAlert color={colors.signal} size={20} />
        <View style={styles.cautionCopy}><Text style={styles.cautionTitle}>安全与注意</Text>{enrichment.cautions.map((item) => <Text key={item} style={styles.cautionText}>{item}</Text>)}</View>
      </View>

      <View style={styles.attribution}>
        <Text style={styles.attributionTitle}>数据来源与媒体署名</Text>
        <Text style={styles.attributionText}>动作数据：hasaneyldrm/exercises-dataset · 媒体：{exercise.attribution || '原始记录未提供署名'}</Text>
        <Text style={styles.attributionText}>图片与 GIF 不适用数据集的 MIT 许可；正式发布前需另行确认媒体使用权。</Text>
      </View>

      {compareIds.length ? (
        <Pressable onPress={() => router.push('/compare')} style={styles.compareFooter}><Scale color={colors.ink} size={18} /><Text style={styles.compareFooterText}>比较已选动作（{compareIds.length}/3）</Text><Plus color={colors.ink} size={16} /></Pressable>
      ) : null}
    </Screen>
  );
}

function Section({ title, eyebrow, children }: { title: string; eyebrow: string; children: ReactNode }) {
  return <View style={styles.section}><Text style={styles.sectionEyebrow}>{eyebrow}</Text><Text style={styles.sectionTitle}>{title}</Text>{children}</View>;
}
function Fact({ label, value, tone }: { label: string; value: string; tone?: 'primary' | 'secondary' }) {
  return <View style={styles.fact}><Text style={styles.factLabel}>{label}</Text><Text style={[styles.factValue, tone === 'primary' && styles.factPrimary, tone === 'secondary' && styles.factSecondary]}>{value}</Text></View>;
}
function Legend({ color, label, value }: { color: string; label: string; value: string }) {
  return <View style={styles.legendRow}><View style={[styles.legendDot, { backgroundColor: color }]} /><View style={styles.legendCopy}><Text style={styles.legendLabel}>{label}</Text><Text style={styles.legendValue}>{value}</Text></View></View>;
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  nav: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  navButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navButtonActive: { backgroundColor: colors.signal },
  navActions: { flexDirection: 'row', gap: spacing.sm },
  mediaCard: { borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, padding: spacing.sm },
  media: { width: '100%', aspectRatio: 1.6, minHeight: 220, maxHeight: 470, borderRadius: radii.md },
  mediaControls: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm },
  playButton: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, height: 44, paddingHorizontal: spacing.lg, borderRadius: radii.pill, backgroundColor: colors.signal },
  playText: { ...typography.label, color: colors.ink, fontSize: 13 },
  replay: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  mediaNote: { ...typography.body, color: colors.textDim, textAlign: 'center', fontSize: 10, marginVertical: spacing.sm },
  identity: { marginTop: spacing.xl },
  confidenceRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  confidenceDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.textDim },
  confidenceCurated: { backgroundColor: colors.cyan },
  confidenceText: { ...typography.data, color: colors.textMuted, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 34, marginTop: spacing.sm },
  english: { ...typography.body, color: colors.textMuted, fontSize: 13, marginTop: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.lg },
  section: { marginTop: spacing.huge },
  sectionEyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  sectionTitle: { ...typography.title, color: colors.text, fontSize: 23, marginTop: 4, marginBottom: spacing.lg },
  factGrid: { flexDirection: 'row', flexWrap: 'wrap', borderTopWidth: 1, borderLeftWidth: 1, borderColor: colors.border, borderRadius: radii.md, overflow: 'hidden' },
  fact: { width: '50%', minHeight: 84, padding: spacing.md, borderRightWidth: 1, borderBottomWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  factLabel: { ...typography.label, color: colors.textDim, fontSize: 10 },
  factValue: { ...typography.label, color: colors.text, fontSize: 13, lineHeight: 19, marginTop: 6 },
  factPrimary: { color: colors.primaryMuscle },
  factSecondary: { color: colors.secondaryMuscle },
  muscleGrid: { flexDirection: 'row', gap: spacing.md },
  muscleMap: { width: '44%', maxWidth: 230 },
  legend: { flex: 1, justifyContent: 'center', gap: spacing.lg, paddingVertical: spacing.md },
  legendRow: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
  legendDot: { width: 10, height: 10, borderRadius: 5, marginTop: 4 },
  legendCopy: { flex: 1 },
  legendLabel: { ...typography.label, color: colors.text, fontSize: 12 },
  legendValue: { ...typography.body, color: colors.textMuted, fontSize: 11, lineHeight: 16, marginTop: 3 },
  infoLine: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start', paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.border },
  infoText: { ...typography.body, color: colors.textDim, fontSize: 10, lineHeight: 15, flex: 1 },
  steps: { gap: spacing.md },
  step: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start', paddingBottom: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  stepNumber: { width: 34, height: 34, borderRadius: 12, backgroundColor: colors.signalSoft, alignItems: 'center', justifyContent: 'center' },
  stepNumberText: { ...typography.data, color: colors.signal, fontSize: 11 },
  stepText: { ...typography.body, flex: 1, color: colors.text, fontSize: 14, lineHeight: 22 },
  coachCard: { borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, padding: spacing.lg, gap: spacing.md },
  breath: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start', paddingBottom: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  breathLabel: { ...typography.data, color: colors.signal, fontSize: 11, width: 40 },
  breathText: { ...typography.body, color: colors.textMuted, fontSize: 12, lineHeight: 18, flex: 1 },
  cue: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  cueBullet: { ...typography.data, color: colors.ink, fontSize: 10, width: 22, height: 22, textAlign: 'center', lineHeight: 22, borderRadius: 11, backgroundColor: colors.cyan, overflow: 'hidden' },
  cueText: { ...typography.body, color: colors.text, fontSize: 13, lineHeight: 20, flex: 1 },
  mistakes: { gap: spacing.md },
  mistake: { padding: spacing.lg, borderRadius: radii.md, backgroundColor: colors.surface, borderLeftWidth: 3, borderLeftColor: colors.danger },
  mistakeTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  mistakeTitle: { ...typography.title, color: colors.text, fontSize: 15 },
  mistakeReason: { ...typography.body, color: colors.textMuted, fontSize: 12, lineHeight: 19, marginTop: spacing.md },
  mistakeCorrection: { ...typography.label, color: colors.cyan, fontSize: 12, lineHeight: 19, marginTop: spacing.sm },
  alternatives: { gap: spacing.md, paddingRight: spacing.lg },
  alternativeFilters: { gap: spacing.sm, paddingRight: spacing.lg, paddingBottom: spacing.md },
  noAlternatives: { ...typography.body, color: colors.textMuted, fontSize: 12, lineHeight: 19, padding: spacing.lg, borderRadius: radii.md, backgroundColor: colors.surface },
  caution: { marginTop: spacing.huge, flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start', padding: spacing.lg, borderRadius: radii.lg, backgroundColor: colors.signalSoft },
  cautionCopy: { flex: 1 },
  cautionTitle: { ...typography.title, color: colors.signal, fontSize: 15 },
  cautionText: { ...typography.body, color: colors.textMuted, fontSize: 12, lineHeight: 19, marginTop: spacing.sm },
  attribution: { marginTop: spacing.xl, paddingTop: spacing.lg, borderTopWidth: 1, borderTopColor: colors.border },
  attributionTitle: { ...typography.label, color: colors.text, fontSize: 12 },
  attributionText: { ...typography.body, color: colors.textDim, fontSize: 10, lineHeight: 16, marginTop: 5 },
  compareFooter: { height: 52, marginTop: spacing.xl, borderRadius: radii.md, backgroundColor: colors.signal, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  compareFooterText: { ...typography.label, color: colors.ink, fontSize: 13 },
});
