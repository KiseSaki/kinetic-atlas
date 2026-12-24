import { StyleSheet, Text, View } from 'react-native';
import type { BackupImportSummary } from '@/services/backup-import-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

type ImportCounts = Pick<BackupImportSummary, 'added' | 'identical' | 'conflicts' | 'filtered'>;

const { spacing, typography } = appearanceTokens;

export function incrementalImportNotices(summary: BackupImportSummary) {
  const notices = [];
  if (summary.conflicts) notices.push('文件中的冲突项目会跳过，已有的本机版本会保留。');
  if (summary.blockedExerciseUses) notices.push(`文件中有 ${summary.blockedExerciseUses} 个计划或组合引用了有冲突的自定义动作。这些项目会跳过。`);
  if (summary.ignoresDraft) notices.push('文件中的训练草稿会跳过，本机草稿及已填组次保留。');
  if (summary.protectedDraftLogs) notices.push(`文件中有 ${summary.protectedDraftLogs} 条记录与本机草稿同源。这些记录会跳过，本机草稿可继续。`);
  if (summary.resumesPlan) notices.push(`本机没有计划，将接续文件中的当前计划「${summary.resumesPlan}」。`);
  if (summary.chatRemovals) notices.push(`文件中的会话删除记录会移除本机 ${summary.chatRemovals} 个对应会话。`);
  return notices;
}

function Counts({ counts, total = false }: { counts: ImportCounts; total?: boolean }) {
  const { theme: { colors } } = useAppearance();
  const metrics = [
    { label: '新增', value: counts.added },
    { label: '重复', value: counts.identical },
    { label: '冲突', value: counts.conflicts },
    { label: '删除过滤', value: counts.filtered },
  ];
  return (
    <View style={styles.counts}>
      {metrics.filter(({ value }) => total || value > 0).map(({ label, value }) => (
        <Text key={label} style={[total ? typography.body : typography.supporting, { color: total ? colors.textPrimary : colors.textSecondary }]}>
          {label} {value}
        </Text>
      ))}
    </View>
  );
}

export function BackupIncrementalPreview({ summary }: { summary: BackupImportSummary }) {
  const { theme: { colors } } = useAppearance();
  return (
    <View style={styles.group}>
      <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>增量导入预览</Text>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>添加核对通过的项目，保留本机已有计划进度和训练草稿。</Text>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>训练偏好、AI 与同步设置、浏览与搜索历史、动作对比和设备专有配置沿用本机内容。</Text>
      <Counts counts={summary} total />
      {summary.rows.map((row) => (
        <View key={row.label} style={styles.row}>
          <Text style={[typography.body, { color: colors.textPrimary }]}>{row.label}</Text>
          <Counts counts={row} />
        </View>
      ))}
      {incrementalImportNotices(summary).map((notice) => (
        <Text key={notice} style={[typography.supporting, { color: colors.textPrimary }]}>{notice}</Text>
      ))}
      {!summary.changed ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>按此预览增量导入，本机数据无变动。</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.sm },
  row: { gap: spacing.xs },
  counts: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md, rowGap: spacing.xs },
});
