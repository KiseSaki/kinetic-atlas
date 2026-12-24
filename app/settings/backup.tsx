import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { useNavigation } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { Download, Upload } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { PlanAction, PlanFeedback } from '@/components/plans/PlanPage';
import { BackupCounts, backupPrivacyScope, disclosureText, formatSettingsTimestamp } from '@/components/settings/BackupCounts';
import { BackupHealthSection } from '@/components/settings/BackupHealthSection';
import { BackupIncrementalPreview, incrementalImportNotices } from '@/components/settings/BackupIncrementalPreview';
import { backupRecoveryLabel, BackupRecoverySection, recoveryDeletionNotice } from '@/components/settings/BackupRecoverySection';
import { DailyBackupSection } from '@/components/settings/DailyBackupSection';
import { SettingsPage } from '@/components/settings/SettingsPage';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { revisionSummaryText } from '@/components/training/workout-revision-summary';
import { BackupImportStaleError, type BackupImportMode } from '@/services/backup-import-service';
import { backupDisclosure, chatDeletionImpact } from '@/services/backup-service';
import { toLocalDateKey } from '@/services/calendar-service';
import { useUserStore, type BackupRollbackPreview } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import { confirmBackupChange } from '@/utils/confirm-backup-change';

const { spacing, typography } = appearanceTokens;

type BackupOperation = BackupImportMode | 'export' | 'read' | 'recovery-read' | 'rollback' | 'daily';
type BackupFeedback = { operation: BackupOperation; kind: 'ok' | 'error'; text: string };

function previewFile(raw: string, name: string) {
  const local = useUserStore.getState();
  const review = local.previewBackupImport(raw);
  const file = review.backup.data;
  const filtered = chatDeletionImpact(local, file);
  const limit = local.chatSessionDeletions?.length
    ? '按本机和文件中的已知记录处理会话删除。'
    : '从旧文件恢复的聊天可能包括其他设备已删除的会话。';
  const overwriteNotice = [
    '本机 ' + disclosureText(backupDisclosure(local)),
    `删除记录将过滤文件中 ${filtered.incoming} 个会话，命中本机 ${filtered.local} 个会话。导入后保留 ${file.chatSessions.length - filtered.incoming} 个会话。`,
    limit + ' 仅在本机存在的聊天和身体记录会被移除。',
  ].join('\n');
  return { raw, name, review, overwriteNotice, hasLocalDraft: !!local.activeWorkout, filteredChats: filtered.incoming };
}

