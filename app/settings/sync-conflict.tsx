import { useFocusEffect, useRouter } from 'expo-router';
import { CloudDownload, CloudUpload, RefreshCcw } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { PlanAction, PlanFeedback } from '@/components/plans/PlanPage';
import { BackupCounts, backupPrivacyScope, formatSettingsTimestamp } from '@/components/settings/BackupCounts';
import { SettingsPage } from '@/components/settings/SettingsPage';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { SyncDraftComparison, useSyncOperation } from '@/components/settings/SyncDraftDecision';
import { deletionImpactText, downloadSync, mergeSync, overwriteImpact, readSyncPreview, remoteVersionText, uploadSync, type SyncPreview } from '@/components/settings/sync-actions';
import { chatDeletionImpact } from '@/services/backup-service';
import { BODY_WEIGHT_SOURCE_LABELS } from '@/services/body-weight-service';
import { getActiveSyncConfig, missingRemoteVersion, probeRemoteFile, SyncDraftCancelledError } from '@/services/sync-service';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { typography, spacing } = appearanceTokens;

export default function SyncConflictScreen() {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const lastSyncedAt = useUserStore((state) => state.lastSyncedAt);
  const config = getActiveSyncConfig();
  const [review, setReview] = useState<SyncPreview | null>(null);
  const { busy, run, feedback } = useSyncOperation(config, setReview);
  const back = () => router.canGoBack() ? router.back() : router.replace('/settings/sync');
  useFocusEffect(useCallback(() => () => setReview(null), []));

  const load = () => run('read', async ({ isCurrent }) => {
    if (!config) return;
    setReview(null);
    const info = await probeRemoteFile(config);
    if (!isCurrent()) return;
    if (!info.exists) throw new Error('远程尚无备份。可返回同步页面上传本机备份。');
    const preview = await readSyncPreview(config, info.lastModified);
    if (isCurrent()) setReview(preview);
  });

  const apply = (action: 'upload' | 'download' | 'merge') => run(action, async (request) => {
    if (!config || !review) return;
    try {
      const perform = { upload: uploadSync, download: downloadSync, merge: mergeSync }[action];
      const result = await perform(config, request, review);
      if (result && request.isCurrent()) setReview(null);
      return result;
    } catch (error) {
      if (request.isCurrent() && !(error instanceof SyncDraftCancelledError)) setReview(null);
      throw error;
    }
  });

  const notice = [typography.supporting, { color: colors.textSecondary }];
  return (
    <SettingsPage title="处理同步冲突" description="比较两端备份，再选择覆盖或合并。" onBack={back}>
      <View style={styles.section}>
        {!config ? (
          <>
            <PlanFeedback error message="未找到当前会话的 WebDAV 配置。" />
            <PlanAction tone="primary" onPress={() => router.replace('/settings/sync')}>前往同步设置</PlanAction>
          </>
        ) : (
          <>
            <Text style={notice}>{lastSyncedAt ? `上次同步 ${formatSettingsTimestamp(lastSyncedAt)}` : '本机尚未与远程同步'}</Text>
            <Text style={notice}>{backupPrivacyScope}</Text>
            <PlanAction icon={CloudDownload} disabled={!!busy} tone={review ? 'secondary' : 'primary'} onPress={load}>
              {busy ? '正在处理…' : review ? '重新读取两端' : '读取两端备份'}
            </PlanAction>
          </>
        )}
        {feedback}
        {review ? (
          <>
            {review.comparison ? (
              <View style={styles.group}>
                <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>训练草稿</Text>
                <SyncDraftComparison comparison={review.comparison} />
              </View>
            ) : null}
            {review.bodyWeightConflicts.length > 0 && (
              <SurfaceGroup style={styles.panel}>
                <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>体重更正待核对</Text>
                {review.bodyWeightConflicts.map(({ local, remote }) => (
                  <View key={local.id} style={styles.group}>
                    <Text style={[typography.body, { color: colors.textPrimary }]}>{local.localDate} 的体重</Text>
                    <Text style={notice}>本机 · {local.weightKg.toFixed(1)} kg · {BODY_WEIGHT_SOURCE_LABELS[local.source]}</Text>
                    <Text style={notice}>远端 · {remote.weightKg.toFixed(1)} kg · {BODY_WEIGHT_SOURCE_LABELS[remote.source]}{remote.localDate === local.localDate ? '' : ` · ${remote.localDate}`}</Text>
                  </View>
                ))}
                <Text style={notice}>请重新读取核对，或在下方明确选择保留哪一端。覆盖同时影响训练备份。</Text>
              </SurfaceGroup>
            )}
            <SurfaceGroup style={styles.panel}>
              <BackupCounts title="本机数据" backup={review.local} />
              <BackupCounts title="远程备份" backup={review.remote}
                timestamp={remoteVersionText(review.remoteModified ?? review.remote.exportedAt, review.version)} />
              <BackupCounts title={review.bodyWeightConflicts.length ? '可合并数据预览' : '合并后预览'} backup={review.merged} />
              <Text style={[typography.body, { color: colors.textPrimary }]}>{deletionImpactText(chatDeletionImpact(review.local.data, review.remote.data))}</Text>
            </SurfaceGroup>
            <Text style={notice}>两端的会话、组合和体重删除记录都会保留。下载只更新本机，合并或上传后其他设备才能同步删除。合并时可单独选择如何保留不同的训练草稿。</Text>
            {!review.version && <Text style={notice}>{missingRemoteVersion}</Text>}
            <PlanAction icon={RefreshCcw} tone="primary" disabled={!!busy || !review.version || review.bodyWeightConflicts.length > 0} onPress={() => void apply('merge')}>合并本地和远程</PlanAction>
            <SurfaceGroup style={styles.panel}>
              <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>覆盖操作</Text>
              <Text style={[typography.supporting, { color: colors.danger }]}>覆盖会替换目标端的整份训练数据，未合并的记录和更正会丢失。</Text>
              {review.comparison ? <Text style={notice}>{overwriteImpact(review.comparison, '远端')}</Text> : null}
              <PlanAction icon={CloudUpload} tone="danger" disabled={!!busy || !review.version || !!review.comparison?.local?.logId}
                onPress={() => void apply('upload')}>保留本地，覆盖远程</PlanAction>
              {review.comparison ? <Text style={notice}>{overwriteImpact(review.comparison, '本机')}</Text> : null}
              <PlanAction icon={CloudDownload} tone="danger" disabled={!!busy || !!review.comparison?.remote?.logId}
                onPress={() => void apply('download')}>保留远程，覆盖本地</PlanAction>
            </SurfaceGroup>
          </>
        ) : null}
        {config ? <PlanAction onPress={() => router.push('/settings/backup')}>先导出本机备份</PlanAction> : null}
      </View>
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: spacing.lg, gap: spacing.md },
  panel: { padding: spacing.lg, gap: spacing.md },
  group: { marginTop: spacing.sm, gap: spacing.sm },
});
