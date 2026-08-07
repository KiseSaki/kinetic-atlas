import { useRouter } from 'expo-router';
import {
  ArrowLeft,
  Bot,
  MessageCircle,
  Plus,
  Send,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react-native';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert as RNAlert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Screen } from '@/components/Screen';
import { StatePanel } from '@/components/StatePanel';
import { AIConsentModal } from '@/components/ai/AIConsentModal';
import { ChatBubble } from '@/components/ai/ChatBubble';
import { PlanPreviewCard } from '@/components/ai/PlanPreviewCard';
import { exercises as allExercises } from '@/data';
import { buildAIContext } from '@/services/ai-prompt-builder';
import { latestWeight } from '@/services/body-weight-service';
import {
  aiPlanToCreateInput,
  chatWithAI,
  extractPlanFromResponse,
  matchExercisesByName,
} from '@/services/ai-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import type { AIGeneratedPlanPreview, ChatMessage } from '@/types/ai';

/** 快捷提问模板 */
const QUICK_TEMPLATES = [
  '帮我分析最近的训练数据',
  '我想增加胸肌训练量，有什么建议？',
  '新手增肌应该怎么安排训练计划？',
  '深蹲时膝盖内扣怎么纠正？',
];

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

export default function AIChatScreen() {
  const router = useRouter();
  const profile = useUserStore((s) => s.profile);
  const workoutLogs = useUserStore((s) => s.workoutLogs);
  const bodyWeightRecords = useUserStore((s) => s.bodyWeightRecords);
  const aiSettings = useUserStore((s) => s.aiSettings);
  const setAIConsent = useUserStore((s) => s.setAIConsent);
  const chatSessions = useUserStore((s) => s.chatSessions);
  const createChatSession = useUserStore((s) => s.createChatSession);
  const addChatMessage = useUserStore((s) => s.addChatMessage);
  const deleteChatSession = useUserStore((s) => s.deleteChatSession);
  const clearAllChatSessions = useUserStore((s) => s.clearAllChatSessions);
  const createPlan = useUserStore((s) => s.createPlan);
  const activatePlan = useUserStore((s) => s.activatePlan);

  const [activeSessionId, setActiveSessionId] = useState<string | null>(
    chatSessions.length > 0 ? chatSessions[chatSessions.length - 1]!.id : null,
  );
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [consentVisible, setConsentVisible] = useState(false);
  const [pendingInput, setPendingInput] = useState<string | null>(null);
  const [planPreview, setPlanPreview] = useState<AIGeneratedPlanPreview | null>(null);
  const listRef = useRef<FlatList<ChatMessage>>(null);

  const weight = useMemo(() => latestWeight(bodyWeightRecords), [bodyWeightRecords]);

  const apiKeyReady = aiSettings.apiKey.trim().length > 0;
  const aiEnabled = aiSettings.enabled;
  const consentAccepted = aiSettings.consentAccepted;

  const activeSession = useMemo(
    () => chatSessions.find((s) => s.id === activeSessionId) ?? null,
    [chatSessions, activeSessionId],
  );

  const messages = activeSession?.messages ?? [];

  /** 确保有活跃会话 */
  const ensureSession = useCallback((): string => {
    if (activeSessionId && chatSessions.some((s) => s.id === activeSessionId)) {
      return activeSessionId;
    }
    const newId = createChatSession();
    setActiveSessionId(newId);
    return newId;
  }, [activeSessionId, chatSessions, createChatSession]);

  /** 发送消息 */
  const handleSend = async (text?: string) => {
    const content = (text ?? input).trim();
    if (!content || sending) return;

    if (!apiKeyReady || !aiEnabled) return;

    // 首次使用需弹窗同意
    if (!consentAccepted) {
      setPendingInput(content);
      setConsentVisible(true);
      return;
    }

    const sessionId = ensureSession();
    setInput('');
    setError(null);
    setPlanPreview(null);

    // 添加用户消息
    addChatMessage(sessionId, 'user', content);

    // 获取当前会话消息（包含刚添加的）
    const currentSession = useUserStore.getState().chatSessions.find((s) => s.id === sessionId);
    const chatMessages: ChatMessage[] = currentSession?.messages ?? [];

    setSending(true);
    try {
      const context = buildAIContext(profile, weight, workoutLogs, allExercises);
      const reply = await chatWithAI(aiSettings.apiKey, aiSettings.selectedModelId, chatMessages, context);
      addChatMessage(sessionId, 'assistant', reply);

      // 检测回复中是否包含计划 JSON
      const plan = extractPlanFromResponse(reply);
      if (plan) {
        const preview = matchExercisesByName(plan, allExercises);
        setPlanPreview(preview);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '发送消息时出错，请重试');
    } finally {
      setSending(false);
    }
  };

  /** 同意隐私条款后继续发送 */
  const handleConsentAccept = () => {
    setAIConsent(true);
    setConsentVisible(false);
    if (pendingInput) {
      const text = pendingInput;
      setPendingInput(null);
      // 同意后自动发送
      (async () => {
        const content = text.trim();
        if (!content) return;
        const sessionId = ensureSession();
        setInput('');
        setError(null);
        setPlanPreview(null);
        addChatMessage(sessionId, 'user', content);
        const currentSession = useUserStore.getState().chatSessions.find((s) => s.id === sessionId);
        const chatMessages: ChatMessage[] = currentSession?.messages ?? [];
        setSending(true);
        try {
          const context = buildAIContext(profile, weight, workoutLogs, allExercises);
          const reply = await chatWithAI(aiSettings.apiKey, aiSettings.selectedModelId, chatMessages, context);
          addChatMessage(sessionId, 'assistant', reply);
          const plan = extractPlanFromResponse(reply);
          if (plan) {
            const preview = matchExercisesByName(plan, allExercises);
            setPlanPreview(preview);
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : '发送消息时出错，请重试');
        } finally {
          setSending(false);
        }
      })();
    }
  };

  /** 新建会话 */
  const handleNewSession = () => {
    const newId = createChatSession();
    setActiveSessionId(newId);
    setError(null);
    setPlanPreview(null);
    setInput('');
  };

  /** 删除当前会话 */
  const handleDeleteSession = () => {
    if (!activeSessionId) return;
    confirmWeb(
      '删除对话',
      '确定删除当前对话会话？此操作不可撤销。',
      () => {
        deleteChatSession(activeSessionId);
        const remaining = useUserStore.getState().chatSessions;
        setActiveSessionId(remaining.length > 0 ? remaining[remaining.length - 1]!.id : null);
        setPlanPreview(null);
        setError(null);
      },
    );
  };

  /** 清空全部会话 */
  const handleClearAll = () => {
    if (chatSessions.length === 0) return;
    confirmWeb(
      '清空全部对话',
      `将删除 ${chatSessions.length} 个对话会话及其所有消息，此操作不可撤销。确定继续吗？`,
      () => {
        clearAllChatSessions();
        setActiveSessionId(null);
        setPlanPreview(null);
        setError(null);
      },
    );
  };

  /** 创建计划 */
  const handleCreatePlan = () => {
    if (!planPreview) return;
    const input = aiPlanToCreateInput(planPreview);
    if (!input) {
      setError('没有可创建的动作，请继续对话或重新生成');
      setPlanPreview(null);
      return;
    }
    for (const session of input.sessions) {
      if (session.exercises.length === 0) {
        setError(`训练单元「${session.name}」没有有效动作`);
        return;
      }
    }
    try {
      const plan = createPlan(input);
      activatePlan(plan.id);
      setPlanPreview(null);
      router.push('/plans');
    } catch {
      setError('创建计划时出错，请重试');
    }
  };

  // AI 功能不可用时的引导
  if (!apiKeyReady || !aiEnabled) {
    return (
      <Screen contentStyle={styles.screen}>
        <NavRow title="AI 健身问答" onBack={() => router.back()} canManage={false} />
        <View style={styles.body}>
          <StatePanel
            kind="empty"
            title="AI 功能未启用"
            message={
              !apiKeyReady
                ? '请先在设置中填写 DeepSeek API Key，才能使用 AI 问答。'
                : 'AI 功能已关闭，请在设置中开启后再使用。'
            }
            actionLabel="前往 AI 设置"
            onAction={() => router.push('/settings/ai')}
          />
        </View>
      </Screen>
    );
  }

  return (
    <Screen contentStyle={styles.screen}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
      >
        <NavRow
          title="AI 健身问答"
          onBack={() => router.back()}
          onNewSession={handleNewSession}
          onDeleteSession={activeSession ? handleDeleteSession : undefined}
          onClearAll={chatSessions.length > 0 ? handleClearAll : undefined}
          canManage
        />

        {/* 消息列表 */}
        {messages.length === 0 ? (
          <View style={styles.emptyWrap}>
            <View style={styles.emptyIcon}><Bot color={colors.cyan} size={28} /></View>
            <Text style={styles.emptyTitle}>开始与 AI 对话</Text>
            <Text style={styles.emptyDesc}>可以询问训练安排、动作技术、饮食建议等。AI 回答仅供参考，不涉及医疗诊断。</Text>
            <View style={styles.templates}>
              {QUICK_TEMPLATES.map((template) => (
                <Pressable
                  accessibilityRole="button"
                  key={template}
                  onPress={() => handleSend(template)}
                  style={styles.templateChip}
                >
                  <Text style={styles.templateText}>{template}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : (
          <FlatList
            ref={listRef}
            contentContainerStyle={styles.list}
            data={messages}
            keyExtractor={(item) => item.id}
            onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
            renderItem={({ item }) => <ChatBubble message={item} />}
            showsVerticalScrollIndicator={false}
          />
        )}

        {/* 计划预览卡片 */}
        {planPreview && (
          <PlanPreviewCard
            preview={planPreview}
            onCreate={handleCreatePlan}
            onDismiss={() => setPlanPreview(null)}
          />
        )}

        {/* 错误提示 */}
        {error && (
          <View style={styles.errorBar}>
            <TriangleAlert color={colors.danger} size={14} />
            <Text style={styles.errorText}>{error}</Text>
            <Pressable onPress={() => setError(null)}>
              <Text style={styles.errorDismiss}>关闭</Text>
            </Pressable>
          </View>
        )}

        {/* 发送中提示 */}
        {sending && (
          <View style={styles.sendingBar}>
            <ActivityIndicator color={colors.cyan} size="small" />
            <Text style={styles.sendingText}>AI 正在思考...</Text>
          </View>
        )}

        {/* 快捷模板（有消息时显示在输入框上方） */}
        {messages.length > 0 && !sending && (
          <View style={styles.quickBar}>
            {QUICK_TEMPLATES.slice(0, 2).map((template) => (
              <Pressable
                accessibilityRole="button"
                key={template}
                onPress={() => handleSend(template)}
                style={styles.quickChip}
              >
                <Text style={styles.quickText} numberOfLines={1}>{template}</Text>
              </Pressable>
            ))}
          </View>
        )}

        {/* 输入框 */}
        <View style={styles.inputBar}>
          <TextInput
            accessibilityLabel="输入消息"
            multiline
            onChangeText={setInput}
            placeholder="输入你的问题..."
            placeholderTextColor={colors.textDim}
            style={styles.input}
            value={input}
            editable={!sending}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="发送"
            disabled={!input.trim() || sending}
            onPress={() => handleSend()}
            style={[styles.sendButton, (!input.trim() || sending) && styles.sendDisabled]}
          >
            {sending ? <ActivityIndicator color={colors.ink} size="small" /> : <Send color={colors.ink} size={16} />}
          </Pressable>
        </View>

        <Text style={styles.disclaimer}>AI 回答仅供参考，不涉及医疗诊断或治疗承诺。</Text>
      </KeyboardAvoidingView>

      <AIConsentModal
        visible={consentVisible}
        onAccept={handleConsentAccept}
        onDecline={() => { setConsentVisible(false); setPendingInput(null); }}
      />
    </Screen>
  );
}

function NavRow({
  title,
  onBack,
  onNewSession,
  onDeleteSession,
  onClearAll,
  canManage,
}: {
  title: string;
  onBack: () => void;
  onNewSession?: (() => void) | undefined;
  onDeleteSession?: (() => void) | undefined;
  onClearAll?: (() => void) | undefined;
  canManage: boolean;
}) {
  return (
    <View style={styles.nav}>
      <Pressable accessibilityLabel="返回" onPress={onBack} style={styles.navButton}>
        <ArrowLeft color={colors.text} size={21} />
      </Pressable>
      <View style={styles.navCenter}>
        <MessageCircle color={colors.cyan} size={15} />
        <Text style={styles.navTitle}>{title}</Text>
      </View>
      <View style={styles.navRight}>
        {canManage && onNewSession ? (
          <Pressable accessibilityLabel="新建会话" onPress={onNewSession} style={styles.navAction}>
            <Plus color={colors.textMuted} size={18} />
          </Pressable>
        ) : null}
        {canManage && onDeleteSession ? (
          <Pressable accessibilityLabel="删除当前会话" onPress={onDeleteSession} style={styles.navAction}>
            <X color={colors.textMuted} size={17} />
          </Pressable>
        ) : null}
        {canManage && onClearAll ? (
          <Pressable accessibilityLabel="清空全部" onPress={onClearAll} style={styles.navAction}>
            <Trash2 color={colors.textDim} size={17} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingHorizontal: 0, paddingTop: 0 },
  flex: { flex: 1 },
  body: { flex: 1 },
  // 导航
  nav: { height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg, borderBottomWidth: 1, borderBottomColor: colors.border },
  navButton: { width: 40, height: 40, borderRadius: 13, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navCenter: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  navTitle: { ...typography.label, color: colors.text, fontSize: 14 },
  navRight: { flexDirection: 'row', gap: spacing.xs },
  navAction: { width: 40, height: 40, borderRadius: 13, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  // 空状态
  emptyWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  emptyIcon: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.signalSoft, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.lg },
  emptyTitle: { ...typography.title, color: colors.text, fontSize: 18 },
  emptyDesc: { ...typography.body, color: colors.textMuted, fontSize: 12, lineHeight: 18, textAlign: 'center', marginTop: spacing.sm, maxWidth: 300 },
  templates: { marginTop: spacing.xl, gap: spacing.sm, width: '100%', maxWidth: 360 },
  templateChip: { paddingVertical: spacing.md, paddingHorizontal: spacing.lg, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  templateText: { ...typography.body, color: colors.text, fontSize: 13 },
  // 消息列表
  list: { paddingVertical: spacing.md, paddingBottom: spacing.xl },
  // 错误提示
  errorBar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginHorizontal: spacing.lg, marginBottom: spacing.sm, padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.danger },
  errorText: { ...typography.body, color: colors.danger, fontSize: 11, flex: 1, lineHeight: 16 },
  errorDismiss: { ...typography.label, color: colors.textMuted, fontSize: 11 },
  // 发送中
  sendingBar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginHorizontal: spacing.lg, marginBottom: spacing.sm, padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  sendingText: { ...typography.body, color: colors.textMuted, fontSize: 12 },
  // 快捷模板
  quickBar: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.lg, marginBottom: spacing.sm },
  quickChip: { paddingVertical: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, maxWidth: '48%' },
  quickText: { ...typography.body, color: colors.textMuted, fontSize: 11 },
  // 输入框
  inputBar: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.ink },
  input: { flex: 1, minHeight: 40, maxHeight: 100, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, color: colors.text, fontSize: 13 },
  sendButton: { width: 44, height: 44, borderRadius: radii.md, backgroundColor: colors.signal, alignItems: 'center', justifyContent: 'center' },
  sendDisabled: { opacity: 0.4 },
  disclaimer: { ...typography.body, color: colors.textDim, fontSize: 9, textAlign: 'center', paddingBottom: spacing.sm },
});
