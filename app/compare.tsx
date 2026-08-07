import { useRouter } from 'expo-router';
import { ArrowLeft, Plus, Trash2, X } from 'lucide-react-native';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ExerciseImage } from '@/components/ExerciseImage';
import { Screen } from '@/components/Screen';
import { StatePanel } from '@/components/StatePanel';
import { exerciseById } from '@/data';
import { scoreExercise } from '@/services/recommendation-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import { difficultyLabels, equipmentLabel, exerciseTypeLabels, goalLabels, targetLabel } from '@/utils/labels';

export default function CompareScreen() {
  const router = useRouter();
  const compareIds = useUserStore((state) => state.compareIds);
  const profile = useUserStore((state) => state.profile);
  const toggleCompare = useUserStore((state) => state.toggleCompare);
  const clearCompare = useUserStore((state) => state.clearCompare);
  const items = compareIds.map((id) => exerciseById.get(id)).filter((item) => item !== undefined);
  const ranked = items.map((exercise) => scoreExercise(exercise, profile.goal, profile));

  return (
    <Screen contentStyle={styles.screen}>
      <View style={styles.nav}>
        <Pressable accessibilityLabel="返回" onPress={() => router.back()} style={styles.navButton}><ArrowLeft color={colors.text} size={21} /></Pressable>
        <Text style={styles.navTitle}>动作比较</Text>
        <Pressable accessibilityLabel="清空比较" disabled={!items.length} onPress={clearCompare} style={styles.navButton}><Trash2 color={items.length ? colors.danger : colors.textDim} size={19} /></Pressable>
      </View>
      <View style={styles.header}>
        <Text style={styles.eyebrow}>HEAD TO HEAD</Text>
        <Text style={styles.title}>把差别摊开看</Text>
        <Text style={styles.intro}>当前目标：{goalLabels[profile.goal]}。分数会随“我的”页面中的器械和训练地点变化。</Text>
      </View>
      {items.length < 2 ? (
        <StatePanel actionLabel="去选择动作" message="加入两个或三个动作后，可以对比目标肌肉、器械、难度、稳定性、活动范围和目标适配度。" onAction={() => router.replace('/library')} title={items.length ? '还差一个动作' : '先加入要比较的动作'} />
      ) : (
        <ScrollView contentContainerStyle={styles.scroll} horizontal showsHorizontalScrollIndicator={false}>
          {ranked.map((item) => (
            <View key={item.exercise.id} style={styles.column}>
              <View style={styles.cardTop}>
                <ExerciseImage containerStyle={styles.image} exercise={item.exercise} />
                <Pressable accessibilityLabel="移出比较" onPress={() => toggleCompare(item.exercise.id)} style={styles.remove}><X color={colors.text} size={16} /></Pressable>
              </View>
              <Text numberOfLines={2} style={styles.name}>{item.exercise.chineseName}</Text>
              <Text numberOfLines={1} style={styles.english}>{item.exercise.name}</Text>
              <View style={styles.score}><Text style={styles.scoreNumber}>{item.score}</Text><Text style={styles.scoreLabel}>当前目标适配分</Text></View>
              <CompareFact label="主要目标" value={targetLabel(item.exercise.target)} />
              <CompareFact label="器械" value={equipmentLabel(item.exercise.equipment)} />
              <CompareFact label="难度" value={difficultyLabels[item.exercise.difficulty]} />
              <CompareFact label="类型" value={exerciseTypeLabels[item.exercise.exerciseType]} />
              <Metric label="稳定性" value={item.breakdown.stability} />
              <Metric label="活动范围" value={item.breakdown.rangeOfMotion} />
              <Metric label="渐进负荷" value={item.breakdown.progressiveOverload} />
              <Metric label="器械适配" value={item.breakdown.equipmentAccess} />
              <Metric label="侧别适配" value={item.breakdown.lateralityFit} />
              <View style={styles.reason}><Text style={styles.reasonLabel}>推荐理由</Text>{item.reasons.map((reason) => <Text key={reason} style={styles.reasonText}>• {reason}</Text>)}</View>
              <View style={styles.limit}><Text style={styles.limitLabel}>主要局限</Text><Text style={styles.limitText}>{item.limitations[0] ?? '暂无明显局限记录'}</Text></View>
            </View>
          ))}
          {items.length < 3 ? (
            <Pressable onPress={() => router.replace('/library')} style={styles.addColumn}><View style={styles.addIcon}><Plus color={colors.signal} size={24} /></View><Text style={styles.addText}>加入第三个动作</Text></Pressable>
          ) : null}
        </ScrollView>
      )}
    </Screen>
  );
}

