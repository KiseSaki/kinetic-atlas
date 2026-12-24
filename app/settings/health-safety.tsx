import { TriangleAlert } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';
import { SettingsPage } from '@/components/settings/SettingsPage';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { spacing, typography, iconSizes } = appearanceTokens;
const topics = [
  {
    title: '非医疗建议',
    copy: '应用中的动作说明、训练计划、AI 对话、BMI 和体重趋势仅为训练参考，不构成医学诊断、治疗承诺或康复处方。如果有伤病、慢性病或服药史，请在开始或调整训练前咨询专业医疗人员。',
  },
  {
    title: '出现不适时立即停止',
    copy: '在训练过程中出现疼痛、麻木、眩晕、呼吸困难或既往伤病相关症状时，请立即停止训练并寻求专业医疗帮助。不要依赖应用中的任何内容自行判断伤情或推迟就医。',
    warning: true,
  },
  {
    title: '动作与个体差异',
    copy: '每个人的关节活动度、力量基础和身体结构不同。动作库中的标准动作不一定适合所有人，替代动作和进退阶建议仅供参考。学习新动作时建议在有经验的教练指导下进行。',
  },
  {
    title: '数据准确性',
    copy: '训练记录中的次数、重量和组数均由你自行输入，应用不做强制校验。统计数据由历史记录实时重算，可能因录入误差或漏记而不精确。连续天数和容量趋势只作轻量反馈，不构成训练要求或评价标准。',
  },
  {
    title: 'AI 内容限制',
    copy: 'AI 健身问答、计划生成和训练分析由你在 AI 设置中选择的服务提供，可能存在不准确或不适用于你个人情况的建议。AI 回复不替代专业教练指导，使用前请结合自身情况判断。',
  },
];

export default function HealthSafetyScreen() {
  const { theme: { colors } } = useAppearance();
  return (
    <SettingsPage title="健康与安全说明" description="本应用提供训练资料整理与记录功能，不能替代医生、物理治疗师或持证教练的个体化判断。">

      {topics.map(({ title, copy, warning }) => {
        const Container = warning ? SurfaceGroup : View;
        return (
          <Container key={title} style={[styles.section, warning && styles.warning]}>
            <View style={styles.heading}>
              {warning && <TriangleAlert color={colors.danger} size={iconSizes.navigation} accessible={false} />}
              <Text accessibilityRole="header" style={[styles.headingText, { color: warning ? colors.danger : colors.textPrimary }]}>
                {title}
              </Text>
            </View>
            <Text style={[typography.body, { color: colors.textSecondary }]}>{copy}</Text>
          </Container>
        );
      })}

      <Text style={[styles.footer, { color: colors.textSecondary }]}>如需了解数据来源与版权信息，请查看“数据来源与版权”页面。</Text>
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.sm, marginTop: spacing.lg },
  warning: { padding: spacing.lg },
  heading: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  headingText: { ...typography.section, flexShrink: 1 },
  footer: { ...typography.supporting, marginTop: spacing.xl },
});
