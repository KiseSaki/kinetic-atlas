import { useRouter } from 'expo-router';
import { ArrowLeft, Cloud, CloudDownload, CloudUpload, Database, RefreshCcw, ShieldAlert } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Alert as RNAlert, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { applyMergeSync, detectConflict, downloadRawBackup, probeRemoteFile, setActiveSyncConfig, testConnection, uploadBackup, type SyncConfig } from '@/services/sync-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';

export default function SyncScreen() {
  const router = useRouter();
  const importBackup = useUserStore((state) => state.importBackup);
  const lastSyncedAt = useUserStore((state) => state.lastSyncedAt);
  const lastRemoteModified = useUserStore((state) => state.lastRemoteModified);
  const setSyncMeta = useUserStore((state) => state.setSyncMeta);
  const getState = useUserStore.getState;

  const [baseUrl, setBaseUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'test' | 'upload' | 'download' | 'merge' | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null);

  const config = (): SyncConfig => ({ baseUrl, username, password });

  const flash = (kind: 'ok' | 'error' | 'info', text: string) => setMessage({ kind, text });

  const confirmWeb = (title: string, messageText: string, onConfirm: () => void) => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      if (window.confirm(`${title}\n\n${messageText}`)) onConfirm();
      return;
    }
    RNAlert.alert(title, messageText, [
      { text: '取消', style: 'cancel' },
      { text: '确认', onPress: onConfirm },
    ]);
  };

  const handleTest = async () => {
    try {
      setBusy('test');
      const result = await testConnection(config());
      // 凭据仅保存在会话内存中，供冲突处理页复用，不落盘、不参与持久化
      setActiveSyncConfig(config());
      const writableText = result.writable ? '目录可读且可写入' : '目录可读，但当前不能写入（可能只读）';
      flash('ok', `连接成功：${writableText}${result.lastRemoteModified ? `。远程备份更新于 ${result.lastRemoteModified}` : '。远程还没有备份文件。'}`);
    } catch (error) {
      flash('error', error instanceof Error ? error.message : '连接测试失败');
    } finally {
      setBusy(null);
    }
  };

  const handleUpload = async () => {
    try {
      setBusy('upload');
      setActiveSyncConfig(config());
      const info = await probeRemoteFile(config());
      const conflict = detectConflict(info, lastSyncedAt);
      if (conflict.remoteChangedSinceLastSync) {
        flash('info', '远程文件在最近一次同步后发生了变化，为避免覆盖他人数据，请选择保留策略。');
        router.push('/settings/sync-conflict');
        return;
      }
      const now = new Date().toISOString();
      await uploadBackup(getState(), config(), now);
      // 上传成功：本地与远程一致，记录远程文件最后修改时间
      setSyncMeta(now, info.lastModified ?? now);
      flash('ok', `上传成功，远程备份已更新（包含 ${getState().plans.length} 个计划）。`);
    } catch (error) {
      flash('error', error instanceof Error ? error.message : '上传失败');
    } finally {
      setBusy(null);
    }
  };

  const handleDownload = async () => {
    try {
      setBusy('download');
      setActiveSyncConfig(config());
      const raw = await downloadRawBackup(config());
      const summary = summarize(raw);
      const info = await probeRemoteFile(config());
      const conflict = detectConflict(info, lastSyncedAt);
      confirmWeb(
        '下载并覆盖',
        conflict.remoteChangedSinceLastSync
          ? `远程包含 ${summary.plans} 个计划、${summary.logs} 条记录，且在最近一次同步后有更新。直接用远程覆盖可能丢失本地新数据，建议先选择保留策略。确定仍要覆盖吗？`
          : `远程包含 ${summary.plans} 个计划、${summary.logs} 条记录。下载会用远程内容覆盖本地训练数据，且不可撤销。确定继续吗？`,
        () => {
          if (conflict.remoteChangedSinceLastSync) {
            router.push('/settings/sync-conflict');
            return;
          }
          try {
            const applied = importBackup(raw);
            const now = new Date().toISOString();
            setSyncMeta(now, info.lastModified ?? now);
            flash('ok', `下载并应用成功：${applied.plans} 个计划、${applied.logs} 条记录。`);
          } catch (error) {
            flash('error', error instanceof Error ? error.message : '远程内容无效，无法应用。');
          }
        },
      );
    } catch (error) {
      flash('error', error instanceof Error ? error.message : '下载失败');
    } finally {
      setBusy(null);
    }
  };

  const handleMerge = async () => {
    try {
      setBusy('merge');
      setActiveSyncConfig(config());
      const now = new Date().toISOString();
      await applyMergeSync(getState(), config(), now);
      setSyncMeta(now, now);
      flash('ok', '合并完成：远程与本地数据已按动作 ID 去重合并，并重新上传。');
    } catch (error) {
      flash('error', error instanceof Error ? error.message : '合并失败');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen scroll contentStyle={styles.content}>
      <View style={styles.nav}>
        <Pressable accessibilityLabel="返回" onPress={() => router.back()} style={styles.navButton}><ArrowLeft color={colors.text} size={21} /></Pressable>
        <Text style={styles.navTitle}>远程同步</Text>
        <View style={styles.navSpace} />
      </View>

      <Text style={styles.eyebrow}>WEBDAV SYNC</Text>
      <Text style={styles.title}>WebDAV 同步</Text>
      <Text style={styles.intro}>把你自己的 WebDAV 地址、用户名和密码填在这里。没有账号体系，数据直接存到你指定的远程目录；同步只在你手动触发时执行，不会在后台自动进行。</Text>

      <View style={styles.field}>
        <Text style={styles.label}>WebDAV 地址</Text>
        <TextInput accessibilityLabel="WebDAV 地址" autoCapitalize="none" autoCorrect={false} keyboardType="url" onChangeText={setBaseUrl} placeholder="https://example.com/remote.php/dav/files/用户名/" placeholderTextColor={colors.textDim} style={styles.input} value={baseUrl} />
      </View>
      <View style={styles.field}>
        <Text style={styles.label}>用户名</Text>
        <TextInput accessibilityLabel="用户名" autoCapitalize="none" autoCorrect={false} onChangeText={setUsername} placeholder="WebDAV 用户名" placeholderTextColor={colors.textDim} style={styles.input} value={username} />
      </View>
      <View style={styles.field}>
        <Text style={styles.label}>密码 / 应用密码</Text>
        <TextInput accessibilityLabel="密码" autoCapitalize="none" autoCorrect={false} onChangeText={setPassword} placeholder="WebDAV 密码" placeholderTextColor={colors.textDim} secureTextEntry style={styles.input} value={password} />
      </View>

      <Pressable
        accessibilityRole="button"
        disabled={busy !== null || !baseUrl.trim() || !username.trim() || !password.trim()}
        onPress={handleTest}
        style={[styles.secondaryButton, (busy !== null || !baseUrl.trim() || !username.trim() || !password.trim()) && styles.buttonDisabled]}
      >
        {busy === 'test' ? <ActivityIndicator color={colors.cyan} size="small" /> : null}
        <Text style={styles.secondaryButtonText}>测试连接</Text>
      </Pressable>

      <View style={styles.statusCard}>
        <View style={styles.statusHeader}>
          <Cloud color={colors.signal} size={17} />
          <Text style={styles.statusTitle}>同步状态</Text>
        </View>
        <Text style={styles.statusLine}>上次同步：{lastSyncedAt ? formatSyncTime(lastSyncedAt) : '从未同步'}</Text>
        <Text style={styles.statusLine}>远程文件：{lastRemoteModified ? `更新于 ${lastRemoteModified}` : '未知'}</Text>
      </View>

      <View style={styles.actionRow}>
        <ActionCard
          disabled={busy !== null || !baseUrl.trim() || !username.trim() || !password.trim()}
          icon={CloudUpload}
          loading={busy === 'upload'}
          meta="把本地数据写入远程固定文件"
          onPress={handleUpload}
          title="上传到远程"
        />
        <ActionCard
          disabled={busy !== null || !baseUrl.trim() || !username.trim() || !password.trim()}
          icon={CloudDownload}
          loading={busy === 'download'}
          meta="下载远程内容并覆盖本地"
          onPress={handleDownload}
          title="下载到本地"
        />
      </View>

      <View style={styles.actionRow}>
        <ActionCard
          disabled={busy !== null || !baseUrl.trim() || !username.trim() || !password.trim()}
          icon={RefreshCcw}
          loading={busy === 'merge'}
          meta="两端数据按 ID 合并，重复项去重"
          onPress={handleMerge}
          title="合并同步"
        />
        <ActionCard
          disabled={busy !== null || !baseUrl.trim() || !username.trim() || !password.trim()}
          icon={ShieldAlert}
          meta="远程已变时选择保留哪端"
          onPress={() => { setActiveSyncConfig(config()); router.push('/settings/sync-conflict'); }}
          title="处理冲突"
        />
      </View>

      {message ? (
        <View style={[styles.message, message.kind === 'ok' ? styles.messageOk : message.kind === 'error' ? styles.messageError : styles.messageInfo]}>
          <Text style={styles.messageText}>{message.text}</Text>
        </View>
      ) : null}

      <Pressable accessibilityRole="button" onPress={() => router.push('/settings/backup')} style={styles.backupLink}>
        <Database color={colors.textDim} size={15} />
        <Text style={styles.backupLinkText}>想使用本机 JSON 导入导出？前往数据备份</Text>
      </Pressable>

      <Text style={styles.disclaimer}>同步内容与本地备份一致，包含计划、打卡记录、跳过记录、收藏与个性化设置。远程文件固定名为 kinetic-atlas-backup.json。请只在信任的服务器填写凭据；凭据不会上传到除该服务器外的任何地方。</Text>
    </Screen>
  );
}

