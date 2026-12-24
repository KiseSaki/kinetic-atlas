import { ClipboardCheck } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { BackupDisclosure } from '@/components/settings/BackupRecoverySection';
import { selectBackupHealth, useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { spacing, typography } = appearanceTokens;

export function BackupHealthSection() {
  const [expanded, setExpanded] = useState(false);
  return (
    <BackupDisclosure title="数据健康检查" subtitle="查看训练缺项和修订状态" icon={ClipboardCheck}
      expanded={expanded} onToggle={() => setExpanded(!expanded)}>
      <HealthDetails />
    </BackupDisclosure>
  );
}

function HealthDetails() {
  const { theme: { colors } } = useAppearance();
  const health = useUserStore(selectBackupHealth);
  return (
    <>
      <Text style={[typography.body, { color: colors.textPrimary }]}>{health.logs} 场有效训练 · {health.incompleteLogs} 场有缺项</Text>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>缺项表示训练成绩未完整记录。每日归档的读取和校验问题会在每日备份中提示。</Text>
      <View style={styles.group}>
        <Text style={[typography.body, { color: colors.textPrimary }]}>逐组缺项 · {health.missingSets} 组</Text>
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>缺重量 {health.missingWeightSets} 组 · 缺次数 {health.missingRepSets} 组</Text>
      </View>
      <View style={styles.group}>
        <Text style={[typography.body, { color: colors.textPrimary }]}>旧记录无逐组明细 · {health.legacySummaryRows} 项</Text>
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>汇总缺重量 {health.missingSummaryWeights} 项 · 汇总缺次数 {health.missingSummaryReps} 项</Text>
      </View>
      <View style={styles.group}>
        <Text style={[typography.body, { color: colors.textPrimary }]}>修订状态</Text>
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>待处理冲突 {health.revisionConflicts} 场 · 修订诊断 {health.revisionDiagnostics} 项</Text>
        {health.duplicateLogs ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>发现 {health.duplicateLogs} 个重复的记录标识，相关记录未计入。</Text> : null}
      </View>
    </>
  );
}

const styles = StyleSheet.create({ group: { gap: spacing.xs } });
