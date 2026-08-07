import { useRouter } from 'expo-router';
import { ArrowLeft, Check, CloudDownload, CloudUpload, RefreshCcw } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Alert as RNAlert, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { applyLocalOverRemote, applyMergeSync, applyRemoteOverLocal, getActiveSyncConfig, probeRemoteFile } from '@/services/sync-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';

export default function SyncConflictScreen() {
  const router = useRouter();
  const importBackup = useUserStore((state) => state.importBackup);
  const setSyncMeta = useUserStore((state) => state.setSyncMeta);
  const getState = useUserStore.getState;

  const [busy, setBusy] = useState<'local' | 'remote' | 'merge' | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null);

  const config = getActiveSyncConfig();
  const local = getState();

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

  if (!config) {
    return (
      <Screen contentStyle={styles.screen}>
        <View style={styles.nav}>
          <Pressable accessibilityLabel="返回" onPress={() => router.back()} style={styles.navButton}><ArrowLeft color={colors.text} size={21} /></Pressable>
          <Text style={styles.navTitle}>处理冲突</Text>
          <View style={styles.navSpace} />
        </View>
        <Text style={styles.eyebrow}>CONFLICT</Text>
        <Text style={styles.title}>未找到同步配置</Text>
        <Text style={styles.intro}>请先在“设置 → 远程同步”页填写 WebDAV 地址与凭据，并测试连接成功后，再回来处理冲突。</Text>
        <Pressable accessibilityRole="button" onPress={() => router.replace('/settings/sync')} style={styles.primaryButton}><Text style={styles.primaryButtonText}>前往同步设置</Text></Pressable>
      </Screen>
    );
  }

  const handleKeepLocal = () => {
    confirmWeb(
      '保留本地并覆盖远程',
      '会用当前本地数据覆盖远程文件，远程上之后产生的数据将被丢弃。确定继续吗？',
      async () => {
        try {
          setBusy('local');
          const info = await probeRemoteFile(config);
          const now = new Date().toISOString();
          await applyLocalOverRemote(local, config, now);
          setSyncMeta(now, info.lastModified ?? now);
          flash('ok', '已用本地数据覆盖远程，并记录本次同步时间。');
          router.back();
        } catch (error) {
          flash('error', error instanceof Error ? error.message : '操作失败');
          setBusy(null);
        }
      },
    );
  };

  const handleKeepRemote = () => {
    confirmWeb(
      '保留远程并覆盖本地',
      '会用远程内容覆盖本地训练数据，本地最近产生的数据将被丢弃，且不可撤销。确定继续吗？',
      async () => {
        try {
          setBusy('remote');
          const info = await probeRemoteFile(config);
          const { backup } = await applyRemoteOverLocal(config);
          importBackup(JSON.stringify({ app: 'kinetic-atlas', backupVersion: 1, exportedAt: new Date().toISOString(), data: backup }));
          const now = new Date().toISOString();
          setSyncMeta(now, info.lastModified ?? now);
          flash('ok', '已用远程内容覆盖本地，并记录本次同步时间。');
          router.back();
        } catch (error) {
          flash('error', error instanceof Error ? error.message : '操作失败');
          setBusy(null);
        }
      },
    );
  };

  const handleManualMerge = () => {
    confirmWeb(
      '合并两端数据',
      '将按动作 ID 把远程与本地数据合并：重复计划取较新版本，重复记录只保留一份，然后重新上传。确定继续吗？',
      async () => {
        try {
          setBusy('merge');
          const now = new Date().toISOString();
          await applyMergeSync(local, config, now);
          setSyncMeta(now, now);
          flash('ok', '合并完成并已上传，两端数据保持一致。');
          router.back();
        } catch (error) {
          flash('error', error instanceof Error ? error.message : '操作失败');
          setBusy(null);
        }
      },
    );
  };

  return (
    <Screen scroll contentStyle={styles.content}>
      <View style={styles.nav}>
        <Pressable accessibilityLabel="返回" onPress={() => router.back()} style={styles.navButton}><ArrowLeft color={colors.text} size={21} /></Pressable>
        <Text style={styles.navTitle}>处理冲突</Text>
        <View style={styles.navSpace} />
      </View>

      <Text style={styles.eyebrow}>CONFLICT RESOLUTION</Text>
      <Text style={styles.title}>选择保留哪端</Text>
      <Text style={styles.intro}>远程备份与本地数据在最近一次同步后都发生了变化。选择一种策略，两端将按该策略统一：</Text>

      <View style={styles.conflictRow}>
        <View style={styles.rowDot}><CloudUpload color={colors.signal} size={15} /></View>
        <View style={styles.rowCopy}><Text style={styles.rowTitle}>本地</Text><Text style={styles.rowMeta}>{local.plans.length} 个计划 · {local.workoutLogs.length} 条记录 · {local.workoutSkips.length} 条跳过</Text></View>
      </View>
      <View style={styles.conflictRow}>
        <View style={styles.rowDot}><CloudDownload color={colors.cyan} size={15} /></View>
        <View style={styles.rowCopy}><Text style={styles.rowTitle}>远程</Text><Text style={styles.rowMeta}>最近一次同步后可能有新增数据，请确认后选择策略</Text></View>
      </View>

      <Pressable accessibilityRole="button" disabled={busy !== null} onPress={handleKeepLocal} style={styles.optionCard}>
        <View style={styles.optionIcon}><CloudUpload color={colors.signal} size={18} /></View>
        <View style={styles.optionCopy}><Text style={styles.optionTitle}>保留本地，覆盖远程</Text><Text style={styles.optionMeta}>以当前本机数据为准，远程文件将被本地上传内容替换。</Text></View>
        {busy === 'local' ? <ActivityIndicator color={colors.signal} size="small" /> : null}
      </Pressable>

      <Pressable accessibilityRole="button" disabled={busy !== null} onPress={handleKeepRemote} style={styles.optionCard}>
        <View style={styles.optionIcon}><CloudDownload color={colors.cyan} size={18} /></View>
        <View style={styles.optionCopy}><Text style={styles.optionTitle}>保留远程，覆盖本地</Text><Text style={styles.optionMeta}>以远程内容为准，本机训练数据将被远程内容替换。</Text></View>
        {busy === 'remote' ? <ActivityIndicator color={colors.cyan} size="small" /> : null}
      </Pressable>

      <Pressable accessibilityRole="button" disabled={busy !== null} onPress={handleManualMerge} style={styles.optionCard}>
        <View style={styles.optionIcon}><RefreshCcw color={colors.signal} size={18} /></View>
        <View style={styles.optionCopy}><Text style={styles.optionTitle}>手动合并两端数据</Text><Text style={styles.optionMeta}>按 ID 合并计划、记录与收藏；重复计划取较新版本，合并后重新上传。</Text></View>
        {busy === 'merge' ? <ActivityIndicator color={colors.signal} size="small" /> : null}
      </Pressable>

      {message ? (
        <View style={[styles.message, message.kind === 'ok' ? styles.messageOk : message.kind === 'error' ? styles.messageError : styles.messageInfo]}>
          {message.kind === 'ok' ? <Check color={colors.signal} size={15} /> : null}
          <Text style={styles.messageText}>{message.text}</Text>
        </View>
      ) : null}

      <Text style={styles.disclaimer}>冲突处理不会自动执行，必须由你明确选择策略。覆盖操作不可撤销，建议在操作前先导出本地备份。</Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  screen: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  nav: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  navButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navTitle: { ...typography.label, color: colors.textMuted, fontSize: 13 },
  navSpace: { width: 42 },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 31, marginTop: 4 },
  intro: { ...typography.body, color: colors.textMuted, fontSize: 13, lineHeight: 20, marginTop: spacing.sm, maxWidth: 520 },
  conflictRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.lg, padding: spacing.md, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  rowDot: { width: 34, height: 34, borderRadius: 11, backgroundColor: colors.signalSoft, alignItems: 'center', justifyContent: 'center' },
  rowCopy: { flex: 1 },
  rowTitle: { ...typography.label, color: colors.text, fontSize: 13 },
  rowMeta: { ...typography.body, color: colors.textDim, fontSize: 11, marginTop: 3 },
  optionCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.lg, padding: spacing.lg, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  optionIcon: { width: 40, height: 40, borderRadius: 13, backgroundColor: colors.signalSoft, alignItems: 'center', justifyContent: 'center' },
  optionCopy: { flex: 1 },
  optionTitle: { ...typography.title, color: colors.text, fontSize: 15 },
  optionMeta: { ...typography.body, color: colors.textMuted, fontSize: 11, lineHeight: 16, marginTop: 4 },
  message: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, marginTop: spacing.lg, padding: spacing.md, borderRadius: radii.md, borderWidth: 1, backgroundColor: colors.surface },
  messageOk: { borderColor: colors.signal },
  messageError: { borderColor: colors.danger },
  messageInfo: { borderColor: colors.cyan },
  messageText: { ...typography.body, color: colors.text, fontSize: 12, lineHeight: 18, flex: 1 },
  primaryButton: { marginTop: spacing.xl, height: 44, borderRadius: radii.pill, backgroundColor: colors.signal, alignItems: 'center', justifyContent: 'center' },
  primaryButtonText: { ...typography.label, color: colors.ink, fontSize: 13 },
  disclaimer: { ...typography.body, color: colors.textDim, fontSize: 10, lineHeight: 15, marginTop: spacing.xxl },
});
