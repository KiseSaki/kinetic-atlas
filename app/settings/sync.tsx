import { useRouter } from 'expo-router';
import { Cloud, CloudDownload, CloudUpload, Database, RefreshCcw, ShieldAlert } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { ActionButton } from '@/components/shared/ActionButton';
import { SimpleMenuRow } from '@/components/shared/SimpleMenuRow';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { backupPrivacyScope, disclosureText, formatSettingsTimestamp } from '@/components/settings/BackupCounts';
import { SettingsPage } from '@/components/settings/SettingsPage';
import { useSyncOperation } from '@/components/settings/SyncDraftDecision';
import { downloadSync, mergeSync, readSyncPreview, uploadSync } from '@/components/settings/sync-actions';
import { backupDisclosure } from '@/services/backup-service';
import { detectConflict, probeRemoteFile, setActiveSyncConfig, testConnection } from '@/services/sync-service';
import { useUserStore } from '@/stores/user-store';
import type { AppearanceColors } from '@/theme/appearance';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { radii, spacing, typography } = appearanceTokens;

export default function SyncScreen() {
  const router = useRouter();
  const { theme: { colors, scheme } } = useAppearance();
  const styles = makeStyles(colors);
  const lastSyncedAt = useUserStore((state) => state.lastSyncedAt);
  const lastRemoteModified = useUserStore((state) => state.lastRemoteModified);
  const localSummary = useUserStore((state) => disclosureText(backupDisclosure(state)));
  const [baseUrl, setBaseUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const config = { baseUrl, username, password };
  const { busy, run, feedback } = useSyncOperation(config);
  const disabled = busy !== null || !baseUrl.trim() || !username.trim() || !password.trim();

  const handleTest = () => run('test', async ({ isCurrent }) => {
    const result = await testConnection(config);
    if (!isCurrent()) return;
    // 凭据仅保存在会话内存中，供冲突处理页复用。
    setActiveSyncConfig(config);
    const writableText = result.writable ? '目录可读，尚未实际写入' : '目录可读，无法核对文件权限';
    return `连接成功，${writableText}。${result.lastRemoteModified ? `远程备份更新于 ${formatSettingsTimestamp(result.lastRemoteModified)}。` : '暂未读取到远程备份更新时间。'}`;
  });

  const handleOverwrite = (action: 'upload' | 'download') => run(action, async (request) => {
    setActiveSyncConfig(config);
    const info = await probeRemoteFile(config);
    if (!request.isCurrent()) return;
    if (detectConflict(info, lastSyncedAt).remoteChangedSinceLastSync) {
      router.push('/settings/sync-conflict');
      return;
    }
    if (action === 'upload' && !info.exists) return uploadSync(config, request, null);
    const preview = await readSyncPreview(config, info.lastModified);
    if (!request.isCurrent()) return;
    return action === 'upload' ? uploadSync(config, request, preview) : downloadSync(config, request, preview);
  });

  const handleMerge = () => run('merge', (request) => {
    setActiveSyncConfig(config);
    return mergeSync(config, request);
  });

  return (
    <SettingsPage title="远程同步" description="用自己的 WebDAV 保管训练备份。凭据仅服务本次会话。">
      <SurfaceGroup style={styles.group}>
        <View style={styles.field}>
          <Text style={styles.label}>WebDAV 地址</Text>
          <TextInput editable={!busy} keyboardAppearance={scheme} accessibilityLabel="WebDAV 地址" autoCapitalize="none" autoCorrect={false} keyboardType="url" onChangeText={setBaseUrl} placeholder="https://example.com/remote.php/dav/files/用户名/" placeholderTextColor={colors.textSecondary} style={styles.input} value={baseUrl} />
        </View>
        <View style={styles.field}>
          <Text style={styles.label}>用户名</Text>
          <TextInput editable={!busy} keyboardAppearance={scheme} accessibilityLabel="用户名" autoCapitalize="none" autoCorrect={false} onChangeText={setUsername} placeholder="WebDAV 用户名" placeholderTextColor={colors.textSecondary} style={styles.input} value={username} />
        </View>
        <View style={styles.field}>
          <Text style={styles.label}>密码 / 应用密码</Text>
          <TextInput editable={!busy} keyboardAppearance={scheme} accessibilityLabel="密码" autoCapitalize="none" autoComplete="off" autoCorrect={false} onChangeText={setPassword} placeholder="WebDAV 密码" placeholderTextColor={colors.textSecondary} secureTextEntry style={styles.input} value={password} />
        </View>

        <ActionButton style={styles.test} disabled={disabled} onPress={handleTest}>{busy === 'test' ? '正在测试…' : '测试连接'}</ActionButton>
      </SurfaceGroup>

      <SurfaceGroup style={styles.group}>
        <View style={styles.statusHeader}>
          <Cloud color={colors.actionPrimary} size={17} accessible={false} />
          <Text accessibilityRole="header" style={styles.statusTitle}>同步状态</Text>
        </View>
        <Text style={styles.statusLine}>上次同步 {lastSyncedAt ? formatSettingsTimestamp(lastSyncedAt) : '从未同步'}</Text>
        <Text style={styles.statusLine}>远程备份更新 {formatSettingsTimestamp(lastRemoteModified)}</Text>
        <Text style={styles.statusLine}>本机 {localSummary}</Text>
        <Text style={styles.statusLine}>{backupPrivacyScope}</Text>
        <Text style={styles.statusLine}>合并或上传会将已删除会话的标识传到远端。下载只更新本机。其他设备同步前仍可能保留副本。</Text>
        <Text style={styles.statusLine}>合并前会核对两端数据和草稿。</Text>
        <ActionButton tone="primary" icon={RefreshCcw} disabled={disabled} onPress={handleMerge} style={styles.test}>{busy === 'merge' ? '正在同步…' : '合并同步'}</ActionButton>
      </SurfaceGroup>

      <SurfaceGroup style={styles.menu}>
        <SimpleMenuRow icon={ShieldAlert} label="处理冲突" disabled={disabled}
          onPress={() => { setActiveSyncConfig(config); router.push('/settings/sync-conflict'); }} />
        <SimpleMenuRow icon={Database} label="前往数据备份，导出本机 JSON" onPress={() => router.push('/settings/backup')} last />
      </SurfaceGroup>

      {feedback}

      <SurfaceGroup style={styles.group}>
        <Text accessibilityRole="header" style={styles.statusTitle}>覆盖操作</Text>
        <Text style={styles.statusLine}>上传会整份替换远端备份，下载会整份替换本机数据。</Text>
        <View style={styles.actionRow}>
          <ActionButton tone="danger" disabled={disabled} style={styles.pairedAction} icon={CloudUpload}
            onPress={() => void handleOverwrite('upload')}>{busy === 'upload' ? '正在上传…' : '上传到远程'}</ActionButton>
          <ActionButton tone="danger" disabled={disabled} style={styles.pairedAction} icon={CloudDownload}
            onPress={() => void handleOverwrite('download')}>{busy === 'download' ? '正在下载…' : '下载到本地'}</ActionButton>
        </View>
      </SurfaceGroup>

      <Text style={styles.disclaimer}>备份包含训练草稿、计划、组合、记录与偏好。草稿保留本次条件和组内数值，不含场地名称。场地档案、短练预设、进阶规则和约定只留在本机。两端的组合删除记录会保留。请只向信任的 WebDAV 服务器提供凭据。</Text>
    </SettingsPage>
  );
}

const makeStyles = (colors: AppearanceColors) => StyleSheet.create({
  field: { gap: spacing.xs },
  label: { ...typography.body, color: colors.textPrimary },
  input: { ...typography.body, minHeight: 48, borderRadius: radii.control, borderWidth: 1, borderColor: colors.controlBorder, backgroundColor: colors.surfaceInset, color: colors.textPrimary, paddingHorizontal: spacing.md },
  test: { marginTop: spacing.xs },
  group: { marginTop: spacing.lg, padding: spacing.lg, gap: spacing.sm },
  menu: { marginVertical: spacing.lg },
  statusHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  statusTitle: { ...typography.section, color: colors.textPrimary },
  statusLine: { ...typography.supporting, color: colors.textSecondary },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  pairedAction: { flexGrow: 1, flexBasis: 124 },
  disclaimer: { ...typography.supporting, color: colors.textSecondary, marginTop: spacing.lg },
});
