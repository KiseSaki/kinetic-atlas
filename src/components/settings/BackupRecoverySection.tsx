import { ChevronDown, ChevronUp, History, type LucideIcon } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { PlanAction, PlanFeedback } from '@/components/plans/PlanPage';
import { BackupCounts, formatSettingsTimestamp } from '@/components/settings/BackupCounts';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import type { BackupRollbackPreview } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { spacing, touchTargets, typography } = appearanceTokens;

const recoveryReasons: Record<BackupRollbackPreview['reason'], string> = {
  incremental: '增量导入前',
  overwrite: '覆盖导入前',
  rollback: '上次回滚前',
  daily: '每日备份',
};

export function backupRecoveryLabel(preview: BackupRollbackPreview) {
  return `${formatSettingsTimestamp(preview.createdAt)} · ${recoveryReasons[preview.reason]}`;
}

export function BackupDisclosure({ title, subtitle, icon: Icon, expanded, disabled = false, onToggle, children, footer }: {
  title: string;
  subtitle: string;
  icon: LucideIcon;
  expanded: boolean;
  disabled?: boolean;
  onToggle: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const { theme: { colors } } = useAppearance();
  const Chevron = expanded ? ChevronUp : ChevronDown;
  return (
    <SurfaceGroup style={styles.section}>
      <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityHint={subtitle}
        accessibilityState={{ expanded, disabled }} aria-expanded={expanded} disabled={disabled} onPress={onToggle}
        style={({ pressed }) => [styles.heading, pressed && { backgroundColor: colors.surfaceInset }]}>
        <Icon size={20} color={colors.actionPrimary} accessible={false} />
        <View style={styles.title}>
          <Text style={[typography.section, { color: colors.textPrimary }]}>{title}</Text>
          <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.textSecondary }]}>{subtitle}</Text>
        </View>
        <Chevron size={18} color={colors.actionPrimary} accessible={false} />
      </Pressable>
      {expanded ? <View style={[styles.details, { borderTopColor: colors.divider }]}>{children}</View> : null}
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </SurfaceGroup>
  );
}

export function recoveryDeletionNotice({ chatRemovals, bodyWeightRemovals, combinationRemovals }: BackupRollbackPreview) {
  const excluded = [
    chatRemovals ? `${chatRemovals} 个会话` : null,
    bodyWeightRemovals ? `${bodyWeightRemovals} 条体重记录` : null,
    combinationRemovals ? `${combinationRemovals} 个训练组合` : null,
  ].filter(Boolean);
  return excluded.length ? `按本机已有删除记录过滤 ${excluded.join('、')}。` : null;
}

export function BackupRecoveryDetails({ preview, title }: { preview: BackupRollbackPreview; title: string }) {
  const { theme: { colors } } = useAppearance();
  const exclusions = recoveryDeletionNotice(preview);
  return (
    <>
      <BackupCounts title={title} backup={preview.backup} timestamp={backupRecoveryLabel(preview)} />
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>也会恢复训练偏好和草稿，继续保留本机已有删除记录。回滚前会先保存当前状态。</Text>
      {exclusions ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>{exclusions}</Text> : null}
      {preview.backup.data.activeWorkout && !preview.backup.data.activeWorkout.pausedAt
        ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>此恢复点含训练草稿。</Text> : null}
      {preview.hasLocalDraft ? <Text style={[typography.supporting, { color: colors.danger }]}>回滚会替换当前训练草稿和已填组次。</Text> : null}
      {preview.issue ? <PlanFeedback error message={preview.issue} /> : null}
    </>
  );
}

export function BackupRecoverySection({ expanded, disabled, loading, restoring, readFailed, restoreFailed, preview, warning, feedback,
  onToggle, onReload, onRestore }: {
  expanded: boolean;
  disabled: boolean;
  loading: boolean;
  restoring: boolean;
  readFailed: boolean;
  restoreFailed: boolean;
  preview: BackupRollbackPreview | null;
  warning: string | null;
  feedback: ReactNode;
  onToggle: () => void;
  onReload: () => void;
  onRestore: () => void;
}) {
  const { theme: { colors } } = useAppearance();
  return (
    <BackupDisclosure title="本机恢复点" subtitle="仅保存在这台设备，可恢复到上一个状态。" icon={History}
      expanded={expanded} disabled={disabled} onToggle={onToggle}
      footer={feedback || warning ? <>{feedback}{warning ? <PlanFeedback error message={warning} /> : null}</> : null}>
      {loading ? (
        <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.textSecondary }]}>正在读取恢复点…</Text>
      ) : preview ? (
        <>
          <BackupRecoveryDetails preview={preview} title="最近的恢复点" />
          <PlanAction tone="danger" disabled={disabled} onPress={onRestore}>
            {restoring ? '正在回滚…' : restoreFailed ? '重试回滚' : '回滚到此恢复点'}
          </PlanAction>
        </>
      ) : (
        <>
          {!readFailed ? <Text style={[typography.body, { color: colors.textSecondary }]}>还没有可用的恢复点。</Text> : null}
          <PlanAction disabled={disabled} onPress={onReload}>{readFailed ? '重试读取' : '重新读取'}</PlanAction>
        </>
      )}
    </BackupDisclosure>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: spacing.lg },
  heading: { flexDirection: 'row', alignItems: 'center', minHeight: touchTargets.android, padding: spacing.lg, gap: spacing.sm },
  title: { flex: 1, minWidth: 0, gap: spacing.xs },
  details: { gap: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: spacing.md, marginHorizontal: spacing.lg },
  footer: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md },
});
