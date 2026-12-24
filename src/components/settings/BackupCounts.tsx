import { StyleSheet, Text, View } from 'react-native';
import { revisionSummaryText } from '@/components/training/workout-revision-summary';
import { summarizeBackup, type BackupDisclosure, type BackupFile } from '@/services/backup-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

export function formatSettingsTimestamp(value: string | null) {
  if (!value) return '未提供';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '未提供' : date.toLocaleString('zh-CN', { hour12: false });
}

export const backupPrivacyScope = '整机备份包含普通聊天和身体数据，不含临时提问、凭据、授权或自定义动作的私有备注。';

export function disclosureText({ chatSessions, bodyWeightRecords, chatSessionDeletions }: BackupDisclosure) {
  return `${chatSessions} 个聊天会话 · ${bodyWeightRecords} 条身体记录 · ${chatSessionDeletions} 条会话删除记录`;
}

export function BackupCounts({ title, backup, timestamp, showDraftNotice = true }: {
  title: string;
  backup: BackupFile;
  timestamp?: string;
  showDraftNotice?: boolean;
}) {
  const { theme: { colors } } = useAppearance();
  const { typography } = appearanceTokens;
  const summary = summarizeBackup(backup);
  return (
    <View style={styles.group}>
      <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>{title}</Text>
      {showDraftNotice && backup.data.activeWorkout?.pausedAt ? <Text style={[typography.supporting, { color: colors.actionPrimary }]}>含已暂停的训练草稿，恢复后仍暂停。</Text> : null}
      {timestamp ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>{timestamp}</Text> : null}
      <Text style={[typography.body, { color: colors.textPrimary }]}>
        {summary.plans} 个计划 · {backup.data.workoutCombinations.length} 个训练组合 · {summary.logs} 条训练记录 · {summary.customExercises} 个自定义动作
      </Text>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>
        {summary.skips} 条跳过 · {summary.favorites} 个收藏 · {revisionSummaryText(summary)}
      </Text>
      <Text style={[typography.supporting, { color: colors.textPrimary }]}>{disclosureText(summary)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({ group: { gap: appearanceTokens.spacing.xs } });
