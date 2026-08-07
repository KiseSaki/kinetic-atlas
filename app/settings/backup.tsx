import { useRouter } from 'expo-router';
import { ArrowLeft, Check, Download, Upload } from 'lucide-react-native';
import { useState } from 'react';
import { Alert as RNAlert, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Screen } from '@/components/Screen';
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
  const [pasteValue, setPasteValue] = useState('');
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
      return;
    }
    setMessage({ kind: 'ok', text: '已生成备份内容，请复制并保存到安全位置。' });
  };

  const handleExport = () => {
    const json = createBackup();
    const date = new Date().toISOString().slice(0, 10);
    downloadText(`kinetic-atlas-backup-${date}.json`, json);
    setMessage({ kind: 'ok', text: '备份已生成，包含全部计划、打卡记录与个性化设置。' });
  };

  const handleImport = () => {
    if (!pasteValue.trim()) {
      setMessage({ kind: 'error', text: '请先粘贴备份 JSON 内容。' });
      return;
    }
    const onConfirm = () => {
      try {
        const summary = importBackup(pasteValue.trim());
        setMessage({ kind: 'ok', text: `导入成功：${summary.plans} 个计划、${summary.logs} 条记录、${summary.skips} 条跳过记录、${summary.favorites} 个收藏、${summary.bodyWeightRecords} 条体重记录。` });
        setPasteValue('');
      } catch (error) {
        setMessage({ kind: 'error', text: error instanceof Error ? error.message : '导入失败，备份内容无效。' });
      }
    };
    confirmWeb('导入备份', '导入会用备份覆盖当前训练数据，且不可撤销。建议先导出当前数据。确定继续吗？', onConfirm);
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
        <Pressable accessibilityRole="button" onPress={handleExport} style={styles.primaryButton}>
          <Text style={styles.primaryButtonText}>导出</Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        <Upload color={colors.cyan} size={20} />
        <View style={styles.cardCopy}>
          <Text style={styles.cardTitle}>导入备份</Text>
          <Text style={styles.cardDesc}>粘贴之前导出的 JSON 内容，将覆盖当前训练数据。</Text>
        </View>
      </View>
      <TextInput
        accessibilityLabel="备份 JSON 内容"
        multiline
        onChangeText={setPasteValue}
        placeholder="在此粘贴备份 JSON…"
        placeholderTextColor={colors.textDim}
        style={styles.pasteInput}
        value={pasteValue}
      />
      <Pressable accessibilityRole="button" onPress={handleImport} style={styles.secondaryButton}>
        <Text style={styles.secondaryButtonText}>导入并覆盖</Text>
      </Pressable>

      {message ? (
        <View style={[styles.message, message.kind === 'ok' ? styles.messageOk : styles.messageError]}>
          {message.kind === 'ok' ? <Check color={colors.signal} size={15} /> : null}
          <Text style={styles.messageText}>{message.text}</Text>
        </View>
      ) : null}

      <Text style={styles.disclaimer}>当前没有云端同步。未来若引入账户同步，会先补充冲突解决、隐私与删除策略，且不会因此破坏离线可用性。</Text>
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
  pasteInput: { marginTop: spacing.md, minHeight: 140, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, color: colors.text, padding: spacing.md, fontSize: 12, textAlignVertical: 'top' },
  secondaryButton: { marginTop: spacing.md, height: 44, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.cyan, alignItems: 'center', justifyContent: 'center' },
  secondaryButtonText: { ...typography.label, color: colors.cyan, fontSize: 13 },
  message: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, marginTop: spacing.lg, padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  messageOk: { borderColor: colors.signal },
  messageError: { borderColor: colors.danger },
  messageText: { ...typography.body, color: colors.text, fontSize: 12, lineHeight: 18, flex: 1 },
  disclaimer: { ...typography.body, color: colors.textDim, fontSize: 10, lineHeight: 15, marginTop: spacing.xxl },
});
