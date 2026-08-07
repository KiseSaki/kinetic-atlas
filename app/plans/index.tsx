import { useRouter } from 'expo-router';
import { ArrowLeft, ChevronRight, Plus } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { StatePanel } from '@/components/StatePanel';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import type { TrainingPlan } from '@/types/training';

export default function PlansScreen() {
  const router = useRouter();
  const plans = useUserStore((state) => state.plans);
  const activePlanId = useUserStore((state) => state.activePlanId);
  const activatePlan = useUserStore((state) => state.activatePlan);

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
        <Text style={styles.intro}>训练按周期推进，不绑定自然周；完成一次打卡后进入下一练。</Text>
      </View>
      {plans.length ? (
        <View style={styles.list}>
          {plans.map((plan) => (
            <PlanCard
              active={plan.id === activePlanId}
              key={plan.id}
              onOpen={() => router.push(`/plans/${plan.id}`)}
              onToggleActive={() => activatePlan(plan.id === activePlanId ? null : plan.id)}
              plan={plan}
            />
          ))}
        </View>
      ) : (
        <StatePanel
          actionLabel="创建第一个计划"
          message="创建一份三至七分化的计划，每一练从动作库添加目标动作并设置组次。"
          onAction={() => router.push('/plans/create')}
          title="还没有训练计划"
        />
      )}
    </Screen>
  );
}

function PlanCard({ plan, active, onOpen, onToggleActive }: { plan: TrainingPlan; active: boolean; onOpen: () => void; onToggleActive: () => void }) {
  const current = plan.sessions[plan.currentSessionIndex];
  const progress = current ? `${plan.currentSessionIndex + 1} / ${plan.splitCount}` : '-';
  return (
    <View style={styles.card}>
      <Pressable accessibilityRole="button" onPress={onOpen} style={styles.cardMain}>
        <View style={styles.cardCopy}>
          <Text style={styles.planName}>{plan.name}</Text>
          <Text style={styles.planMeta}>第 {progress} 练 · 周期 {plan.cycleNumber} · {plan.splitCount} 分化</Text>
          {current ? <Text style={styles.planNext}>下一练：{current.name}</Text> : null}
        </View>
        <ChevronRight color={colors.textDim} size={18} />
      </Pressable>
      <Pressable
        accessibilityLabel={active ? '停用当前计划' : '启用计划'}
        accessibilityState={{ selected: active }}
        onPress={onToggleActive}
        style={[styles.activeButton, active && styles.activeButtonOn]}
      >
        <Text style={[styles.activeText, active && styles.activeTextOn]}>{active ? '已启用' : '启用'}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { paddingTop: spacing.sm },
  nav: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg },
  navButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navTitle: { ...typography.label, color: colors.textMuted, fontSize: 13 },
  header: { paddingHorizontal: spacing.lg, paddingTop: spacing.lg, paddingBottom: spacing.md },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 31, marginTop: 4 },
  intro: { ...typography.body, color: colors.textMuted, fontSize: 12, lineHeight: 18, marginTop: spacing.sm, maxWidth: 520 },
  list: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.md },
  card: { borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, padding: spacing.lg },
  cardMain: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  cardCopy: { flex: 1, minWidth: 0 },
  planName: { ...typography.title, color: colors.text, fontSize: 17 },
  planMeta: { ...typography.body, color: colors.textMuted, fontSize: 11, marginTop: 4 },
  planNext: { ...typography.label, color: colors.signal, fontSize: 11, marginTop: 6 },
  activeButton: { marginTop: spacing.md, height: 34, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.lg },
  activeButtonOn: { backgroundColor: colors.signal, borderColor: colors.signal },
  activeText: { ...typography.label, color: colors.textMuted, fontSize: 12 },
  activeTextOn: { color: colors.ink },
});
