import { CalendarDays, ChevronRight } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { PlanAction, PlanFeedback } from '@/components/plans/PlanPage';
import { BackupDisclosure, BackupRecoveryDetails } from '@/components/settings/BackupRecoverySection';
import { formatSettingsTimestamp } from '@/components/settings/BackupCounts';
import { BackupImportStaleError } from '@/services/backup-import-service';
import { toLocalDateKey } from '@/services/calendar-service';
import { DailyBackupChangedError, dailyBackupStorage, type DailyBackupInfo, type DailyBackupListing } from '@/services/daily-backup-storage';
import { useUserStore, type BackupRollbackPreview } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { radii, spacing, touchTargets, typography } = appearanceTokens;

const statusLabels = {
  idle: '最近七个自然日 · 仅保存在本机',
  saving: '正在检查今日备份…',
  saved: '今日备份已保存',
  present: '今日备份已保存',
  empty: '今天还没有可备份的训练数据',
  disabled: '自动备份已关闭',
  cleared: '今日归档已清理',
  error: '今日备份未完成',
};

const today = () => toLocalDateKey(new Date());

type DailyOperation = 'toggle' | 'clear' | 'check' | 'review' | 'restore';

export function DailyBackupSection({ disabled, run, confirmChange, restore }: {
  disabled: boolean;
  run: (task: () => Promise<void>) => Promise<void>;
  confirmChange: (title: string, notice: string) => Promise<boolean>;
  restore: (preview: BackupRollbackPreview) => Promise<boolean>;
}) {
  const { theme: { colors } } = useAppearance();
  const status = useUserStore((state) => state.dailyBackupStatus);
  const issue = useUserStore((state) => state.dailyBackupIssue);
  const checkDailyBackup = useUserStore((state) => state.checkDailyBackup);
  const previewDailyBackupRollback = useUserStore((state) => state.previewDailyBackupRollback);
  const [expanded, setExpanded] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [listResult, setListResult] = useState<{ key: string; listing: DailyBackupListing | null; error: string | null } | null>(null);
  const [operation, setOperation] = useState<DailyOperation | null>(null);
  const [selected, setSelected] = useState<{ point: DailyBackupInfo; preview: BackupRollbackPreview } | null>(null);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const listKey = `${refresh}:${status}`;
  const loading = expanded && listResult?.key !== listKey;
  const listing = listResult?.listing ?? null;
  const listError = loading ? null : listResult?.error;

  useEffect(() => {
    if (!expanded || status === 'saving') return;
    let current = true;
    void dailyBackupStorage.list(today()).then((archiveList) => {
      if (current) setListResult({ key: listKey, listing: archiveList, error: null });
    }, (error: unknown) => {
      if (current) setListResult({ key: listKey, listing: null, error: error instanceof Error ? error.message : '无法读取每日备份列表。' });
    });
    return () => { current = false; };
  }, [expanded, listKey, status]);

  const reload = () => setRefresh((value) => value + 1);
  const perform = (action: DailyOperation, task: () => Promise<void>) => void run(async () => {
    setOperation(action);
    setFeedback(null);
    try {
      await task();
    } catch (error) {
      setFeedback({ error: true, text: error instanceof Error ? error.message : '每日备份操作失败，请重试。' });
    } finally {
      setOperation(null);
    }
  });

  const toggle = (enabled: boolean) => perform('toggle', async () => {
    await dailyBackupStorage.setEnabled(enabled);
    await checkDailyBackup();
    reload();
    setFeedback({ error: false, text: enabled ? '已开启每日备份。' : '已关闭自动备份，现有归档仍可查看。' });
  });

  const clear = () => perform('clear', async () => {
    const notice = '清理只移除每日归档，主训练数据和导入前恢复点会保留。已开启自动备份时，下一自然日继续保存。';
    if (!await confirmChange('清理每日备份', notice)) return;
    await dailyBackupStorage.clear(today());
    setSelected(null);
    await checkDailyBackup();
    reload();
    setFeedback({ error: false, text: '已清理本机每日归档。' });
  });

  const review = (point: DailyBackupInfo) => perform('review', async () => {
    try {
      setSelected({ point, preview: await previewDailyBackupRollback(point) });
    } catch (error) {
      if (!(error instanceof DailyBackupChangedError)) throw error;
      reload();
      setFeedback({ error: true, text: '每日备份已变化，已刷新列表。请重新选择日期。' });
    }
  });

  const apply = () => {
    if (!selected) return;
    perform('restore', async () => {
      try {
        if (!await restore(selected.preview)) return;
        setSelected(null);
        setFeedback({ error: false, text: '已恢复每日备份。恢复前的数据可从「本机恢复点」撤回。' });
      } catch (error) {
        if (!(error instanceof BackupImportStaleError)) throw error;
        setSelected(null);
        reload();
        setFeedback({ error: true, text: '本机数据已变化，已刷新列表。请重新选择日期并核对预览。' });
      }
    });
  };

  const actionsDisabled = disabled || loading || status === 'saving';
  const currentStatus = listing?.enabled && status === 'disabled' ? 'idle' : status;
  const subtitle = listError || listing?.issue ? '归档有待核对'
    : listing && !listing.enabled ? statusLabels.disabled : listing?.clearedToday ? statusLabels.cleared : statusLabels[currentStatus];
  return (
    <BackupDisclosure title="每日备份" subtitle={subtitle} icon={CalendarDays}
      expanded={expanded} disabled={disabled} onToggle={() => { if (!expanded) reload(); setExpanded(!expanded); }}
      footer={feedback && !expanded ? <PlanFeedback error={feedback.error} message={feedback.text} /> : null}>
      {selected ? (
        <>
          <BackupRecoveryDetails preview={selected.preview} title={`${selected.point.date} 恢复预览`} />
          <PlanAction tone="danger" disabled={actionsDisabled} onPress={apply}>
            {operation === 'restore' ? '正在恢复…' : feedback?.error ? '重试恢复' : '恢复这天的备份'}
          </PlanAction>
          <PlanAction disabled={disabled} onPress={() => { setSelected(null); setFeedback(null); }}>返回每日备份列表</PlanAction>
        </>
      ) : (
        <>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>保留最近七个自然日。归档含身体数据和普通会话，仅保存在本机，卸载或清除应用数据可能丢失。长期留存可导出 JSON。</Text>
          {loading || (!listing && status === 'saving') ? (
            <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.textSecondary }]}>正在读取每日备份…</Text>
          ) : null}
          {operation === 'review' ? <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.textSecondary }]}>正在核验所选日期的备份…</Text> : null}
          {listError ? <PlanFeedback error message={listError} /> : null}
          {listing?.issue ? <PlanFeedback error message={listing.issue} /> : null}
          {issue && issue !== listing?.issue ? <PlanFeedback error message={issue} /> : null}
          {listError || listing?.issue ? <PlanAction disabled={actionsDisabled} onPress={reload}>重新读取每日备份</PlanAction> : null}
          {listing && !loading ? (
            <>
              {listing.clearedToday && listing.enabled ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>下一自然日继续自动备份。</Text> : null}
              {listing.points.length ? (
                <View style={[styles.list, { backgroundColor: colors.surfaceInset }]}>
                  {listing.points.map((point, index) => (
                    <Pressable key={point.date} accessibilityRole="button" accessibilityLabel={`预览 ${point.date} 的每日备份`}
                      accessibilityState={{ disabled: actionsDisabled }} disabled={actionsDisabled} onPress={() => review(point)}
                      style={({ pressed }) => [styles.row, index > 0 && styles.divider, { borderTopColor: colors.divider }, pressed && styles.pressed]}>
                      <View style={styles.rowCopy}>
                        <Text style={[typography.body, { color: actionsDisabled ? colors.textDisabled : colors.textPrimary }]}>{point.date} · {point.counts.logs} 条训练记录 · {point.counts.plans} 个计划</Text>
                        <Text style={[typography.supporting, { color: colors.textSecondary }]}>保存于 {formatSettingsTimestamp(point.createdAt)}</Text>
                      </View>
                      <ChevronRight size={17} color={actionsDisabled ? colors.textDisabled : colors.actionPrimary} accessible={false} />
                    </Pressable>
                  ))}
                </View>
              ) : <Text style={[typography.body, { color: colors.textSecondary }]}>暂无可用的每日备份。</Text>}
              <PlanAction disabled={actionsDisabled} onPress={() => toggle(!listing.enabled)}>
                {operation === 'toggle' ? '正在保存设置…' : listing.enabled ? '关闭自动备份' : '开启自动备份'}
              </PlanAction>
              {status === 'error' && listing.enabled && !listing.clearedToday ? (
                <PlanAction disabled={actionsDisabled} onPress={() => perform('check', async () => { await checkDailyBackup(); reload(); })}>重试今日备份</PlanAction>
              ) : null}
              {listing.points.length || listing.issue ? (
                <PlanAction tone="danger" disabled={actionsDisabled} onPress={clear}>{operation === 'clear' ? '正在清理…' : '清理每日备份'}</PlanAction>
              ) : null}
            </>
          ) : null}
        </>
      )}
      {feedback ? <PlanFeedback error={feedback.error} message={feedback.text} /> : null}
    </BackupDisclosure>
  );
}

const styles = StyleSheet.create({
  list: { paddingHorizontal: spacing.sm, borderRadius: radii.control },
  row: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  divider: { borderTopWidth: StyleSheet.hairlineWidth },
  rowCopy: { flex: 1, minWidth: 0, gap: spacing.xs },
  pressed: { opacity: 0.72 },
});