function summarize(raw: string): { plans: number; logs: number } {
  try {
    const parsed = JSON.parse(raw) as { data?: { plans?: unknown[]; workoutLogs?: unknown[] } };
    return { plans: parsed?.data?.plans?.length ?? 0, logs: parsed?.data?.workoutLogs?.length ?? 0 };
  } catch {
    return { plans: 0, logs: 0 };
  }
}

function formatSyncTime(iso: string): string {
  try {
    const date = new Date(iso);
    return `${date.getFullYear()}-${(date.getMonth() + 1).toString().padStart(2, '0')}-${date.getDate().toString().padStart(2, '0')} ${date.getHours().toString().padStart(2, '0')}:${date.getMinutes().toString().padStart(2, '0')}`;
  } catch {
    return iso;
  }
}

function ActionCard({ icon: Icon, title, meta, onPress, disabled, loading }: { icon: typeof CloudUpload; title: string; meta: string; onPress: () => void; disabled: boolean; loading?: boolean }) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled || loading} onPress={onPress} style={[styles.actionCard, disabled && styles.buttonDisabled]}>
      {loading ? <ActivityIndicator color={colors.signal} size="small" /> : <Icon color={colors.signal} size={20} />}
      <Text style={styles.actionCardTitle}>{title}</Text>
      <Text style={styles.actionCardMeta}>{meta}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  nav: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  navButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navTitle: { ...typography.label, color: colors.textMuted, fontSize: 13 },
  navSpace: { width: 42 },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 31, marginTop: 4 },
  intro: { ...typography.body, color: colors.textMuted, fontSize: 13, lineHeight: 20, marginTop: spacing.sm, maxWidth: 520 },
  field: { marginTop: spacing.lg },
  label: { ...typography.label, color: colors.textMuted, fontSize: 12, marginBottom: spacing.sm },
  input: { height: 50, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, color: colors.text, paddingHorizontal: spacing.lg, fontSize: 15 },
  secondaryButton: { marginTop: spacing.lg, height: 44, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.cyan, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: spacing.sm },
  secondaryButtonText: { ...typography.label, color: colors.cyan, fontSize: 13 },
  buttonDisabled: { opacity: 0.45 },
  statusCard: { marginTop: spacing.lg, padding: spacing.lg, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  statusHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  statusTitle: { ...typography.title, color: colors.text, fontSize: 14 },
  statusLine: { ...typography.body, color: colors.textMuted, fontSize: 11, marginTop: spacing.sm },
  actionRow: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.lg },
  actionCard: { flex: 1, alignItems: 'center', gap: spacing.sm, padding: spacing.lg, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  actionCardTitle: { ...typography.label, color: colors.text, fontSize: 14, marginTop: spacing.xs },
  actionCardMeta: { ...typography.body, color: colors.textDim, fontSize: 10, lineHeight: 14, textAlign: 'center' },
  message: { marginTop: spacing.lg, padding: spacing.md, borderRadius: radii.md, borderWidth: 1, backgroundColor: colors.surface },
  messageOk: { borderColor: colors.signal },
  messageError: { borderColor: colors.danger },
  messageInfo: { borderColor: colors.cyan },
  messageText: { ...typography.body, color: colors.text, fontSize: 12, lineHeight: 18 },
  backupLink: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.lg },
  backupLinkText: { ...typography.label, color: colors.textDim, fontSize: 11 },
  disclaimer: { ...typography.body, color: colors.textDim, fontSize: 10, lineHeight: 15, marginTop: spacing.xxl },
});
