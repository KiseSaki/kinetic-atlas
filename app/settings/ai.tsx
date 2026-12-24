import { useFocusEffect } from 'expo-router';
import { Bot, Check, ExternalLink, KeyRound, MessageSquareOff, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Linking, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Chip } from '@/components/Chip';
import { SettingsPage } from '@/components/settings/SettingsPage';
import { ActionButton } from '@/components/shared/ActionButton';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { ChatActionDialog } from '@/components/ai/ChatActionDialog';
import { AIConsentModal, aiScenarioDescriptions } from '@/components/ai/AIConsentModal';
import { createCredentialChecks, redactCurrentAISecret, setCurrentAIScenarioConsent, subscribeAIAccess, useAICredential, useActiveAISettings, useAIConnection } from '@/hooks/use-ai-credential';
import { aiConnection } from '@/services/ai-connection';
import { aiCredential } from '@/services/ai-credential';
import { aiEndpoint, aiEndpointScope, aiRecipient, AI_PROVIDER_LABELS, DEEPSEEK_ENDPOINT, OPENAI_ENDPOINT, type AIProvider } from '@/services/ai-endpoint';
import { useUserStore } from '@/stores/user-store';
import type { AppearanceColors } from '@/theme/appearance';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { AIRequestScenario, DeepSeekModelInfo } from '@/types/ai';

const { radii, spacing, typography } = appearanceTokens;
const consentScenarios: readonly AIRequestScenario[] = ['chat', 'plan', 'analysis'];
const providers: readonly AIProvider[] = ['deepseek', 'openai', 'custom'];
type ConnectionDraft = { provider: AIProvider; baseUrl: string; model: string };

