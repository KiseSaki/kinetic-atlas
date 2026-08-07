import { useRouter } from 'expo-router';
import { ArrowLeft, Bot, Check, Eye, EyeOff, ExternalLink, KeyRound, MessageSquareOff, ShieldCheck, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Alert as RNAlert, Linking, Platform, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { AIConsentModal } from '@/components/ai/AIConsentModal';
import { testAIConnection } from '@/services/ai-service';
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

export default function AISettingsScreen() {
  const router = useRouter();
  const aiSettings = useUserStore((state) => state.aiSettings);
  const updateAISettings = useUserStore((state) => state.updateAISettings);
  const setAIConsent = useUserStore((state) => state.setAIConsent);
  const chatSessions = useUserStore((state) => state.chatSessions);
  const clearAllChatSessions = useUserStore((state) => state.clearAllChatSessions);

  const [keyInput, setKeyInput] = useState(aiSettings.apiKey);
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [consentModalVisible, setConsentModalVisible] = useState(false);

  const flash = (kind: 'ok' | 'error', text: string) => setMessage({ kind, text });

  const handleSaveKey = () => {
    const trimmed = keyInput.trim();
    updateAISettings({ apiKey: trimmed });
    flash('ok', trimmed ? 'API Key 已保存（仅存储在本机）' : 'API Key 已清除');
  };

  const handleTest = async () => {
    const trimmed = keyInput.trim();
    if (!trimmed) {
      flash('error', '请先输入 API Key');
      return;
    }
    // 先保存再测试
    updateAISettings({ apiKey: trimmed });
    try {
      setTesting(true);
      await testAIConnection(trimmed);
      flash('ok', '连接成功，API Key 有效');
    } catch (error) {
      flash('error', error instanceof Error ? error.message : '连接测试失败');
    } finally {
      setTesting(false);
    }
  };

  const handleToggleEnabled = (value: boolean) => {
    updateAISettings({ enabled: value });
  };

  const handleToggleConsent = (value: boolean) => {
    if (value) {
      // 开启同意时弹出说明
      setConsentModalVisible(true);
    } else {
      setAIConsent(false);
      flash('ok', '已撤回 AI 隐私同意');
    }
  };

  const handleConsentAccept = () => {
    setAIConsent(true);
    setConsentModalVisible(false);
    flash('ok', '已同意 AI 隐私条款');
  };

  const handleConsentDecline = () => {
    setConsentModalVisible(false);
  };

  const handleClearChats = () => {
    if (chatSessions.length === 0) {
      flash('error', '暂无对话记录可清理');
      return;
    }
    confirmWeb(
      '清理全部对话',
      `将删除 ${chatSessions.length} 个对话会话及其所有消息，此操作不可撤销。确定继续吗？`,
      () => {
        clearAllChatSessions();
        flash('ok', '已清理全部对话记录');
      },
    );
  };

  const openDeepSeekPrivacy = () => {
    Linking.openURL('https://platform.deepseek.com/');
  };

  return (
    <Screen scroll contentStyle={styles.content}>
      <View style={styles.nav}>
        <Pressable accessibilityLabel="返回" onPress={() => router.back()} style={styles.navButton}><ArrowLeft color={colors.text} size={21} /></Pressable>
        <Text style={styles.navTitle}>AI 设置</Text>
        <View style={styles.navSpace} />
      </View>

      <Text style={styles.eyebrow}>DEEPSEEK AI</Text>
      <Text style={styles.title}>AI 辅助训练</Text>
      <Text style={styles.intro}>接入 DeepSeek API，通过 AI 生成训练计划、进行健身问答和训练数据分析。API Key 仅保存在本机，不参与 WebDAV 同步。</Text>

      {/* 功能开关 */}
      <View style={styles.card}>
        <View style={styles.cardLeft}>
          <Bot color={colors.signal} size={20} />
          <View style={styles.cardCopy}>
            <Text style={styles.cardTitle}>AI 功能</Text>
            <Text style={styles.cardDesc}>开启后可使用 AI 计划生成、健身问答和训练分析</Text>
          </View>
        </View>
        <Switch
          value={aiSettings.enabled}
          onValueChange={handleToggleEnabled}
          trackColor={{ false: colors.surfaceMuted, true: colors.signalSoft }}
          thumbColor={aiSettings.enabled ? colors.signal : colors.textDim}
        />
      </View>

      {/* API Key 输入 */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>API Key</Text>
        <Text style={styles.sectionDesc}>在 DeepSeek 平台获取 API Key，仅存储在本机</Text>
        <View style={styles.keyInputRow}>
          <KeyRound color={colors.textDim} size={16} />
          <TextInput
            accessibilityLabel="DeepSeek API Key"
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={setKeyInput}
            placeholder="sk-..."
            placeholderTextColor={colors.textDim}
            secureTextEntry={!showKey}
            style={styles.keyInput}
            value={keyInput}
          />
          <Pressable accessibilityLabel={showKey ? '隐藏 Key' : '显示 Key'} onPress={() => setShowKey(!showKey)} style={styles.eyeButton}>
            {showKey ? <EyeOff color={colors.textMuted} size={16} /> : <Eye color={colors.textMuted} size={16} />}
          </Pressable>
        </View>
        <View style={styles.keyActions}>
          <Pressable accessibilityRole="button" onPress={handleSaveKey} style={styles.secondaryButton}>
            <Text style={styles.secondaryButtonText}>保存 Key</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={testing || !keyInput.trim()}
            onPress={handleTest}
            style={[styles.secondaryButton, (testing || !keyInput.trim()) && styles.buttonDisabled]}
          >
            {testing ? <ActivityIndicator color={colors.cyan} size="small" /> : null}
            <Text style={styles.secondaryButtonText}>测试连接</Text>
          </Pressable>
        </View>
      </View>

      {/* 隐私同意 */}
      <View style={styles.card}>
        <View style={styles.cardLeft}>
          <ShieldCheck color={colors.cyan} size={20} />
          <View style={styles.cardCopy}>
            <Text style={styles.cardTitle}>隐私同意</Text>
            <Text style={styles.cardDesc}>
              {aiSettings.consentAccepted ? '已同意：训练数据将发送到 DeepSeek 服务器' : '使用 AI 功能前需同意数据发送条款'}
            </Text>
          </View>
        </View>
        <Switch
          value={aiSettings.consentAccepted}
          onValueChange={handleToggleConsent}
          trackColor={{ false: colors.surfaceMuted, true: colors.signalSoft }}
          thumbColor={aiSettings.consentAccepted ? colors.cyan : colors.textDim}
        />
      </View>

      {/* 对话管理 */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>对话记录</Text>
        <Text style={styles.sectionDesc}>当前共 {chatSessions.length} 个对话会话</Text>
        <Pressable accessibilityRole="button" onPress={handleClearChats} style={[styles.dangerButton, chatSessions.length === 0 && styles.buttonDisabled]}>
          <Trash2 color={colors.danger} size={15} />
          <Text style={styles.dangerButtonText}>清理全部对话</Text>
        </Pressable>
      </View>

      {/* DeepSeek 链接 */}
      <Pressable accessibilityRole="button" onPress={openDeepSeekPrivacy} style={styles.linkRow}>
        <ExternalLink color={colors.textDim} size={15} />
        <Text style={styles.linkText}>DeepSeek 开放平台</Text>
      </Pressable>

      {message ? (
        <View style={[styles.message, message.kind === 'ok' ? styles.messageOk : styles.messageError]}>
          {message.kind === 'ok' ? <Check color={colors.signal} size={15} /> : <MessageSquareOff color={colors.danger} size={15} />}
          <Text style={styles.messageText}>{message.text}</Text>
        </View>
      ) : null}

      <Text style={styles.disclaimer}>AI 回答仅供参考，不涉及医疗诊断或治疗承诺。API Key 不会出现在任何日志、聊天记录或持久化日志中。</Text>

      <AIConsentModal visible={consentModalVisible} onAccept={handleConsentAccept} onDecline={handleConsentDecline} />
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
  card: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, marginTop: spacing.xl, padding: spacing.lg, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  cardLeft: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, flex: 1 },
  cardCopy: { flex: 1, minWidth: 0 },
  cardTitle: { ...typography.title, color: colors.text, fontSize: 15 },
  cardDesc: { ...typography.body, color: colors.textMuted, fontSize: 11, lineHeight: 16, marginTop: 4 },
  section: { marginTop: spacing.xxl, paddingBottom: spacing.lg, borderBottomWidth: 1, borderBottomColor: colors.border },
  sectionTitle: { ...typography.title, color: colors.text, fontSize: 16 },
  sectionDesc: { ...typography.body, color: colors.textDim, fontSize: 11, marginTop: 4 },
  keyInputRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md, height: 50, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: spacing.md },
  keyInput: { flex: 1, color: colors.text, fontSize: 14, paddingHorizontal: spacing.xs },
  eyeButton: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  keyActions: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.md },
  secondaryButton: { flex: 1, height: 44, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.cyan, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: spacing.sm },
  secondaryButtonText: { ...typography.label, color: colors.cyan, fontSize: 13 },
  buttonDisabled: { opacity: 0.45 },
  dangerButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, marginTop: spacing.md, height: 44, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.danger },
  dangerButtonText: { ...typography.label, color: colors.danger, fontSize: 13 },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.lg },
  linkText: { ...typography.label, color: colors.textDim, fontSize: 11 },
  message: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, marginTop: spacing.lg, padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  messageOk: { borderColor: colors.signal },
  messageError: { borderColor: colors.danger },
  messageText: { ...typography.body, color: colors.text, fontSize: 12, lineHeight: 18, flex: 1 },
  disclaimer: { ...typography.body, color: colors.textDim, fontSize: 10, lineHeight: 15, marginTop: spacing.xxl },
});
