import { useFocusEffect, useRouter } from 'expo-router';
import {
  ChevronDown,
  ChevronUp,
  History,
  Plus,
  Reply,
  Send,
  TriangleAlert,
  X,
} from 'lucide-react-native';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Screen } from '@/components/Screen';
import { PageHeader } from '@/components/PageHeader';
import { StatePanel } from '@/components/StatePanel';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { AIConsentModal } from '@/components/ai/AIConsentModal';
import { ChatActionDialog, type ChatAction } from '@/components/ai/ChatActionDialog';
import { ChatBubble } from '@/components/ai/ChatBubble';
import { PlanPreviewCard } from '@/components/ai/PlanPreviewCard';
import { exercises as allExercises } from '@/data';
import { currentAIPersonalData, useAIRequestPreview } from '@/hooks/use-ai-request-preview';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { AI_REPLY_REFERENCE_MAX_LENGTH, createTemporaryChat, readAIReplyReference, type AIReplyReferenceSelection } from '@/services/ai-chat-privacy';
import { buildAIContext } from '@/services/ai-prompt-builder';
import { aiPersonalSelectionError, aiWorkoutSelectionError } from '@/services/ai-service';
import { currentAIRequestSettings, redactCurrentAISecret, subscribeAIAccess } from '@/hooks/use-ai-credential';
import { latestWeight } from '@/services/body-weight-service';
import { selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import { appearanceThemes, type AppearanceColors } from '@/theme/appearance';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { ChatMessage, ChatSession } from '@/types/ai';

const { layout, radii, spacing, touchTargets, typography } = appearanceTokens;

interface ChatSendAttempt {
  temporary: ReturnType<typeof createTemporaryChat> | null;
  sessionId: string | null;
  confirming: boolean;
}

/** 快捷提问模板 */
const QUICK_TEMPLATES = [
  '帮我分析最近的训练数据',
  '我想增加胸肌训练量，有什么建议？',
  '新手增肌应该怎么安排训练计划？',
  '深蹲时膝盖内扣怎么纠正？',
];

export default function AIChatScreen() {
  const router = useRouter();
  const { theme } = useAppearance();
  const { colors, scheme } = theme;
  const styles = layouts[scheme];
  const profile = useUserStore((s) => s.profile);
  const catalog = useExerciseCatalog();
  const bodyWeightRecords = useUserStore((s) => s.bodyWeightRecords);
  const aiSettings = useUserStore((s) => s.aiSettings);
  const chatSessions = useUserStore((s) => s.chatSessions);
  const createChatSession = useUserStore((s) => s.createChatSession);
  const addChatMessage = useUserStore((s) => s.addChatMessage);
  const pendingDeletions = useUserStore((s) => s.pendingChatDeletionIds);
  const [action, setAction] = useState<ChatAction>();
  const temporary = useRef<ReturnType<typeof createTemporaryChat> | null>(null);
  const [temporarySession, setTemporarySession] = useState<ChatSession | null>(null);
  const [temporaryInput, setTemporaryInput] = useState('');

  const [activeSessionId, setActiveSessionId] = useState<string | null>(
    chatSessions.length > 0 ? chatSessions[chatSessions.length - 1]!.id : null,
  );
  const activeSessionIdRef = useRef(activeSessionId);
  const sendAttempt = useRef<ChatSendAttempt | null>(null);
  const [drafts, setDrafts] = useState(() => new Map<string | null, string>());
  const [replySelection, setReplySelection] = useState<AIReplyReferenceSelection | null>(null);
  const [showSessions, setShowSessions] = useState(false);
  const [showTools, setShowTools] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryQuestion, setRetryQuestion] = useState<string | null>(null);
  const readSession = useCallback(() => {
    if (temporary.current) return temporary.current.current();
    const state = useUserStore.getState();
    const id = activeSessionIdRef.current;
    return id && !state.pendingChatDeletionIds.includes(id) ? state.chatSessions.find((item) => item.id === id) : undefined;
  }, []);
  const request = useAIRequestPreview((message) => {
    if (message) sendAttempt.current = null;
    setError(message);
  }, readSession);
  const { loading: sending, cancelPending } = request;
  const deleting = !temporarySession && !!activeSessionId && pendingDeletions.includes(activeSessionId);
  const input = temporarySession ? temporaryInput : drafts.get(activeSessionId) ?? '';
  const sendDisabled = !input.trim() || sending || deleting;
  const listRef = useRef<FlatList<ChatMessage>>(null);
  const clearComposer = useCallback(() => {
    sendAttempt.current = null;
    temporary.current?.close();
    temporary.current = null;
    cancelPending();
    setTemporarySession(null);
    setTemporaryInput('');
    setReplySelection(null);
    setRetryQuestion(null);
    setError(null);
    setShowSessions(false);
  }, [cancelPending]);

  useFocusEffect(useCallback(() => {
    const leaveTemporary = () => { if (temporary.current) clearComposer(); };
    const visibilityChanged = () => { if (document.hidden) leaveTemporary(); };
    if (Platform.OS === 'web') {
      window.addEventListener('blur', leaveTemporary);
      document.addEventListener('visibilitychange', visibilityChanged);
    }
    let { credentialRevision, sceneConsent } = currentAIRequestSettings();
    const stopCredential = subscribeAIAccess(() => {
      const next = currentAIRequestSettings();
      if (credentialRevision !== next.credentialRevision || (sceneConsent?.chat && !next.sceneConsent?.chat)) leaveTemporary();
      ({ credentialRevision, sceneConsent } = next);
    });
    const app = AppState.addEventListener('change', (state) => { if (state !== 'active') leaveTemporary(); });
    const blur = Platform.OS === 'android' ? AppState.addEventListener('blur', leaveTemporary) : null;

    // 同步、设置页清空或删除失败回滚后，只跟随仍然有效的会话。
    const reconcile = () => {
      const state = useUserStore.getState();
      const id = activeSessionIdRef.current;
      if (!id || state.pendingChatDeletionIds.includes(id) || state.chatSessions.some((item) => item.id === id)) return;
      const next = state.chatSessions.at(-1)?.id ?? null;
      if (!temporary.current) clearComposer();
      activeSessionIdRef.current = next;
      setActiveSessionId(next);
      setDrafts((current) => new Map([...current].filter(([key]) => !key || state.chatSessions.some((item) => item.id === key))));
    };
    reconcile();
    const stop = useUserStore.subscribe((state, previous) => {
      if (state.chatSessions !== previous.chatSessions || state.pendingChatDeletionIds !== previous.pendingChatDeletionIds) reconcile();
      if (!state.aiSettings.enabled || (previous.aiSettings.sceneConsent?.chat && !state.aiSettings.sceneConsent?.chat)) leaveTemporary();
    });
    return () => {
      stop();
      stopCredential();
      app.remove();
      blur?.remove();
      if (Platform.OS === 'web') {
        window.removeEventListener('blur', leaveTemporary);
        document.removeEventListener('visibilitychange', visibilityChanged);
      }
      clearComposer();
      setAction(undefined);
    };
  }, [clearComposer]));

  const weight = useMemo(() => latestWeight(bodyWeightRecords), [bodyWeightRecords]);

  const apiKeyReady = request.credential.available;
  const aiEnabled = aiSettings.enabled;
  const aiAvailable = apiKeyReady && aiEnabled;

  const savedSession = useMemo(
    () => chatSessions.find((s) => s.id === activeSessionId) ?? null,
    [chatSessions, activeSessionId],
  );

  const activeSession = temporarySession ?? savedSession;
  const messages = activeSession?.messages ?? [];
  const selectedReply = activeSession && replySelection?.sessionId === activeSession.id
    ? readAIReplyReference(activeSession, replySelection.messageId) : null;

  const activateSession = (id: string | null) => {
    clearComposer();
    activeSessionIdRef.current = id;
    setActiveSessionId(id);
  };

  const changeInput = (value: string) => {
    if (temporarySession !== (temporary.current?.current() ?? null)) return;
    if (temporarySession) setTemporaryInput(value);
    else setDrafts((current) => new Map(current).set(activeSessionId, value));
    setRetryQuestion(null);
    setError(null);
  };

  const selectReply = (message: ChatMessage) => {
    if (!activeSession || message.role !== 'assistant' || sending) return;
    setError(null);
    setRetryQuestion(null);
    if (selectedReply?.messageId === message.id) { setReplySelection(null); return; }
    if (!readAIReplyReference(activeSession, message.id)) {
      setReplySelection(null);
      setError(!message.content.trim() ? '这条回答为空，无法引用。'
        : message.content.length > AI_REPLY_REFERENCE_MAX_LENGTH ? `这条回答超过 ${AI_REPLY_REFERENCE_MAX_LENGTH} 字符，无法引用。`
          : '这条回答已变化，请重新选择引用。');
      return;
    }
    setReplySelection({ sessionId: activeSession.id, messageId: message.id });
  };

  const handleSend = (text?: string) => {
    const message = (text ?? input).trim();
    if (!message || sending || !aiAvailable || sendAttempt.current || activeSessionIdRef.current !== activeSessionId) return;
    if (temporarySession !== (temporary.current?.current() ?? null) || deleting) return;
    if (!temporarySession && activeSessionId && !readSession()) {
      setError('当前会话已删除。可新建会话后继续提问。');
      return;
    }
    if (replySelection && !selectedReply) {
      setReplySelection(null);
      setError('所引回答已变化。请重新选择回答或仅发送本次问题。');
      return;
    }

    Keyboard.dismiss();
    setShowSessions(false);
    setError(null);
    setRetryQuestion(redactCurrentAISecret(message));
    const context = buildAIContext(profile, weight, [], allExercises, catalog);
    sendAttempt.current = { temporary: temporary.current, sessionId: activeSessionId, confirming: false };
    request.open({ scenario: 'chat', context, message, ...(replySelection ? { replyReference: replySelection } : {}) });
  };

  const handleConfirmSend = async () => {
    const attempt = sendAttempt.current;
    if (!attempt || attempt.confirming) return;
    attempt.confirming = true;
    const response = await request.confirm();
    if (sendAttempt.current !== attempt || temporary.current !== attempt.temporary
      || (!attempt.temporary && activeSessionIdRef.current !== attempt.sessionId)) return;
    if (!response) { attempt.confirming = false; return; }
    sendAttempt.current = null;
    if (response?.result.scenario !== 'chat' || !response.question) return;
    if (response.workoutSelection) {
      const issue = aiWorkoutSelectionError(response.workoutSelection, selectWorkoutLogHistory(useUserStore.getState()));
      if (issue) { setError(issue); return; }
    }
    if (response.personalSelection) {
      const issue = aiPersonalSelectionError(response.personalSelection, currentAIPersonalData());
      if (issue) { setError(issue); return; }
    }
    if (attempt.temporary) {
      const exchange = attempt.temporary.append(response.question, response.result.text);
      if (!exchange) return;
      setTemporarySession(exchange);
      setTemporaryInput((value) => redactCurrentAISecret(value.trim()) === response.question ? '' : value);
      setReplySelection(null);
      setRetryQuestion(null);
      return;
    }
    if (attempt.sessionId && !readSession()) return;
    const sessionId = attempt.sessionId ?? createChatSession();
    if (sessionId !== attempt.sessionId) {
      activeSessionIdRef.current = sessionId;
      setActiveSessionId(sessionId);
    }
    setDrafts((current) => {
      const next = new Map(current);
      const unsent = current.get(attempt.sessionId) ?? '';
      next.delete(attempt.sessionId);
      if (redactCurrentAISecret(unsent.trim()) !== response.question && unsent) next.set(sessionId, unsent);
      return next;
    });
    setReplySelection(null);
    setRetryQuestion(null);
    addChatMessage(sessionId, 'user', response.question);
    addChatMessage(sessionId, 'assistant', response.result.text);
  };

  const dismissPreview = () => {
    sendAttempt.current = null;
    request.cancel();
  };

  const cancelSend = () => {
    sendAttempt.current = null;
    request.cancelPending();
  };

  const handleNewSession = () => activateSession(null);

  const finishAction = () => {
    setAction(undefined);
    if (!action) return;
    if (action.kind === 'temporary') {
      clearComposer();
      temporary.current = createTemporaryChat();
      setTemporarySession(temporary.current.current());
      return;
    }
    const deleted = action.kind === 'delete' ? [action.id] : action.ids;
    setDrafts((current) => new Map([...current].filter(([key]) => !key || !deleted.includes(key))));
    setShowSessions(false);
  };

  const openLocalPlan = () => router.push('/plans/ai-generate');
  const askRecords = () => router.push('/workout/questions');
  const goBack = () => {
    clearComposer();
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/training');
  };

  const review = request.review;
  const previewReference = review?.request.replyReference;

  // AI 功能不可用时的引导
  if (!aiAvailable && chatSessions.length === 0 && !action) {
    return (
      <Screen scroll layout="standard" contentStyle={styles.screen}>
        <NavRow title="AI 健身问答" onBack={goBack} />
        <PlanPreviewCard onOpen={openLocalPlan} onAsk={askRecords} />
        <View>
          <StatePanel
            kind="empty"
            title="AI 功能未启用"
            message={
              !apiKeyReady
                ? '查看本机记录无需密钥。要使用 AI 问答，请先在 AI 设置中配置服务和 API Key。'
                : '仍可查询本机记录。要使用 AI 问答，请在设置中开启。'
            }
            actionLabel="前往 AI 设置"
            onAction={() => router.push('/settings/ai')}
          />
        </View>
      </Screen>
    );
  }

  return (
    <Screen layout="standard" contentStyle={styles.screen}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
      >
        <NavRow
          title={temporarySession ? '临时提问' : 'AI 健身问答'}
          onBack={goBack}
          onNewSession={aiAvailable && !temporarySession ? handleNewSession : undefined}
          onToggleSessions={chatSessions.length ? () => {
            Keyboard.dismiss();
            setShowSessions((open) => !open);
          } : undefined}
          sessionsExpanded={showSessions}
          disabled={(sending && !temporarySession) || deleting}
        />
        {temporarySession || (aiAvailable && !showSessions && !sending) ? <View style={styles.modeBar}>
          <Text style={styles.modeCopy}>{temporarySession ? '离开即清除，不留历史' : '对话会保存并随整机备份'}</Text>
          <Pressable accessibilityRole="button" style={styles.feedbackAction} disabled={deleting} onPress={() => {
            Keyboard.dismiss();
            if (temporarySession) clearComposer();
            else setAction({ kind: 'temporary' });
          }}>
            <Text style={styles.modeAction}>{temporarySession ? '退出临时提问' : '临时提问'}</Text>
          </Pressable>
        </View> : null}
        {showSessions && chatSessions.length > 0 && (!sending || temporarySession) ? (
          <ChatSessionMenu sessions={chatSessions} active={temporarySession ? null : savedSession}
            onDeleteSession={() => { if (savedSession) setAction({ kind: 'delete', id: savedSession.id }); }}
            onClearAll={temporarySession ? undefined : () => setAction({ kind: 'clear', ids: chatSessions.map(({ id }) => id) })}
            onSelect={(id) => {
              if (!temporarySession && id === activeSessionId) setShowSessions(false);
              else activateSession(id);
            }} />
        ) : null}

        {/* 消息列表 */}
        {messages.length === 0 ? (
          <ScrollView style={styles.flex} contentContainerStyle={styles.emptyWrap} keyboardShouldPersistTaps="handled">
            <Text style={styles.emptyTitle}>{aiAvailable ? '想问什么？' : '本会话暂无消息'}</Text>
            {aiAvailable && <SurfaceGroup style={styles.templates}>
              {QUICK_TEMPLATES.map((template, index) => (
                <Pressable
                  accessibilityRole="button"
                  key={template}
                  disabled={sending}
                  onPress={() => handleSend(template)}
                  style={[styles.templateChip, index > 0 && styles.divided]}
                >
                  <Text style={styles.templateText}>{template}</Text>
                </Pressable>
              ))}
            </SurfaceGroup>}
          </ScrollView>
        ) : (
          <FlatList
            ref={listRef}
            contentContainerStyle={styles.list}
            data={messages}
            keyExtractor={(item) => item.id}
            onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
            renderItem={({ item }) => <ChatBubble message={item} referenced={selectedReply?.messageId === item.id}
              {...(aiAvailable && !sending ? { onReference: selectReply } : {})} />}
            showsVerticalScrollIndicator={false}
          />
        )}

        {!sending && !temporarySession && !showSessions && !inputFocused ? <View>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: showTools }} aria-expanded={showTools}
            onPress={() => setShowTools(!showTools)} style={styles.toolsToggle}>
            <Text style={styles.modeAction}>本机工具与快捷提问</Text>
            {showTools ? <ChevronUp size={16} color={colors.textSecondary} accessible={false} />
              : <ChevronDown size={16} color={colors.textSecondary} accessible={false} />}
          </Pressable>
          {showTools ? <View style={styles.tools}>
            <PlanPreviewCard onOpen={openLocalPlan} onAsk={askRecords} />
            {aiAvailable && messages.length > 0 && !selectedReply && <View style={styles.quickBar}>
              {QUICK_TEMPLATES.slice(0, 2).map((template) => (
                <Pressable accessibilityRole="button" key={template} onPress={() => handleSend(template)} style={styles.quickChip}>
                  <Text style={styles.templateText}>{template}</Text>
                </Pressable>
              ))}
            </View>}
          </View> : null}
        </View> : null}

        {/* 错误提示 */}
        {error && (
          <View style={styles.errorBar} accessibilityLiveRegion="polite">
            <TriangleAlert color={colors.danger} size={14} />
            <Text style={styles.errorText}>{error}</Text>
            {retryQuestion && aiAvailable && !sending && <Pressable accessibilityRole="button" style={styles.feedbackAction}
              onPress={() => handleSend(retryQuestion)}>
              <Text style={styles.errorDismiss}>重新预览</Text>
            </Pressable>}
            <Pressable accessibilityRole="button" style={styles.feedbackAction} onPress={() => setError(null)}>
              <Text style={styles.errorDismiss}>关闭</Text>
            </Pressable>
          </View>
        )}

        {/* 发送中提示 */}
        {sending && (
          <View style={styles.sendingBar}>
            <ActivityIndicator color={colors.actionPrimary} size="small" />
            <Text accessibilityLiveRegion="polite" style={styles.sendingText}>AI 正在思考…</Text>
            <Pressable accessibilityRole="button" style={styles.feedbackAction} onPress={cancelSend}>
              <Text style={styles.errorDismiss}>取消发送</Text>
            </Pressable>
          </View>
        )}

        {/* 输入框 */}
        {aiAvailable && selectedReply ? <View style={styles.referenceBar}>
          <Reply size={18} color={colors.actionPrimary} accessible={false} />
          <View style={styles.referenceCopy}>
            <Text style={styles.referenceTitle}>已引用一条 AI 回答</Text>
            <Text numberOfLines={2} style={styles.referenceExcerpt}>{selectedReply.content}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="移除引用" disabled={sending} accessibilityState={{ disabled: sending }}
            onPress={() => setReplySelection(null)} style={styles.referenceRemove}>
            <X size={18} color={colors.actionPrimary} accessible={false} />
          </Pressable>
        </View> : null}
        {aiAvailable ? <View style={styles.inputBar}>
          <TextInput
            key={activeSession?.id ?? 'new'}
            accessibilityLabel="输入消息"
            autoComplete="off"
            autoCorrect={!temporarySession}
            accessibilityState={{ disabled: sending || deleting }}
            multiline
            keyboardAppearance={scheme}
            onBlur={() => setInputFocused(false)}
            onFocus={() => setInputFocused(true)}
            onChangeText={changeInput}
            placeholder="输入你的问题"
            placeholderTextColor={colors.textTertiary}
            selectionColor={colors.actionPrimary}
            style={[styles.input, inputFocused && !sending && { borderColor: colors.focusRing }, sending && styles.inputDisabled]}
            value={input}
            editable={!sending && !deleting}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="发送消息"
            accessibilityState={{ disabled: sendDisabled }}
            disabled={sendDisabled}
            onPress={() => handleSend()}
            style={[styles.sendButton, sendDisabled && styles.sendDisabled]}
          >
            {sending ? <ActivityIndicator color={colors.textDisabled} size="small" />
              : <Send color={sendDisabled ? colors.textDisabled : colors.onActionPrimary} size={18} />}
          </Pressable>
        </View> : <View style={styles.sendingBar}>
          <Text style={styles.sendingText}>AI 问答当前不可用，已保存对话仍可查看和管理。</Text>
          <Pressable accessibilityRole="button" style={styles.feedbackAction} onPress={() => router.push('/settings/ai')}>
            <Text style={styles.errorDismiss}>AI 设置</Text>
          </Pressable>
        </View>}

        <Text style={styles.disclaimer}>AI 回答仅供参考，不涉及医疗诊断或治疗承诺。</Text>
      </KeyboardAvoidingView>

      {action ? <ChatActionDialog action={action} onClose={() => setAction(undefined)} onDone={finishAction} /> : null}
      {review ? (
        <AIConsentModal {...review} request={{ ...review.request, temporary: !!temporarySession, ...(previewReference ? {
          replyReference: { ...previewReference, onRemove: () => { previewReference.onRemove(); setReplySelection(null); } },
        } : {}) }} onAccept={handleConfirmSend} onDecline={dismissPreview} />
      ) : null}
    </Screen>
  );
}

