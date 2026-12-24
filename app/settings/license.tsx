import { ChevronDown, ChevronUp, ExternalLink, ShieldCheck, TriangleAlert } from 'lucide-react-native';
import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { SettingsPage } from '@/components/settings/SettingsPage';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import licenseLines from '@/data/licenses/exercises-dataset.json';
import type { AppearanceColors } from '@/theme/appearance';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { iconSizes, spacing, touchTargets, typography } = appearanceTokens;
const upstreamLicense = licenseLines.join('\n');

export default function LicenseScreen() {
  const { theme: { colors } } = useAppearance();
  const [licenseExpanded, setLicenseExpanded] = useState(false);
  const LicenseChevron = licenseExpanded ? ChevronUp : ChevronDown;
  const styles = makeStyles(colors);
  return (
    <SettingsPage title="数据来源与版权" description="动作资料与媒体各有授权范围。">
      <SurfaceGroup style={styles.group}>
        <View style={styles.card}>
          <View style={styles.heading}>
            <ShieldCheck color={colors.actionPrimary} size={iconSizes.navigation} accessible={false} />
            <Text accessibilityRole="header" style={styles.cardTitle}>动作数据与说明文本</Text>
          </View>
          <Text style={styles.cardBody}>动作名称、分类、多语言说明及数据结构来自 exercises-dataset，按 MIT License 提供。</Text>
        </View>
        <View style={[styles.card, styles.divider]}>
          <View style={styles.heading}>
            <TriangleAlert color={colors.danger} size={iconSizes.navigation} accessible={false} />
            <Text accessibilityRole="header" style={styles.cardTitle}>图片与 GIF 媒体</Text>
          </View>
          <Text style={styles.cardBody}>媒体归 Gym visual 所有，正式版未随包分发。上游数据集的媒体有单独的授权与署名要求。使用前请核对条款并取得适用许可。</Text>
        </View>
      </SurfaceGroup>
      <SurfaceGroup style={styles.group}>
        <Pressable accessibilityRole="link" onPress={() => void Linking.openURL('https://github.com/hasaneyldrm/exercises-dataset')}
          style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
          <View style={styles.linkCopy}><Text style={styles.linkTitle}>数据集仓库</Text><Text style={styles.cardBody}>github.com/hasaneyldrm/exercises-dataset</Text></View>
          <ExternalLink color={colors.actionPrimary} size={iconSizes.inline} accessible={false} />
        </Pressable>
        <Pressable accessibilityRole="link" onPress={() => void Linking.openURL('https://gymvisual.com/content/3-terms-and-conditions-of-use')}
          style={({ pressed }) => [styles.link, styles.divider, pressed && styles.pressed]}>
          <View style={styles.linkCopy}><Text style={styles.linkTitle}>Gym visual 使用条款</Text><Text style={styles.cardBody}>媒体许可由权利方单独管理</Text></View>
          <ExternalLink color={colors.actionPrimary} size={iconSizes.inline} accessible={false} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: licenseExpanded }} aria-expanded={licenseExpanded}
          onPress={() => setLicenseExpanded((expanded) => !expanded)} style={({ pressed }) => [styles.link, styles.divider, pressed && styles.pressed]}>
          <View style={styles.linkCopy}><Text style={styles.linkTitle}>上游许可证原文</Text><Text style={styles.cardBody}>MIT License 与媒体例外</Text></View>
          <LicenseChevron color={colors.actionPrimary} size={iconSizes.inline} accessible={false} />
        </Pressable>
        {licenseExpanded && <View style={[styles.card, styles.divider]}><Text selectable style={styles.cardBody}>{upstreamLicense}</Text></View>}
      </SurfaceGroup>
      <SurfaceGroup style={styles.group}>
        <View style={styles.card}>
          <Text accessibilityRole="header" style={styles.cardTitle}>上游资料规模</Text>
          <View style={styles.auditGrid}><AuditItem label="动作" value="1,324" /><AuditItem label="图片引用" value="1,324" /><AuditItem label="GIF 引用" value="1,324" /><AuditItem label="语言" value="10" /></View>
        </View>
      </SurfaceGroup>
    </SettingsPage>
  );
}

function AuditItem({ label, value }: { label: string; value: string }) {
  const { theme: { colors } } = useAppearance();
  const styles = makeStyles(colors);
  return <View style={styles.auditItem}><Text style={styles.auditValue}>{value}</Text><Text style={styles.auditLabel}>{label}</Text></View>; }

const makeStyles = (colors: AppearanceColors) => StyleSheet.create({
  group: { marginTop: spacing.lg },
  card: { marginHorizontal: spacing.lg, paddingVertical: spacing.lg, gap: spacing.sm },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider },
  heading: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  cardTitle: { ...typography.section, color: colors.textPrimary, flexShrink: 1 },
  cardBody: { ...typography.supporting, color: colors.textSecondary },
  link: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: touchTargets.android, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  linkCopy: { flex: 1, minWidth: 0, gap: spacing.xs },
  linkTitle: { ...typography.body, color: colors.textPrimary, fontWeight: '500' },
  pressed: { backgroundColor: colors.surfaceInset },
  auditGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  auditItem: { flexBasis: '20%', flexGrow: 1, minWidth: 70 },
  auditValue: { ...typography.metric, color: colors.textPrimary },
  auditLabel: { ...typography.supporting, color: colors.textSecondary },
});