function CompareFact({ label, value }: { label: string; value: string }) { return <View style={styles.fact}><Text style={styles.factLabel}>{label}</Text><Text style={styles.factValue}>{value}</Text></View>; }
function Metric({ label, value }: { label: string; value: number }) { return <View style={styles.metric}><View style={styles.metricTop}><Text style={styles.metricLabel}>{label}</Text><Text style={styles.metricValue}>{value}</Text></View><View style={styles.track}><View style={[styles.trackFill, { width: `${value}%` }]} /></View></View>; }

const styles = StyleSheet.create({
  screen: { paddingTop: spacing.sm },
  nav: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg },
  navButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navTitle: { ...typography.label, color: colors.textMuted, fontSize: 13 },
  header: { paddingHorizontal: spacing.lg, paddingTop: spacing.lg },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 31, marginTop: 4 },
  intro: { ...typography.body, color: colors.textMuted, fontSize: 12, lineHeight: 18, marginTop: spacing.sm, maxWidth: 520 },
  scroll: { gap: spacing.md, padding: spacing.lg, paddingBottom: spacing.xxl },
  column: { width: 286, borderRadius: radii.lg, padding: spacing.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  cardTop: { position: 'relative' },
  image: { width: '100%', aspectRatio: 1.2, borderRadius: radii.md },
  remove: { position: 'absolute', right: spacing.sm, top: spacing.sm, width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(10,12,14,0.78)', alignItems: 'center', justifyContent: 'center' },
  name: { ...typography.title, color: colors.text, fontSize: 18, marginTop: spacing.md },
  english: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 3 },
  score: { marginTop: spacing.lg, padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.signal, alignItems: 'center' },
  scoreNumber: { ...typography.data, color: colors.ink, fontSize: 32 },
  scoreLabel: { ...typography.label, color: '#5A4F19', fontSize: 9 },
  fact: { minHeight: 58, paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  factLabel: { ...typography.label, color: colors.textDim, fontSize: 9 },
  factValue: { ...typography.label, color: colors.text, fontSize: 13, marginTop: 5 },
  metric: { paddingTop: spacing.md },
  metricTop: { flexDirection: 'row', justifyContent: 'space-between' },
  metricLabel: { ...typography.label, color: colors.textMuted, fontSize: 10 },
  metricValue: { ...typography.data, color: colors.cyan, fontSize: 11 },
  track: { height: 4, borderRadius: 2, backgroundColor: colors.surfaceMuted, marginTop: spacing.sm, overflow: 'hidden' },
  trackFill: { height: '100%', borderRadius: 2, backgroundColor: colors.cyan },
  reason: { marginTop: spacing.lg, padding: spacing.md, backgroundColor: '#183A3A', borderRadius: radii.md },
  reasonLabel: { ...typography.label, color: colors.cyan, fontSize: 10, marginBottom: spacing.sm },
  reasonText: { ...typography.body, color: colors.text, fontSize: 11, lineHeight: 17 },
  limit: { marginTop: spacing.sm, padding: spacing.md, backgroundColor: colors.signalSoft, borderRadius: radii.md },
  limitLabel: { ...typography.label, color: colors.signal, fontSize: 10 },
  limitText: { ...typography.body, color: colors.textMuted, fontSize: 11, lineHeight: 17, marginTop: 4 },
  addColumn: { width: 180, minHeight: 260, borderRadius: radii.lg, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.border, alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  addIcon: { width: 54, height: 54, borderRadius: 27, backgroundColor: colors.signalSoft, alignItems: 'center', justifyContent: 'center' },
  addText: { ...typography.label, color: colors.textMuted, fontSize: 12 },
});