function ChatSessionMenu({ sessions, active, onSelect, onDeleteSession, onClearAll }: {
  sessions: readonly ChatSession[];
  active: ChatSession | null;
  onSelect: (id: string) => void;
  onDeleteSession: () => void;
  onClearAll: (() => void) | undefined;
}) {
  const { theme: { colors, scheme } } = useAppearance();
  const styles = layouts[scheme];
  return (
    <View style={styles.sessionMenu}>
      <ScrollView style={styles.sessionList} keyboardShouldPersistTaps="handled">
        {[...sessions].reverse().map((session) => (
          <Pressable key={session.id} accessibilityRole="button" accessibilityState={{ selected: active?.id === session.id }}
            onPress={() => onSelect(session.id)} style={[styles.sessionRow,
              active?.id === session.id && { backgroundColor: colors.navigationSelectedSurface }]}>
            <Text numberOfLines={2} style={styles.sessionTitle}>{session.title || '新对话'}</Text>
          </Pressable>
        ))}
      </ScrollView>
      {onClearAll ? <View style={styles.sessionActions}>
        {active ? <Pressable accessibilityRole="button" onPress={onDeleteSession} style={styles.sessionRow}>
          <Text style={styles.sessionActionLabel}>删除当前会话</Text>
        </Pressable> : null}
        <Pressable accessibilityRole="button" onPress={onClearAll} style={styles.sessionRow}>
          <Text style={styles.sessionActionLabel}>清空全部对话</Text>
        </Pressable>
      </View> : null}
    </View>
  );
}

