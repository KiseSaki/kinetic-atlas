import { useRouter } from 'expo-router';
import { ArrowLeft, Plus } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { StatePanel } from '@/components/StatePanel';
import { colors, spacing, typography } from '@/theme/tokens';

export default function PlansScreen() {
  const router = useRouter();
  return (
    <Screen contentStyle={styles.screen}>
      <View style={styles.nav}>
        <Pressable accessibilityLabel="返回" onPress={() => router.back()} style={styles.navButton}><ArrowLeft color={colors.text} size={21} /></Pressable>
        <Text style={styles.navTitle}>我的计划</Text>
        <Pressable accessibilityLabel="创建计划" onPress={() => router.push('/plans/create')} style={styles.navButton}><Plus color={colors.signal} size={21} /></Pressable>
      </View>
      <View style={styles.header}>
        <Text style={styles.eyebrow}>TRAINING PLANS</Text>
        <Text style={styles.title}>循环训练计划</Text>
        <Text style={styles.intro}>创建一个三至七分化的计划，训练会按周期依次推进，不绑定自然周。</Text>
      </View>
      <StatePanel
        actionLabel="创建第一个计划"
        message="计划创建后，你可以在首页开始打卡，并在“我的”中查看周期进度与历史记录。"
        onAction={() => router.push('/plans/create')}
        title="还没有训练计划"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { paddingTop: spacing.sm },
  nav: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg },
  navButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navTitle: { ...typography.label, color: colors.textMuted, fontSize: 13 },
  header: { paddingHorizontal: spacing.lg, paddingTop: spacing.lg },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 31, marginTop: 4 },
  intro: { ...typography.body, color: colors.textMuted, fontSize: 12, lineHeight: 18, marginTop: spacing.sm, maxWidth: 520 },
});