export default function AISettingsScreen() {
  const { theme: { colors, scheme } } = useAppearance();
  const styles = makeStyles(colors);
  const aiSettings = useActiveAISettings();
  const updateAISettings = useUserStore((state) => state.updateAISettings);
  const chatSessions = useUserStore((state) => state.chatSessions);
  const [clearIds, setClearIds] = useState<string[]>();
  const [deletedCount, setDeletedCount] = useState<number>();

  const credential = useAICredential();
  const connection = useAIConnection();
  const endpoint = connection.connection?.endpoint ?? DEEPSEEK_ENDPOINT;
  const [draft, setDraft] = useState<ConnectionDraft | null>(null);
  const saved = { ...endpoint, model: connection.connection?.model ?? '' };
  const form = draft ?? saved;
  const connectionModified = form.provider !== saved.provider || form.baseUrl !== saved.baseUrl || form.model !== saved.model;
  const cleanupError = useUserStore((state) => state.credentialCleanupError);
  const [cleaning, setCleaning] = useState(false);
  const [keyInput, setKeyInput] = useState('');
  const [clearPrompt, setClearPrompt] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [consentScene, setConsentScene] = useState<AIRequestScenario | null>(null);
  const [models, setModels] = useState<DeepSeekModelInfo[] | null>(null);
  const [operation, setOperation] = useState<'test' | 'models'>();
  const [checks] = useState(createCredentialChecks);
  const generation = useRef(0);
  const credentialBusy = credential.status === 'restoring' || credential.status === 'saving' || credential.status === 'clearing';
  const connectionBusy = connection.status === 'loading' || connection.status === 'saving' || connection.status === 'authorizing';
  const busy = credentialBusy || connectionBusy;
  const canUseSettings = !busy && !connectionModified && connection.status === 'ready';
  const modified = keyInput.length > 0;
  const canCheck = canUseSettings && !modified && credential.available && !clearPrompt;
  const testing = operation === 'test';
  const loadingModels = operation === 'models';
  const flash = (kind: 'ok' | 'error', text: string) => setMessage({ kind, text });

  const invalidate = useCallback(() => {
    checks.cancel();
    setOperation(undefined);
    setMessage(null);
  }, [checks]);

  useFocusEffect(useCallback(() => {
    const stopSettings = useUserStore.subscribe((state, previous) => {
      if (state.aiSettings !== previous.aiSettings) invalidate();
    });
    const stopCredential = subscribeAIAccess(() => {
      invalidate();
      setModels(null);
    });
    return () => {
      generation.current += 1;
      stopSettings();
      stopCredential();
      invalidate();
      setKeyInput('');
      setDraft(null);
      setModels(null);
      setConsentScene(null);
      setClearIds(undefined);
      setDeletedCount(undefined);
      setClearPrompt(false);
    };
  }, [invalidate, setClearPrompt, setConsentScene]));

  const edit = (value: string) => {
    invalidate();
    setKeyInput(value);
    setClearPrompt(false);
    setModels(null);
  };

  const editConnection = (value: ConnectionDraft) => {
    edit('');
    setConsentScene(null);
    setDraft(value);
  };

  const saveConnection = async () => {
    if (busy || !connectionModified || connection.status !== 'ready') return;
    const attempt = ++generation.current;
    const oldScope = aiEndpointScope(endpoint);
    Keyboard.dismiss();
    if (!await aiConnection.save(form.provider, form.baseUrl, form.model) || attempt !== generation.current) return;
    setDraft(null);
    const next = aiConnection.getSnapshot().connection?.endpoint ?? DEEPSEEK_ENDPOINT;
    flash('ok', oldScope !== aiEndpointScope(next) ? '已保存接收方，请填写新的 API Key 并重新授权。' : '模型已保存。');
  };

  const updateCredential = async (action: 'save' | 'clear' | 'restore') => {
    if (busy || (action !== 'clear' && !canUseSettings) || (action === 'save' && !keyInput.trim())) return;
    const attempt = ++generation.current;
    Keyboard.dismiss();
    invalidate();
    setClearPrompt(false);
    if (action === 'clear') setKeyInput('');
    if (action === 'save') {
      try {
        aiEndpoint(endpoint.provider, endpoint.baseUrl, keyInput);
        if (endpoint.provider !== 'deepseek' && aiSettings.selectedModelId.includes(keyInput.trim())) throw new Error();
      } catch {
        flash('error', 'Key 与服务地址或模型 ID 重合。请检查三个字段后再保存。');
        return;
      }
    }
    const success = await (action === 'save' ? aiCredential.save(keyInput.trim(), aiEndpointScope(endpoint))
      : action === 'clear' ? aiCredential.clear() : aiConnection.restoreCredential());
    if (attempt !== generation.current || !success) return;
    setKeyInput('');
    if (action === 'clear') {
      if (!useUserStore.getState().credentialCleanupError) flash('ok', '本机凭据已清除。');
    } else if (action === 'save') {
      flash('ok', credential.scope === 'session' ? '凭据已保存到当前页面。' : '凭据已保存到本机安全存储。');
    }
  };

  const check = (kind: 'test' | 'models') => {
    if (!canCheck) return;
    void checks.run(kind, (result) => {
      if (result.status === 'loading') {
        setMessage(null);
        setOperation(result.kind);
        return;
      }
      setOperation(undefined);
      if (result.status === 'connected') flash('ok', '连接成功，当前凭据与所选模型可用。');
      else if (result.status === 'failed') flash('error', result.message);
      else {
        setModels(result.models);
        if (result.fallback) {
          updateAISettings({ selectedModelId: result.fallback });
          flash('error', `原模型已不可用，已切换为「${result.fallback}」。`);
        } else if (result.models.length) flash('ok', `已获取 ${result.models.length} 个可用模型。`);
      }
    });
  };

  const handleSelectModel = (modelId: string) => {
    invalidate();
    updateAISettings({ selectedModelId: modelId });
  };

  const handleToggleEnabled = (value: boolean) => {
    updateAISettings({ enabled: value });
  };

  const handleConsentAccept = async () => {
    if (!consentScene || !canUseSettings) return;
    await setCurrentAIScenarioConsent(consentScene, true);
    setConsentScene(null);
  };

  const handleClearChats = () => {
    if (!chatSessions.length) return;
    Keyboard.dismiss();
    setClearIds(chatSessions.map(({ id }) => id));
  };

  // 判断已选模型是否在当前列表中（用于失效提示）
  const selectedModelInList = models?.some((m) => m.id === aiSettings.selectedModelId) ?? true;

  return (
    <SettingsPage title="AI 设置" description="选择用于问答、计划辅助和训练分析的服务。每次发送前可核对接收方和内容。">
      {/* 功能开关 */}
      <SurfaceGroup style={styles.card}>
        <View style={styles.cardLeft}>
          <Bot color={colors.actionPrimary} size={20} accessible={false} />
          <View style={styles.cardCopy}>
            <Text style={styles.cardTitle}>启用 AI</Text>
            <Text style={styles.cardDesc}>关闭后停止发送训练内容，本地训练和已保存的凭据不变。</Text>
          </View>
        </View>
        <Switch
          accessibilityHint="切换 AI 计划、问答和分析功能"
          accessibilityLabel="启用 AI 功能"
          value={aiSettings.enabled}
          onValueChange={handleToggleEnabled}
          trackColor={{ false: colors.surfaceInset, true: colors.surfaceInset }}
          thumbColor={aiSettings.enabled ? colors.actionPrimary : colors.textSecondary}
        />
      </SurfaceGroup>

      <SurfaceGroup style={styles.section}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>AI 服务</Text>
        <Text style={styles.sectionDesc}>当前接收方 · {aiRecipient(endpoint)}</Text>
        <View style={styles.providerActions} accessibilityRole="radiogroup" accessibilityLabel="AI 服务">
          {providers.map((provider) => <Chip key={provider} label={AI_PROVIDER_LABELS[provider]} selectionRole="radio" selected={form.provider === provider}
            disabled={busy || connection.status !== 'ready'} onPress={() => {
              if (form.provider !== provider) editConnection(saved.provider === provider ? saved : {
                provider, baseUrl: provider === 'openai' ? OPENAI_ENDPOINT.baseUrl : provider === 'deepseek' ? DEEPSEEK_ENDPOINT.baseUrl : '', model: '',
              });
            }} />)}
        </View>
        {form.provider === 'custom' ? <>
          <View style={styles.keyInputRow}>
            <TextInput accessibilityLabel="HTTPS Base URL" keyboardAppearance={scheme} placeholder="https://api.example.com/v1" placeholderTextColor={colors.textSecondary}
              style={styles.keyInput} value={form.baseUrl} autoCapitalize="none" autoCorrect={false} autoComplete="off"
              editable={!busy && connection.status === 'ready'} onChangeText={(baseUrl) => editConnection({ ...form, baseUrl })} />
          </View>
          <Text style={styles.sectionDesc}>填写服务商给出的 HTTPS Base URL，保留 /v1 等路径前缀。应用会拼接 /chat/completions。网页端需要服务允许跨域请求。</Text>
        </> : null}
        {form.provider !== 'deepseek' ? <>
          <View style={styles.keyInputRow}>
            <TextInput accessibilityLabel="模型 ID" keyboardAppearance={scheme} placeholder={form.provider === 'openai' ? '模型 ID，例如 gpt-4.1-mini' : '服务商提供的聊天模型 ID'}
              placeholderTextColor={colors.textSecondary} style={styles.keyInput} value={form.model} autoCapitalize="none" autoCorrect={false} autoComplete="off"
              editable={!busy && connection.status === 'ready'} onChangeText={(model) => editConnection({ ...form, model })} />
          </View>
          <Text style={styles.sectionDesc}>使用支持 Chat Completions 的模型。测试连接会发送一条问候，服务商可能计费。</Text>
        </> : null}
        {connectionModified ? <>
          <Text style={styles.sectionDesc}>更换接收方会清除当前 Key 和场景授权。保存后需要重新填写 Key 并授权。</Text>
          <View style={styles.keyActions}>
            <ActionButton disabled={busy} style={styles.pairedAction} onPress={() => setDraft(null)}>取消修改</ActionButton>
            <ActionButton tone="primary" disabled={busy || connection.status !== 'ready'} style={styles.pairedAction}
              onPress={saveConnection}>{connectionBusy ? '保存中…' : '保存服务设置'}</ActionButton>
          </View>
        </> : null}
        {connection.error ? <Text accessibilityRole="alert" style={styles.modelError}>{connection.error}</Text> : null}
        {(connection.status === 'error' || connection.status === 'idle') ? <Pressable accessibilityRole="button"
          onPress={async () => { if (await aiConnection.restoreCredential()) setDraft(null); }} style={styles.smallButton}>
          <Text style={styles.secondaryButtonText}>重新读取服务设置</Text>
        </Pressable> : null}
      </SurfaceGroup>

      <SurfaceGroup style={styles.section}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>本机凭据</Text>
        <Text accessibilityLiveRegion="polite" style={styles.cardTitle}>
          {busy ? credential.status === 'clearing' ? '正在清除…' : credential.status === 'saving' ? '正在保存…' : '正在读取…'
            : credential.available ? '已配置，不显示原文' : '尚未配置'}
        </Text>
        <Text style={styles.sectionDesc}>
          {credential.scope === 'session' ? '仅当前页面可用，刷新或关闭后需重填。' : '凭据只存入本机安全存储，不随备份或同步迁移。'}
        </Text>
        {credential.error ? <>
          <Text accessibilityRole="alert" style={styles.modelError}>{credential.error}</Text>
          {credential.clearPending ? <ActionButton tone="danger" disabled={busy} onPress={() => updateCredential('clear')} style={styles.dangerButton}>重试清除</ActionButton>
            : !modified && !credential.available ? <Pressable accessibilityRole="button" disabled={busy}
            onPress={() => updateCredential('restore')} style={styles.smallButton}>
            <Text style={styles.secondaryButtonText}>重新读取凭据</Text>
          </Pressable> : null}
        </> : null}
        {cleanupError ? <>
          <Text accessibilityRole="alert" style={styles.modelError}>{cleanupError}</Text>
          <Pressable accessibilityRole="button" disabled={cleaning || busy} onPress={async () => {
            setCleaning(true);
            try { await useUserStore.getState().retryCredentialCleanup(); } finally { setCleaning(false); }
          }} style={styles.smallButton}>
            <Text style={styles.secondaryButtonText}>{cleaning ? '正在清理…' : '重试清理'}</Text>
          </Pressable>
        </> : null}
        <View style={styles.keyInputRow}>
          <KeyRound color={colors.textSecondary} size={16} accessible={false} />
          <TextInput accessibilityLabel="API Key" keyboardAppearance={scheme} autoCapitalize="none" autoComplete="off" autoCorrect={false}
            onChangeText={edit} placeholder={credential.available ? '输入新 Key 以更换' : '输入所选服务的 API Key'}
            placeholderTextColor={colors.textSecondary} secureTextEntry editable={canUseSettings && !credential.clearPending}
            style={styles.keyInput} value={keyInput} />
        </View>
        {modified ? <View style={styles.notice}>
          <Text accessibilityLiveRegion="polite" style={[styles.sectionDesc, styles.flex]}>输入尚未生效，保存后才能测试或获取模型。</Text>
          <Pressable accessibilityRole="button" disabled={busy} style={styles.smallButton} onPress={() => edit('')}>
            <Text style={styles.secondaryButtonText}>放弃输入</Text>
          </Pressable>
        </View> : <Text style={styles.sectionDesc}>测试使用已保存的凭据，仅向当前接收方发送一条问候。</Text>}
        <View style={styles.keyActions}>
          <ActionButton onPress={() => updateCredential('save')} disabled={!canUseSettings || !keyInput.trim() || credential.clearPending}
            style={styles.pairedAction}>保存 Key</ActionButton>
          <ActionButton disabled={testing || !canCheck} onPress={() => check('test')} style={styles.pairedAction}>{testing ? '正在测试…' : '测试连接'}</ActionButton>
        </View>
        {(credential.available || (credential.status === 'error' && !credential.clearPending)) && !clearPrompt ? <Pressable accessibilityRole="button" style={styles.smallButton}
          onPress={() => { invalidate(); setClearPrompt(true); }}>
          <Text style={styles.dangerButtonText}>清除本机凭据</Text>
        </Pressable> : null}
        {clearPrompt ? <>
          <Text style={styles.sectionDesc}>清除后需重新输入凭据。训练、对话和场景授权将保留。</Text>
          <View style={styles.keyActions}>
            <ActionButton onPress={() => setClearPrompt(false)} style={styles.pairedAction}>取消</ActionButton>
            <ActionButton tone="danger" onPress={() => updateCredential('clear')} style={styles.pairedAction}>确认清除</ActionButton>
          </View>
        </> : null}
      </SurfaceGroup>
      {message ? (
        <View accessibilityLiveRegion="polite" style={[styles.message, message.kind === 'ok' ? styles.messageOk : styles.messageError]}>
          {message.kind === 'ok' ? <Check color={colors.actionPrimary} size={15} /> : <MessageSquareOff color={colors.danger} size={15} />}
          <Text style={styles.messageText}>{message.text}</Text>
        </View>
      ) : null}

      {/* 模型选择 */}
      {endpoint.provider === 'deepseek' ? <SurfaceGroup style={styles.section}>
        <View style={styles.modelSectionHeader}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>模型选择</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="刷新模型列表"
            disabled={loadingModels || !canCheck}
            onPress={() => check('models')}
            style={[styles.refreshButton, (loadingModels || !canCheck) && styles.buttonDisabled]}
          >
            {loadingModels ? <ActivityIndicator color={colors.actionPrimary} size={14} /> : <RefreshCw color={colors.actionPrimary} size={14} />}
            <Text style={styles.refreshText}>{loadingModels ? '获取中...' : '获取可用模型'}</Text>
          </Pressable>
        </View>
        <Text style={styles.sectionDesc}>
          所有场景共用一个模型。「获取可用模型」只请求 DeepSeek 模型目录。
        </Text>
        <Text style={styles.currentModelText}>
          当前模型 · <Text style={styles.currentModelId}>{redactCurrentAISecret(aiSettings.selectedModelId) || '未选择'}</Text>
        </Text>

        {/* 无 Key 时提示 */}
        {!credential.available && !models && (
          <Text style={styles.modelHint}>请先保存本机凭据。</Text>
        )}

        {/* 模型列表 */}
        {models && models.length > 0 && (
          <View style={styles.modelList} accessibilityRole="radiogroup" accessibilityLabel="可用模型">
            {models.map((model, index) => {
              const selected = model.id === aiSettings.selectedModelId;
              return (
                <Pressable
                  accessibilityLabel={`选择模型 ${model.id}`}
                  accessibilityRole="radio"
                  accessibilityState={{ selected, checked: selected }} aria-checked={selected}
                  key={model.id}
                  onPress={() => handleSelectModel(model.id)}
                  style={[styles.modelItem, index > 0 && styles.divider, selected && styles.modelItemSelected]}
                >
                  <View style={[styles.radio, selected && styles.radioSelected]}>
                    {selected ? <Check color={colors.onActionPrimary} size={12} accessible={false} /> : null}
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


      </SurfaceGroup> : null}

      <SurfaceGroup style={styles.section}>
        <View style={styles.sectionHeading}>
          <ShieldCheck color={colors.actionPrimary} size={20} accessible={false} />
          <Text accessibilityRole="header" style={styles.sectionTitle}>场景授权</Text>
        </View>
        <Text style={styles.sectionDesc}>分别管理三个场景。身体信息在发送预览中逐次选择，默认排除。</Text>
        <View style={styles.sceneList}>
          {consentScenarios.map((scenario, index) => {
            const allowed = aiSettings.sceneConsent?.[scenario] === true;
            const { title } = aiScenarioDescriptions[scenario];
            return (
              <View key={scenario} style={[styles.sceneRow, index > 0 && styles.divider]}>
                <View style={styles.cardCopy}>
                  <Text style={styles.cardTitle}>{title}</Text>
                  <Text style={styles.cardDesc}>{allowed ? '已授权' : '未授权'}</Text>
                </View>
                <Pressable accessibilityLabel={(allowed ? '撤回' : '授权') + title} accessibilityRole="button"
                  disabled={!canUseSettings} onPress={() => allowed ? void setCurrentAIScenarioConsent(scenario, false) : setConsentScene(scenario)}
                  style={[styles.sceneButton, !canUseSettings && styles.buttonDisabled]}>
                  <Text style={styles.secondaryButtonText}>{allowed ? '撤回' : '授权'}</Text>
                </Pressable>
              </View>
            );
          })}
        </View>
      </SurfaceGroup>

      {/* 对话管理 */}
      <SurfaceGroup style={styles.section}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>对话记录</Text>
        <Text style={styles.sectionDesc}>当前共 {chatSessions.length} 个对话会话</Text>
        {deletedCount ? <Text accessibilityLiveRegion="polite" style={styles.sectionDesc}>已从本机删除 {deletedCount} 段对话。下次合并或上传后会传到远端。</Text> : null}
        <ActionButton icon={Trash2} tone="danger" disabled={!chatSessions.length} onPress={handleClearChats} style={styles.dangerButton}>清理全部对话</ActionButton>
      </SurfaceGroup>

      {endpoint.provider !== 'custom' ? <Pressable accessibilityRole="button"
        onPress={() => { void Linking.openURL(endpoint.provider === 'deepseek' ? 'https://platform.deepseek.com/' : 'https://platform.openai.com/'); }} style={styles.linkRow}>
        <ExternalLink color={colors.textSecondary} size={15} />
        <Text style={styles.linkText}>{AI_PROVIDER_LABELS[endpoint.provider]} 开放平台</Text>
      </Pressable> : null}

      <Text style={styles.disclaimer}>AI 回答仅供参考。</Text>

      {clearIds ? <ChatActionDialog action={{ kind: 'clear', ids: clearIds }} onClose={() => setClearIds(undefined)}
        onDone={(count) => { setDeletedCount(count); setClearIds(undefined); }} /> : null}
      {consentScene ? (
        <AIConsentModal scenario={consentScene} recipient={aiRecipient(endpoint)} onAccept={handleConsentAccept} onDecline={() => setConsentScene(null)} />
      ) : null}
    </SettingsPage>
  );
}

const makeStyles = (colors: AppearanceColors) => StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, marginTop: spacing.lg, padding: spacing.lg },
  cardLeft: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, flex: 1 },
  cardCopy: { flex: 1, minWidth: 0 },
  cardTitle: { ...typography.section, color: colors.textPrimary, fontSize: 15 },
  cardDesc: { ...typography.body, color: colors.textSecondary, fontSize: 14, lineHeight: 20, marginTop: 4 },
  section: { marginTop: spacing.lg, padding: spacing.lg },
  sectionTitle: { ...typography.section, color: colors.textPrimary, flexShrink: 1 },
  sectionDesc: { ...typography.supporting, color: colors.textSecondary, marginTop: spacing.xs },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  sceneList: { marginTop: spacing.sm },
  sceneRow: { minHeight: 60, gap: spacing.md, flexDirection: 'row', alignItems: 'center', paddingVertical: spacing.xs },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider },
  sceneButton: { minWidth: 62, minHeight: 48, borderRadius: radii.control, backgroundColor: colors.surfaceInset,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm },
  keyInputRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md, minHeight: 48, borderRadius: radii.control, borderWidth: 1, borderColor: colors.controlBorder, backgroundColor: colors.surfaceInset, paddingHorizontal: spacing.md },
  keyInput: { ...typography.body, flex: 1, minWidth: 0, minHeight: 48, color: colors.textPrimary, paddingHorizontal: spacing.xs },
  notice: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center' },
  providerActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
  flex: { flex: 1, minWidth: 0 },
  smallButton: { minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start', paddingHorizontal: spacing.xs, marginTop: spacing.xs },
  keyActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
  pairedAction: { flexGrow: 1, flexBasis: 110 },
  secondaryButtonText: { ...typography.supporting, color: colors.actionPrimary, fontSize: 14 },
  buttonDisabled: { opacity: 0.45 },
  // 模型选择区域
  modelSectionHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, justifyContent: 'space-between' },
  refreshButton: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 48, paddingHorizontal: spacing.md, borderRadius: radii.button, backgroundColor: colors.surfaceInset },
  refreshText: { ...typography.supporting, color: colors.actionPrimary, flexShrink: 1 },
  currentModelText: { ...typography.body, color: colors.textSecondary, fontSize: 14, marginTop: spacing.sm },
  currentModelId: { ...typography.supporting, color: colors.actionPrimary, fontSize: 14 },
  modelHint: { ...typography.body, color: colors.textSecondary, fontSize: 14, marginTop: spacing.md, lineHeight: 20 },
  modelList: { marginTop: spacing.md },
  modelItem: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: spacing.md, paddingVertical: spacing.md, paddingHorizontal: spacing.sm },
  modelItemSelected: { backgroundColor: colors.surfaceInset },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: colors.controlBorder, alignItems: 'center', justifyContent: 'center' },
  radioSelected: { borderColor: colors.actionPrimary, backgroundColor: colors.actionPrimary },
  modelCopy: { flex: 1, minWidth: 0 },
  modelId: { ...typography.supporting, color: colors.textPrimary, fontSize: 14 },
  modelIdSelected: { color: colors.actionPrimary },
  modelOwner: { ...typography.body, color: colors.textSecondary, fontSize: 14, marginTop: 2 },
  modelError: { ...typography.body, color: colors.danger, fontSize: 14, marginTop: spacing.md, lineHeight: 20 },
  dangerButton: { marginTop: spacing.md },
  dangerButtonText: { ...typography.supporting, color: colors.danger, fontSize: 14 },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.lg },
  linkText: { ...typography.supporting, color: colors.textSecondary, fontSize: 14 },
  message: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, marginTop: spacing.lg, padding: spacing.md, borderRadius: radii.control, backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.controlBorder },
  messageOk: { borderColor: colors.actionPrimary },
  messageError: { borderColor: colors.danger },
  messageText: { ...typography.body, color: colors.textPrimary, fontSize: 14, lineHeight: 20, flex: 1 },
  disclaimer: { ...typography.body, color: colors.textSecondary, fontSize: 14, lineHeight: 20, marginTop: spacing.xxl },
});
