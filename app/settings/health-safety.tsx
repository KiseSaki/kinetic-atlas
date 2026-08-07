import { useRouter } from 'expo-router';
import { ArrowLeft, Stethoscope, TriangleAlert } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { colors, radii, spacing, typography } from '@/theme/tokens';

export default function HealthSafetyScreen() {
  const router = useRouter();
  return (
    <Screen scroll contentStyle={styles.content}>
      <View style={styles.nav}>
        <Pressable accessibilityLabel="返回" onPress={() => router.back()} style={styles.back}><ArrowLeft color={colors.text} size={21} /></Pressable>
        <Text style={styles.navTitle}>健康与安全说明</Text>
        <View style={styles.navSpace} />
      </View>

      <Text style={styles.eyebrow}>HEALTH & SAFETY</Text>
      <Text style={styles.title}>安全地使用训练工具</Text>
      <Text style={styles.intro}>本应用提供训练资料整理与记录功能，不能替代医生、物理治疗师或持证教练的个体化判断。</Text>

      <View style={styles.card}>
        <View style={styles.cardIcon}><Stethoscope color={colors.cyan} size={22} /></View>
        <Text style={styles.cardTitle}>非医疗建议</Text>
        <Text style={styles.cardBody}>应用中的动作说明、训练计划、AI 对话、BMI 和体重趋势仅为训练参考，不构成医学诊断、治疗承诺或康复处方。如果有伤病、慢性病或服药史，请在开始或调整训练前咨询专业医疗人员。</Text>
      </View>

      <View style={[styles.card, styles.warningCard]}>
        <View style={[styles.cardIcon, styles.warningIcon]}><TriangleAlert color={colors.signal} size={22} /></View>
        <Text style={styles.cardTitle}>出现不适时立即停止</Text>
        <Text style={styles.cardBody}>在训练过程中出现疼痛、麻木、眩晕、呼吸困难或既往伤病相关症状时，请立即停止训练并寻求专业医疗帮助。不要依赖应用中的任何内容自行判断伤情或推迟就医。</Text>
      </View>

      <View style={styles.card}>
        <View style={styles.cardIcon}><TriangleAlert color={colors.cyan} size={22} /></View>
        <Text style={styles.cardTitle}>动作与个体差异</Text>
        <Text style={styles.cardBody}>每个人的关节活动度、力量基础和身体结构不同。动作库中的标准动作不一定适合所有人，替代动作和进退阶建议仅供参考。学习新动作时建议在有经验的教练指导下进行。</Text>
      </View>

      <View style={styles.card}>
        <View style={styles.cardIcon}><TriangleAlert color={colors.cyan} size={22} /></View>
        <Text style={styles.cardTitle}>数据准确性</Text>
        <Text style={styles.cardBody}>训练记录中的次数、重量和组数均由你自行输入，应用不做强制校验。统计数据由历史记录实时重算，可能因录入误差或漏记而不精确。连续天数和容量趋势只作轻量反馈，不构成训练要求或评价标准。</Text>
      </View>

      <View style={styles.card}>
        <View style={styles.cardIcon}><TriangleAlert color={colors.cyan} size={22} /></View>
        <Text style={styles.cardTitle}>AI 内容限制</Text>
        <Text style={styles.cardBody}>AI 健身问答、计划生成和训练分析由 DeepSeek 模型提供，可能存在不准确或不适用于你个人情况的建议。AI 回复不替代专业教练指导，使用前请结合自身情况判断。</Text>
      </View>

      <Text style={styles.footer}>如需了解数据来源与版权信息，请查看&ldquo;数据来源与版权&rdquo;页面。</Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  nav: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  back: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navTitle: { ...typography.label, color: colors.textMuted, fontSize: 13 },
  navSpace: { width: 42 },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 32, marginTop: 4, maxWidth: 500 },
  intro: { ...typography.body, color: colors.textMuted, fontSize: 13, lineHeight: 21, marginTop: spacing.md, maxWidth: 560 },
  card: { marginTop: spacing.lg, padding: spacing.xl, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  warningCard: { borderColor: '#5E5425' },
  cardIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: '#183A3A', alignItems: 'center', justifyContent: 'center', marginBottom: spacing.lg },
  warningIcon: { backgroundColor: colors.signalSoft },
  cardTitle: { ...typography.title, color: colors.text, fontSize: 19 },
  cardBody: { ...typography.body, color: colors.textMuted, fontSize: 13, lineHeight: 21, marginTop: spacing.sm },
  footer: { ...typography.body, color: colors.textDim, fontSize: 12, lineHeight: 19, marginTop: spacing.xxl, textAlign: 'center' },
});
