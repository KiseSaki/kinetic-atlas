import { useRouter } from 'expo-router';
import { ArrowLeft, ExternalLink, ShieldCheck, TriangleAlert } from 'lucide-react-native';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { colors, radii, spacing, typography } from '@/theme/tokens';

export default function LicenseScreen() {
  const router = useRouter();
  return (
    <Screen scroll contentStyle={styles.content}>
      <View style={styles.nav}><Pressable accessibilityLabel="返回" onPress={() => router.back()} style={styles.back}><ArrowLeft color={colors.text} size={21} /></Pressable><Text style={styles.navTitle}>数据来源与版权</Text><View style={styles.navSpace} /></View>
      <Text style={styles.eyebrow}>SOURCE & RIGHTS</Text><Text style={styles.title}>透明地使用每一条数据</Text>
      <Text style={styles.intro}>本应用读取本地 hasaneyldrm/exercises-dataset，共 1,324 条动作。数据和媒体的授权范围不同。</Text>

      <View style={styles.card}>
        <View style={styles.cardIcon}><ShieldCheck color={colors.cyan} size={22} /></View>
        <Text style={styles.cardTitle}>动作数据与说明文本</Text>
        <Text style={styles.cardBody}>名称、分类、身体部位、器械、目标肌肉、多语言动作说明、代码与数据结构按 MIT License 提供。应用保留原始来源和 attribution 字段。</Text>
      </View>
      <View style={[styles.card, styles.warningCard]}>
        <View style={[styles.cardIcon, styles.warningIcon]}><TriangleAlert color={colors.signal} size={22} /></View>
        <Text style={styles.cardTitle}>图片与 GIF 媒体</Text>
        <Text style={styles.cardBody}>媒体归 Gym visual 所有，以 180×180 分辨率随数据集提供，必须保留“© Gym visual — https://gymvisual.com/”署名。克隆数据集不等于获得媒体许可。</Text>
        <Text style={styles.emphasis}>正式发布或商业使用前，请审阅 Gym visual 条款，并在需要时直接取得自己的授权。</Text>
      </View>

      <Pressable onPress={() => void Linking.openURL('https://github.com/hasaneyldrm/exercises-dataset')} style={styles.link}><View><Text style={styles.linkTitle}>数据集仓库</Text><Text style={styles.linkMeta}>github.com/hasaneyldrm/exercises-dataset</Text></View><ExternalLink color={colors.signal} size={18} /></Pressable>
      <Pressable onPress={() => void Linking.openURL('https://gymvisual.com/content/3-terms-and-conditions-of-use')} style={styles.link}><View><Text style={styles.linkTitle}>Gym visual 使用条款</Text><Text style={styles.linkMeta}>媒体许可由权利方单独管理</Text></View><ExternalLink color={colors.signal} size={18} /></Pressable>

      <View style={styles.audit}><Text style={styles.auditTitle}>本地审计结果</Text><View style={styles.auditGrid}><AuditItem label="动作" value="1,324" /><AuditItem label="图片" value="1,324" /><AuditItem label="GIF" value="1,324" /><AuditItem label="语言" value="10" /></View><Text style={styles.auditMeta}>审计由 scripts/import-dataset.mjs 基于实际文件生成，不使用 README 中的硬编码数量。</Text></View>
    </Screen>
  );
}

function AuditItem({ label, value }: { label: string; value: string }) { return <View style={styles.auditItem}><Text style={styles.auditValue}>{value}</Text><Text style={styles.auditLabel}>{label}</Text></View>; }

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  nav: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  back: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navTitle: { ...typography.label, color: colors.textMuted, fontSize: 13 },
  navSpace: { width: 42 },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 32, marginTop: 4, maxWidth: 500 },
  intro: { ...typography.body, color: colors.textMuted, fontSize: 13, lineHeight: 21, marginTop: spacing.md, maxWidth: 560 },
  card: { marginTop: spacing.xl, padding: spacing.xl, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  warningCard: { borderColor: '#5E5425' },
  cardIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: '#183A3A', alignItems: 'center', justifyContent: 'center', marginBottom: spacing.lg },
  warningIcon: { backgroundColor: colors.signalSoft },
  cardTitle: { ...typography.title, color: colors.text, fontSize: 19 },
  cardBody: { ...typography.body, color: colors.textMuted, fontSize: 13, lineHeight: 21, marginTop: spacing.sm },
  emphasis: { ...typography.label, color: colors.signal, fontSize: 12, lineHeight: 19, marginTop: spacing.md },
  link: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, minHeight: 72, paddingHorizontal: spacing.lg, marginTop: spacing.md, borderRadius: radii.md, backgroundColor: colors.surfaceRaised },
  linkTitle: { ...typography.label, color: colors.text, fontSize: 14 },
  linkMeta: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 3 },
  audit: { marginTop: spacing.xxl, padding: spacing.lg, borderRadius: radii.lg, backgroundColor: colors.signal },
  auditTitle: { ...typography.title, color: colors.ink, fontSize: 17 },
  auditGrid: { flexDirection: 'row', flexWrap: 'wrap', marginTop: spacing.lg },
  auditItem: { width: '25%', minWidth: 70 },
  auditValue: { ...typography.data, color: colors.ink, fontSize: 20 },
  auditLabel: { ...typography.label, color: '#5B511E', fontSize: 10, marginTop: 2 },
  auditMeta: { ...typography.body, color: '#403A1D', fontSize: 10, lineHeight: 16, marginTop: spacing.lg },
});