export default function BackupScreen() {
  const { theme: { colors } } = useAppearance();
  const navigation = useNavigation();
  const createBackup = useUserStore((state) => state.createBackup);
  const applyBackupImport = useUserStore((state) => state.applyBackupImport);
  const previewBackupRollback = useUserStore((state) => state.previewBackupRollback);
  const applyBackupRollback = useUserStore((state) => state.applyBackupRollback);
  const recoveryWarning = useUserStore((state) => state.backupRecoveryWarning);
  const paused = useUserStore((state) => !!state.activeWorkout?.pausedAt);
  const running = useRef(false);
  const [busy, setBusy] = useState<BackupOperation | null>(null);
  const [preview, setPreview] = useState<ReturnType<typeof previewFile> | null>(null);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [recovery, setRecovery] = useState<BackupRollbackPreview | null>(null);
  const [message, setMessage] = useState<BackupFeedback | null>(null);

  const feedbackFor = (...operations: BackupOperation[]) => message && operations.includes(message.operation)
    ? <PlanFeedback error={message.kind === 'error'} message={message.text} /> : null;

  const begin = (operation: BackupOperation) => {
    if (running.current) return false;
    running.current = true;
    setBusy(operation);
    setMessage(null);
    return true;
  };

  const finish = () => {
    running.current = false;
    setBusy(null);
  };

  const runDailyTask = async (task: () => Promise<void>) => {
    if (!begin('daily')) return;
    try {
      await task();
    } finally {
      finish();
    }
  };

  const confirmOnPage = async (title: string, notice: string) => await confirmBackupChange(title, notice) && navigation.isFocused();

  const hasError = (operation: BackupOperation) => message?.operation === operation && message.kind === 'error';

  const readRecovery = async () => {
    try {
      setRecovery(await previewBackupRollback());
      return true;
    } catch (error) {
      setRecovery(null);
      setMessage({ operation: 'recovery-read', kind: 'error', text: error instanceof Error ? error.message : '无法读取本机恢复点，请重试。' });
      return false;
    }
  };

  const openRecovery = async () => {
    if (!begin('recovery-read')) return;
    setRecoveryOpen(true);
    try {
      await readRecovery();
    } finally {
      finish();
    }
  };

  const downloadText = (filename: string, content: string) => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const blob = new Blob([content], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
      URL.revokeObjectURL(url);
    }
  };

  const handleExport = async () => {
    if (!begin('export')) return;
    const now = new Date();
    const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map((part) => String(part).padStart(2, '0')).join('');
    const filename = `kinetic-atlas-backup-${toLocalDateKey(now)}-${time}.json`;
    try {
      const json = createBackup();
      if (Platform.OS === 'web') {
        downloadText(filename, json);
        setMessage({ operation: 'export', kind: 'ok', text: `备份已下载到浏览器的默认下载位置，文件名：${filename}` });
        return;
      }

      if (Platform.OS === 'android') {
        const permission = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
        if (!permission.granted) {
          setMessage({ operation: 'export', kind: 'error', text: '未选择保存文件夹，备份没有导出。' });
          return;
        }
        const fileUri = await FileSystem.StorageAccessFramework.createFileAsync(permission.directoryUri, filename, 'application/json');
        await FileSystem.writeAsStringAsync(fileUri, json);
        const decodedDirectory = decodeURIComponent(permission.directoryUri);
        const androidPath = decodedDirectory.split('/tree/')[1]?.replace(/^primary:/, '内部存储/').replace(/:/g, '/') ?? '所选文件夹';
        setMessage({ operation: 'export', kind: 'ok', text: `备份已保存到 ${androidPath}/${filename}` });
        return;
      }

      if (!FileSystem.documentDirectory || !(await Sharing.isAvailableAsync())) {
        throw new Error('当前设备无法打开系统保存面板');
      }
      const fileUri = `${FileSystem.documentDirectory}${filename}`;
      await FileSystem.writeAsStringAsync(fileUri, json);
      await Sharing.shareAsync(fileUri, { mimeType: 'application/json', UTI: 'public.json', dialogTitle: '保存训练备份' });
      setMessage({ operation: 'export', kind: 'ok', text: `系统保存面板已关闭。文件名：${filename}；保存位置以你在系统面板中的选择为准。` });
    } catch (error) {
      setMessage({ operation: 'export', kind: 'error', text: error instanceof Error ? `导出失败：${error.message}` : '导出失败，请重试。' });
    } finally {
      finish();
    }
  };

  const handleImport = async () => {
    if (!begin('read')) return;
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: 'application/json',
        copyToCacheDirectory: true,
        multiple: false,
        base64: false,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (!asset) throw new Error('没有读取到所选文件');
      const content = Platform.OS === 'web' && asset.file
        ? await asset.file.text()
        : await FileSystem.readAsStringAsync(asset.uri);
      if (navigation.isFocused()) setPreview(previewFile(content.trim(), asset.name));
    } catch (error) {
      setMessage({ operation: 'read', kind: 'error', text: error instanceof Error ? error.message : '导入失败，请重试。' });
    } finally {
      finish();
    }
  };

  const confirmImport = async (mode: BackupImportMode) => {
    if (!preview || !begin(mode)) return;
    try {
      const incremental = mode === 'incremental';
      const changes = preview.review.summary;
      const counts = `新增 ${changes.added} 项，重复 ${changes.identical} 项，冲突 ${changes.conflicts} 项，按删除记录过滤 ${changes.filtered} 项。`;
      const title = incremental ? '确认增量导入' : '覆盖本机训练数据';
      const recoveryNotice = '写入前会在本机自动保存恢复点。';
      const notice = incremental ? ['文件 ' + preview.name, counts, ...incrementalImportNotices(changes), recoveryNotice] : [
        '文件 ' + preview.name,
        '文件中 ' + disclosureText(backupDisclosure(preview.review.backup.data)),
        preview.overwriteNotice,
        preview.hasLocalDraft ? '当前训练草稿及已填组次也会被覆盖。' : '导入会替换本机的训练数据。',
        recoveryNotice,
      ];
      if ((!incremental || changes.changed) && !await confirmBackupChange(title, notice.join('\n'))) return;
      if (!navigation.isFocused()) return;
      const summary = await applyBackupImport(preview.review, mode);
      setPreview(null);
      if (!incremental || changes.changed) {
        setRecoveryOpen(false);
        setRecovery(null);
      }
      if (incremental) {
        const removed = changes.chatRemovals ? `已按删除记录移除本机 ${changes.chatRemovals} 个会话。` : '';
        setMessage({ operation: mode, kind: 'ok', text: changes.changed ? `增量导入完成，导入前恢复点已保存在本机。${counts}${removed}` : `核对完成，本机数据无变动。${counts}` });
      } else {
        const combinations = useUserStore.getState().workoutCombinations.length;
        setMessage({ operation: mode, kind: 'ok', text: `已导入 ${summary.plans} 个计划、${combinations} 个训练组合、${summary.logs} 条记录及${revisionSummaryText(summary)}。${disclosureText(summary)}。已过滤文件中 ${preview.filteredChats} 个会话。导入前恢复点已保存在本机。` });
      }
    } catch (error) {
      if (error instanceof BackupImportStaleError) {
        try {
          setPreview(previewFile(preview.raw, preview.name));
          setMessage({ operation: mode, kind: 'error', text: '本机数据已变化，已更新同一文件的预览。请重新核对后再确认。' });
        } catch (refreshError) {
          setPreview(null);
          setMessage({ operation: mode, kind: 'error', text: refreshError instanceof Error ? refreshError.message : '无法更新预览，请重新选择备份文件。' });
        }
      } else {
        setMessage({ operation: mode, kind: 'error', text: error instanceof Error ? error.message : '导入失败，请重试。' });
      }
    } finally {
      finish();
    }
  };

  const restoreOnPage = async (point: BackupRollbackPreview) => {
    const { backup, hasLocalDraft } = point;
    const notice = [
      backupRecoveryLabel(point),
      `将恢复 ${backup.data.plans.length} 个计划、${backup.data.workoutLogs.length} 条训练记录，以及该备份的训练偏好、身体数据和会话。`,
      hasLocalDraft ? '当前训练草稿和已填组次也会被替换。' : null,
      recoveryDeletionNotice(point),
      '恢复前会保留当前状态，此后可从本机恢复点撤回。',
    ].filter(Boolean).join('\n');
    const title = point.reason === 'daily' ? '恢复每日备份' : '回滚本机训练数据';
    if (!await confirmOnPage(title, notice)) return false;
    await applyBackupRollback(point);
    setPreview(null);
    setRecovery(null);
    setRecoveryOpen(false);
    return true;
  };

  const confirmRollback = async () => {
    if (!recovery || !begin('rollback')) return;
    try {
      if (!await restoreOnPage(recovery)) return;
      setMessage({ operation: 'rollback', kind: 'ok', text: '已回滚。回滚前的数据已保存，可再次回滚来撤回。' });
    } catch (error) {
      if (error instanceof BackupImportStaleError) {
        if (await readRecovery()) setMessage({ operation: 'rollback', kind: 'error', text: '本机数据已变化，已更新恢复点预览。请重新核对后再确认。' });
      } else {
        setMessage({ operation: 'rollback', kind: 'error', text: error instanceof Error ? error.message : '回滚失败，请重试。' });
      }
    } finally {
      finish();
    }
  };

  return (
    <SettingsPage title="数据备份" description="在本机用 JSON 文件备份训练，或迁移到新设备。">
      <SurfaceGroup style={styles.section}>
        <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>导出备份</Text>
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>包含计划、训练组合、记录、收藏、自定义动作与训练偏好。草稿保留本次条件和组内数值，省去场地名称。</Text>
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>{backupPrivacyScope}请妥善保管文件。</Text>
        {paused && <Text style={[typography.supporting, { color: colors.textPrimary }]}>本次备份包含已暂停的训练草稿，导入后仍需手动继续训练。</Text>}
        <PlanAction icon={Download} tone="primary" disabled={busy !== null} onPress={() => void handleExport()}>
          {busy === 'export' ? '正在导出…' : '导出 JSON 备份'}
        </PlanAction>
        {feedbackFor('export')}
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>场地档案、短练预设、进阶规则和约定只留在本机。</Text>
      </SurfaceGroup>

      <SurfaceGroup style={styles.section}>
        <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>导入备份</Text>
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>先核对文件差异，再选择增量导入或整份覆盖。写入前会自动保留本机恢复点。</Text>
        <PlanAction icon={Upload} disabled={busy !== null} onPress={() => void handleImport()}>
          {busy === 'read' ? '正在读取…' : '选择备份文件'}
        </PlanAction>
        {feedbackFor('read')}
        {preview ? (
          <View style={[styles.preview, { borderTopColor: colors.divider }]}>
            <BackupCounts title="本地文件预览" backup={preview.review.backup} showDraftNotice={false}
              timestamp={'来源 ' + preview.name + ' · 导出时间 ' + formatSettingsTimestamp(preview.review.backup.exportedAt)} />
            <BackupIncrementalPreview summary={preview.review.summary} />
            <PlanAction tone="primary" disabled={busy !== null} onPress={() => void confirmImport('incremental')}>
              {busy === 'incremental' ? '正在核对并导入…' : hasError('incremental') ? '重试增量导入' : '增量导入'}
            </PlanAction>
            {feedbackFor('incremental')}
            <View style={[styles.preview, { borderTopColor: colors.divider }]}>
              <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>整份覆盖</Text>
              <Text style={[typography.supporting, { color: colors.danger }]}>
                {preview.hasLocalDraft ? '覆盖会替换本机训练数据，包括当前草稿及已填组次。' : '覆盖会替换本机的计划、记录、身体数据与训练偏好。'}
              </Text>
              {preview.review.backup.data.activeWorkout?.pausedAt ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>文件中的草稿在覆盖后仍处于暂停状态。</Text> : null}
              <Text style={[typography.supporting, { color: colors.textSecondary }]}>{preview.overwriteNotice}</Text>
              <Text style={[typography.supporting, { color: colors.textSecondary }]}>相同自定义动作保留本机备注，设备凭据保留在本机。需要留存本机数据时，可先导出备份。</Text>
              <PlanAction tone="danger" disabled={busy !== null} onPress={() => void confirmImport('overwrite')}>
                {busy === 'overwrite' ? '正在覆盖…' : hasError('overwrite') ? '重试覆盖导入' : '覆盖并导入'}
              </PlanAction>
              {feedbackFor('overwrite')}
            </View>
            <PlanAction disabled={busy !== null} onPress={() => { setPreview(null); setMessage(null); }}>取消导入</PlanAction>
          </View>
        ) : feedbackFor('incremental', 'overwrite')}
      </SurfaceGroup>

      <BackupRecoverySection expanded={recoveryOpen} disabled={busy !== null} loading={busy === 'recovery-read'} restoring={busy === 'rollback'}
        readFailed={hasError('recovery-read')} restoreFailed={hasError('rollback')} preview={recovery} warning={recoveryWarning}
        feedback={feedbackFor('recovery-read', 'rollback')}
        onToggle={() => { if (recoveryOpen) setRecoveryOpen(false); else void openRecovery(); }}
        onReload={() => void openRecovery()} onRestore={() => void confirmRollback()} />
      <DailyBackupSection disabled={busy !== null} run={runDailyTask} confirmChange={confirmOnPage} restore={restoreOnPage} />
      <BackupHealthSection />
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: spacing.lg, gap: spacing.sm, padding: spacing.lg },
  preview: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.md, marginTop: spacing.sm, gap: spacing.sm },
});
