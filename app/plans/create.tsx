import { useRouter } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { colors, spacing, typography } from '@/theme/tokens';

export default function CreatePlanScreen() {
  const router = useRouter();
  return (
    <Screen contentStyle={styles.screen}>
      <View style={styles.nav}>
        <Pressable accessibilityLabel="返回" onPress={() => router.back()} style={styles.navButton}><ArrowLeft color={colors.text} size={21} /></Pressable>
        <Text style={styles.navTitle}>创建计划</Text>
        <View style={styles.navSpace} />
      </View>
      <View style={styles.body}>
        <Text style={styles.title}>创建循环训练计划</Text>
        <Text style={styles.intro}>计划创建与编辑功能将在后续版本开放，敬请期待。</Text>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { paddingTop: spacing.sm },
  nav: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg },
  navButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navTitle: { ...typography.label, color: colors.textMuted, fontSize: 13 },
  navSpace: { width: 42 },
  body: { paddingHorizontal: spacing.lg, paddingTop: spacing.huge },
  title: { ...typography.display, color: colors.text, fontSize: 28 },
  intro: { ...typography.body, color: colors.textMuted, fontSize: 13, lineHeight: 20, marginTop: spacing.sm },
});