function NavRow({
  title,
  onBack,
  onNewSession,
  onToggleSessions,
  sessionsExpanded = false,
  disabled = false,
}: {
  title: string;
  onBack: () => void;
  onNewSession?: (() => void) | undefined;
  onToggleSessions?: (() => void) | undefined;
  sessionsExpanded?: boolean;
  disabled?: boolean;
}) {
  const { theme } = useAppearance();
  const { colors } = theme;
  const styles = layouts[theme.scheme];
  return (
    <PageHeader
      title={title}
      onBack={onBack}
      style={styles.nav}
      actions={<View style={styles.navRight}>
        {onNewSession ? (
          <Pressable accessibilityRole="button" accessibilityLabel="新建会话" accessibilityState={{ disabled }} disabled={disabled}
            onPress={onNewSession} style={styles.navAction}>
            <Plus color={disabled ? colors.textDisabled : colors.textSecondary} size={18} accessible={false} />
          </Pressable>
        ) : null}
        {onToggleSessions ? (
          <Pressable accessibilityRole="button" accessibilityLabel="切换会话" accessibilityState={{ expanded: sessionsExpanded, disabled }} aria-expanded={sessionsExpanded}
            disabled={disabled} onPress={onToggleSessions} style={[styles.navAction,
              sessionsExpanded && { backgroundColor: colors.navigationSelectedSurface }]}>
            <History color={disabled ? colors.textDisabled : colors.actionPrimary} size={18} accessible={false} />
          </Pressable>
        ) : null}
      </View>}
    />
  );
}

