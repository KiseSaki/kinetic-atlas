import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { useRouter } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { ArrowLeft, Check, Download, Upload } from 'lucide-react-native';
import { useState } from 'react';
import { Alert as RNAlert, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { toLocalDateKey } from '@/services/calendar-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';

function confirmWeb(title: string, message: string, onConfirm: () => void): void {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if (window.confirm(`${title}\n\n${message}`)) onConfirm();
    return;
  }
  RNAlert.alert(title, message, [
    { text: '取消', style: 'cancel' },
    { text: '确认', onPress: onConfirm },
  ]);
}

export default function BackupScreen() {
  const router = useRouter();
  const createBackup = useUserStore((state) => state.createBackup);
  const importBackup = useUserStore((state) => state.importBackup);
  const [busy, setBusy] = useState<'export' | 'import' | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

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
    setBusy('export');
    setMessage(null);
    const now = new Date();
    const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map((part) => String(part).padStart(2, '0')).join('');
    const filename = `kinetic-atlas-backup-${toLocalDateKey(now)}-${time}.json`;
    const json = createBackup();
    try {
      if (Platform.OS === 'web') {
        downloadText(filename, json);
        setMessage({ kind: 'ok', text: `备份已下载到浏览器的默认下载位置，文件名：${filename}` });
        return;
      }

      if (Platform.OS === 'android') {
        const permission = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
        if (!permission.granted) {
          setMessage({ kind: 'error', text: '未选择保存文件夹，备份没有导出。' });
          return;
        }
        const fileUri = await FileSystem.StorageAccessFramework.createFileAsync(permission.directoryUri, filename, 'application/json');
        await FileSystem.writeAsStringAsync(fileUri, json);
        const decodedDirectory = decodeURIComponent(permission.directoryUri);
        const androidPath = decodedDirectory.split('/tree/')[1]?.replace(/^primary:/, '内部存储/').replace(/:/g, '/') ?? '所选文件夹';
        setMessage({ kind: 'ok', text: `备份已保存到 ${androidPath}/${filename}` });
        return;
      }

      if (!FileSystem.documentDirectory || !(await Sharing.isAvailableAsync())) {
        throw new Error('当前设备无法打开系统保存面板');
      }
      const fileUri = `${FileSystem.documentDirectory}${filename}`;
      await FileSystem.writeAsStringAsync(fileUri, json);
      await Sharing.shareAsync(fileUri, { mimeType: 'application/json', UTI: 'public.json', dialogTitle: '保存训练备份' });
      setMessage({ kind: 'ok', text: `系统保存面板已关闭。文件名：${filename}；保存位置以你在系统面板中的选择为准。` });
    } catch (error) {
      setMessage({ kind: 'error', text: error instanceof Error ? `导出失败：${error.message}` : '导出失败，请重试。' });
    } finally {
      setBusy(null);
    }
  };

  const handleImport = async () => {
    setBusy('import');
    setMessage(null);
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

      const onConfirm = () => {
      try {
          const summary = importBackup(content.trim());
          setMessage({ kind: 'ok', text: `已从 ${asset.name} 导入：${summary.plans} 个计划、${summary.logs} 条记录、${summary.skips} 条跳过记录、${summary.favorites} 个收藏、${summary.bodyWeightRecords} 条体重记录。` });
      } catch (error) {
        setMessage({ kind: 'error', text: error instanceof Error ? error.message : '导入失败，备份内容无效。' });
      }
      };
      confirmWeb('导入备份', `将从“${asset.name}”覆盖当前训练数据，且不可撤销。建议先导出当前数据。确定继续吗？`, onConfirm);
    } catch (error) {
      setMessage({ kind: 'error', text: error instanceof Error ? `无法读取备份：${error.message}` : '无法读取所选备份。' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen scroll contentStyle={styles.content}>
      <View style={styles.nav}>
        <Pressable accessibilityLabel="返回" onPress={() => router.back()} style={styles.navButton}><ArrowLeft color={colors.text} size={21} /></Pressable>
        <Text style={styles.navTitle}>数据备份</Text>
        <View style={styles.navSpace} />
      </View>

      <Text style={styles.eyebrow}>DATA & BACKUP</Text>
      <Text style={styles.title}>训练数据导入导出</Text>
      <Text style={styles.intro}>全部数据仅保存在本机。导出为 JSON 文件可本地备份或迁移到新设备；导入可恢复。整个过程离线完成，不需要任何账号。</Text>

      <View style={styles.card}>
        <Download color={colors.signal} size={20} />
        <View style={styles.cardCopy}>
          <Text style={styles.cardTitle}>导出备份</Text>
          <Text style={styles.cardDesc}>生成包含计划、打卡记录、跳过记录、收藏与个性化设置的 JSON 文件。</Text>
        </View>
        <Pressable accessibilityRole="button" disabled={busy !== null} onPress={() => void handleExport()} style={[styles.primaryButton, busy !== null && styles.buttonDisabled]}>
          <Text style={styles.primaryButtonText}>{busy === 'export' ? '处理中' : '选择位置'}</Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        <Upload color={colors.cyan} size={20} />
        <View style={styles.cardCopy}>
          <Text style={styles.cardTitle}>导入备份</Text>
          <Text style={styles.cardDesc}>从系统文件中选择之前导出的 JSON，确认后覆盖当前训练数据。</Text>
        </View>
        <Pressable accessibilityRole="button" disabled={busy !== null} onPress={() => void handleImport()} style={[styles.importButton, busy !== null && styles.buttonDisabled]}>
          <Text style={styles.importButtonText}>{busy === 'import' ? '读取中' : '选择文件'}</Text>
        </Pressable>
      </View>

      {message ? (
        <View style={[styles.message, message.kind === 'ok' ? styles.messageOk : styles.messageError]}>
          {message.kind === 'ok' ? <Check color={colors.signal} size={15} /> : null}
          <Text style={styles.messageText}>{message.text}</Text>
        </View>
      ) : null}

      <Text style={styles.disclaimer}>备份文件不包含 DeepSeek API Key。请将 JSON 保存在可信位置；导入只在本机读取，不会上传文件。</Text>
    </Screen>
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
  card: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.xl, padding: spacing.lg, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  cardCopy: { flex: 1, minWidth: 0 },
  cardTitle: { ...typography.title, color: colors.text, fontSize: 15 },
  cardDesc: { ...typography.body, color: colors.textMuted, fontSize: 11, lineHeight: 16, marginTop: 4 },
  primaryButton: { height: 36, paddingHorizontal: spacing.lg, borderRadius: radii.pill, backgroundColor: colors.signal, alignItems: 'center', justifyContent: 'center' },
  primaryButtonText: { ...typography.label, color: colors.ink, fontSize: 12 },
  importButton: { height: 36, paddingHorizontal: spacing.lg, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.cyan, alignItems: 'center', justifyContent: 'center' },
  importButtonText: { ...typography.label, color: colors.cyan, fontSize: 12 },
  buttonDisabled: { opacity: 0.5 },
  message: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, marginTop: spacing.lg, padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  messageOk: { borderColor: colors.signal },
  messageError: { borderColor: colors.danger },
  messageText: { ...typography.body, color: colors.text, fontSize: 12, lineHeight: 18, flex: 1 },
  disclaimer: { ...typography.body, color: colors.textDim, fontSize: 10, lineHeight: 15, marginTop: spacing.xxl },
});
