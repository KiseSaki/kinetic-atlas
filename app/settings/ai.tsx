import { useRouter } from 'expo-router';
import { ArrowLeft, Bot, Check, Eye, EyeOff, ExternalLink, KeyRound, MessageSquareOff, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Alert as RNAlert, Linking, Platform, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { AIConsentModal } from '@/components/ai/AIConsentModal';
import { listDeepSeekModels, testAIConnection } from '@/services/ai-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import type { DeepSeekModelInfo } from '@/types/ai';
import { DEFAULT_DEEPSEEK_MODEL } from '@/types/ai';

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

  // 模型目录临时状态，不持久化
  const [models, setModels] = useState<DeepSeekModelInfo[] | null>(null);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);

  const flash = (kind: 'ok' | 'error', text: string) => setMessage({ kind, text });

  const handleSaveKey = () => {
    const trimmed = keyInput.trim();
    updateAISettings({ apiKey: trimmed });
    flash('ok', trimmed ? 'API Key 已保存（仅存储在本机）' : 'API Key 已清除');
  };

  /** 获取可用模型列表 */
  const handleFetchModels = async () => {
    const trimmed = keyInput.trim();
    if (!trimmed) {
      flash('error', '请先输入 API Key');
      return;
    }
    // 先保存 Key 再获取
    updateAISettings({ apiKey: trimmed });
    setLoadingModels(true);
    setModelError(null);
    try {
      const list = await listDeepSeekModels(trimmed);
      setModels(list);

      if (list.length === 0) {
        setModelError('当前账号没有可用模型');
        return;
      }

      // 检查已选模型是否仍在列表中
      const currentModel = aiSettings.selectedModelId;
      const stillExists = list.some((m) => m.id === currentModel);

      if (!stillExists) {
        // 优先选择 Flash，否则选择返回列表第一项
        const flashModel = list.find((m) => m.id === DEFAULT_DEEPSEEK_MODEL);
        const fallback = flashModel ?? list[0]!;
        updateAISettings({ selectedModelId: fallback.id });
        flash('error', `已选模型「${currentModel}」已不可用，已切换为「${fallback.id}」`);
      } else {
        flash('ok', `获取成功，共 ${list.length} 个可用模型`);
      }
    } catch (error) {
      // 请求失败时保留之前选中的模型，不静默清空
      setModelError(error instanceof Error ? error.message : '获取模型列表失败');
    } finally {
      setLoadingModels(false);
    }
  };

  /** 测试连接并获取模型 */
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
      await testAIConnection(trimmed, aiSettings.selectedModelId);
      flash('ok', '连接成功，API Key 有效');
    } catch (error) {
      flash('error', error instanceof Error ? error.message : '连接测试失败');
    } finally {
      setTesting(false);
    }
  };

  const handleSelectModel = (modelId: string) => {
    updateAISettings({ selectedModelId: modelId });
  };

  const handleToggleEnabled = (value: boolean) => {
    updateAISettings({ enabled: value });
  };

  const handleToggleConsent = (value: boolean) => {
    if (value) {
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

  // 判断已选模型是否在当前列表中（用于失效提示）
  const selectedModelInList = models?.some((m) => m.id === aiSettings.selectedModelId) ?? true;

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
          accessibilityHint="切换 AI 计划、问答和分析功能"
          accessibilityLabel="启用 AI 功能"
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

      {/* 模型选择 */}
      <View style={styles.section}>
        <View style={styles.modelSectionHeader}>
          <Text style={styles.sectionTitle}>模型选择</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="刷新模型列表"
            disabled={loadingModels || !keyInput.trim()}
            onPress={handleFetchModels}
            style={[styles.refreshButton, (loadingModels || !keyInput.trim()) && styles.buttonDisabled]}
          >
            {loadingModels ? <ActivityIndicator color={colors.cyan} size={14} /> : <RefreshCw color={colors.cyan} size={14} />}
            <Text style={styles.refreshText}>{loadingModels ? '获取中...' : '获取可用模型'}</Text>
          </Pressable>
        </View>
        <Text style={styles.sectionDesc}>
          所有 AI 功能使用同一个模型。健身问答使用非思考模式；计划生成和训练分析使用思考模式。
        </Text>
        <Text style={styles.currentModelText}>
          当前模型：<Text style={styles.currentModelId}>{aiSettings.selectedModelId || '未选择'}</Text>
        </Text>

        {/* 无 Key 时提示 */}
        {!keyInput.trim() && !models && (
          <Text style={styles.modelHint}>请先填写 API Key，然后点击「获取可用模型」</Text>
        )}

        {/* 模型列表 */}
        {models && models.length > 0 && (
          <View style={styles.modelList}>
            {models.map((model) => {
              const selected = model.id === aiSettings.selectedModelId;
              return (
                <Pressable
                  accessibilityLabel={`选择模型 ${model.id}`}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  key={model.id}
                  onPress={() => handleSelectModel(model.id)}
                  style={[styles.modelItem, selected && styles.modelItemSelected]}
                >
                  <View style={[styles.radio, selected && styles.radioSelected]}>
                    {selected ? <Check color={colors.ink} size={12} /> : null}
                  </View>
                  <View style={styles.modelCopy}>
                    <Text style={[styles.modelId, selected && styles.modelIdSelected]}>{model.id}</Text>
                    {model.ownedBy ? <Text style={styles.modelOwner}>{model.ownedBy}</Text> : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}

        {/* 空列表提示 */}
        {models && models.length === 0 && (
          <Text style={styles.modelError}>当前账号没有可用模型，请检查 API Key 或账户状态。</Text>
        )}

        {/* 已选模型失效提示 */}
        {models && models.length > 0 && !selectedModelInList && (
          <Text style={styles.modelError}>已选模型不在当前列表中，请重新选择或刷新模型列表。</Text>
        )}

        {/* 请求错误提示 */}
        {modelError && (
          <Text style={styles.modelError}>{modelError}</Text>
        )}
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
          accessibilityHint="允许将训练数据发送到 DeepSeek 服务器"
          accessibilityLabel="同意 AI 隐私条款"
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
  // 模型选择区域
  modelSectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  refreshButton: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, height: 34, paddingHorizontal: spacing.md, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.cyan },
  refreshText: { ...typography.label, color: colors.cyan, fontSize: 12 },
  currentModelText: { ...typography.body, color: colors.textMuted, fontSize: 12, marginTop: spacing.sm },
  currentModelId: { ...typography.label, color: colors.signal, fontSize: 12 },
  modelHint: { ...typography.body, color: colors.textDim, fontSize: 11, marginTop: spacing.md, lineHeight: 16 },
  modelList: { marginTop: spacing.md, gap: spacing.sm },
  modelItem: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md, paddingHorizontal: spacing.lg, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  modelItemSelected: { borderColor: colors.signal, backgroundColor: colors.signalSoft },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  radioSelected: { borderColor: colors.signal, backgroundColor: colors.signal },
  modelCopy: { flex: 1 },
  modelId: { ...typography.label, color: colors.text, fontSize: 13 },
  modelIdSelected: { color: colors.signal },
  modelOwner: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 2 },
  modelError: { ...typography.body, color: colors.danger, fontSize: 11, marginTop: spacing.md, lineHeight: 16 },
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
