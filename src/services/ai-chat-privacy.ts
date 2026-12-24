import type { ChatSession } from '@/types/ai';
import { redactAISecret } from '@/services/ai-secret';

export const AI_REPLY_REFERENCE_MAX_LENGTH = 4000;
export const AI_REPLY_REFERENCE_MARKER = '用户选定的答复引用（JSON）';

export interface AIReplyReferenceSelection {
  readonly sessionId: string;
  readonly messageId: string;
}

export interface AIReplyReference extends AIReplyReferenceSelection {
  readonly content: string;
}

/** 仅从当前会话读取一条有效的 AI 答复。 */
export function readAIReplyReference(session: ChatSession | null | undefined, messageId: string): AIReplyReference | null {
  if (!session || !Array.isArray(session.messages)) return null;
  const matches = session.messages.filter((message) => message?.id === messageId);
  const message = matches[0];
  if (matches.length !== 1 || message?.role !== 'assistant' || typeof message.content !== 'string'
    || !message.content.trim() || message.content.length > AI_REPLY_REFERENCE_MAX_LENGTH) return null;
  return { sessionId: session.id, messageId, content: message.content };
}

export function isAIReplyReferenceCurrent(reference: AIReplyReference, session: ChatSession | null | undefined): boolean {
  return session?.id === reference.sessionId && readAIReplyReference(session, reference.messageId)?.content === reference.content;
}

/** 历史只留可显示的内容，旧会话由首条消息生成的标题也需要清理。 */
export function redactAIChatHistory(sessions: ChatSession[], apiKey: string): ChatSession[] {
  let changed = false;
  const sanitized = sessions.map((session) => {
    if (!session || typeof session !== 'object' || !Array.isArray(session.messages)) return session;
    let messagesChanged = false;
    const messages = session.messages.map((message) => {
      if (typeof message?.content !== 'string') return message;
      const content = redactAISecret(message.content, apiKey);
      if (content === message.content) return message;
      messagesChanged = true;
      return { ...message, content };
    });
    const first = session.messages[0];
    const title = first?.role === 'user' && typeof first.content === 'string' && session.title === first.content.slice(0, 20)
      ? messages[0]!.content.slice(0, 20)
      : typeof session.title === 'string' ? redactAISecret(session.title, apiKey) : session.title;
    if (!messagesChanged && title === session.title) return session;
    changed = true;
    return { ...session, title, messages: messagesChanged ? messages : session.messages };
  });
  return changed ? sanitized : sessions;
}

let temporarySequence = 0;

/** 每次进入分配独立的内存会话，离开后迟到的回答也不能重新写入。 */
export function createTemporaryChat() {
  const now = new Date().toISOString();
  let session: ChatSession | null = {
    id: `temporary-${++temporarySequence}`, title: '临时提问', createdAt: now, updatedAt: now, messages: [],
  };
  return {
    current: () => session,
    close: () => { session = null; },
    append(question: string, answer: string): ChatSession | null {
      if (!session) return null;
      const timestamp = new Date().toISOString();
      const turn = `${session.id}-${session.messages.length}`;
      session = {
        ...session, updatedAt: timestamp,
        messages: [...session.messages, { role: 'user', id: turn + '-q', content: question, timestamp },
          { role: 'assistant', id: turn + '-a', content: answer, timestamp }],
      };
      return session;
    },
  };
}