function createStyles(colors: AppearanceColors) {
  return StyleSheet.create({
    screen: { flexGrow: 1 },
    flex: { flex: 1 },
    // 导航
    nav: { marginBottom: 0, gap: spacing.xs, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider },
    navRight: { flexDirection: 'row', gap: spacing.xs },
    navAction: { width: 44, height: 44, borderRadius: radii.control, alignItems: 'center', justifyContent: 'center' },
    modeBar: { minHeight: touchTargets.minimum, flexDirection: 'row', gap: spacing.sm, alignItems: 'center' },
    modeCopy: { ...typography.supporting, flex: 1, minWidth: 0, color: colors.textSecondary },
    modeAction: { ...typography.supporting, color: colors.actionPrimary, fontWeight: '600' },
    sessionMenu: { marginTop: spacing.xs, borderRadius: radii.panel, backgroundColor: colors.surfaceRaised, overflow: 'hidden' },
    sessionRow: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.sm },
    sessionTitle: { ...typography.supporting, flex: 1, minWidth: 0, color: colors.textPrimary },
    sessionList: { flexGrow: 0, maxHeight: touchTargets.android * 3.6 },
    sessionActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.divider },
    sessionActionLabel: { ...typography.supporting, color: colors.danger },
    // 空状态
    emptyWrap: { flexGrow: 1, justifyContent: 'center', paddingVertical: spacing.lg },
    emptyTitle: { ...typography.section, color: colors.textPrimary },
    templates: { marginTop: spacing.md },
    templateChip: { minHeight: layout.menuRowHeight, justifyContent: 'center', paddingVertical: spacing.sm, paddingHorizontal: spacing.lg },
    divided: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.divider },
    templateText: { ...typography.supporting, color: colors.textPrimary },
    // 消息列表
    list: { paddingVertical: spacing.md, paddingBottom: spacing.xl },
    // 错误提示
    errorBar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm, padding: spacing.md, borderRadius: radii.control, backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.danger },
    errorText: { ...typography.supporting, color: colors.danger, flex: 1, minWidth: 100 },
    errorDismiss: { ...typography.supporting, color: colors.textSecondary },
    // 发送中
    sendingBar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm, padding: spacing.md, borderRadius: radii.control, backgroundColor: colors.surfaceRaised },
    sendingText: { ...typography.supporting, flex: 1, color: colors.textSecondary },
    feedbackAction: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.xs },
    // 快捷模板
    toolsToggle: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: spacing.sm },
    tools: { paddingBottom: spacing.sm, gap: spacing.xs },
    quickBar: { gap: spacing.xs },
    quickChip: { minHeight: touchTargets.android, justifyContent: 'center', paddingHorizontal: spacing.sm },
    // 输入框
    referenceBar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: colors.surfaceInset,
      borderRadius: radii.control, marginBottom: spacing.xs, paddingLeft: spacing.md, paddingVertical: spacing.xs },
    referenceCopy: { flex: 1, minWidth: 0 },
    referenceTitle: { ...typography.supporting, color: colors.textPrimary, fontWeight: '600' },
    referenceExcerpt: { ...typography.supporting, color: colors.textSecondary },
    referenceRemove: { width: touchTargets.android, minHeight: touchTargets.android, alignItems: 'center', justifyContent: 'center' },
    inputBar: { flexDirection: 'row', gap: spacing.sm, paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider, backgroundColor: colors.page },
    input: { flex: 1, minWidth: 0, minHeight: 44, maxHeight: 100, borderRadius: radii.control, borderWidth: 1, borderColor: colors.controlBorder, backgroundColor: colors.surfaceRaised, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, color: colors.textPrimary, ...typography.body },
    sendButton: { width: 44, height: 44, borderRadius: radii.control, backgroundColor: colors.actionPrimary, alignItems: 'center', justifyContent: 'center' },
    inputDisabled: { color: colors.textDisabled, backgroundColor: colors.surfaceInset },
    sendDisabled: { backgroundColor: colors.surfaceInset },
    disclaimer: { ...typography.label, color: colors.textSecondary, textAlign: 'center', paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
  });
}

const layouts = {
  light: createStyles(appearanceThemes.light.colors),
  dark: createStyles(appearanceThemes.dark.colors),
};
