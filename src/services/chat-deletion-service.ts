import type { ChatSession } from '@/types/ai';

/** 删除只保留会话标识。每次合并继续转发，离线追加也不能撤销删除。 */
export function mergeChatSessionDeletions(...lists: (readonly string[] | undefined)[]): string[] {
  const deleted = new Set<string>();
  for (const list of lists) {
    for (const id of list ?? []) deleted.add(id);
  }
  return [...deleted];
}

export function retainChatSessions(sessions: ChatSession[], deletions: readonly string[] | undefined): ChatSession[] {
  if (!deletions?.length) return sessions;
  const deleted = new Set(deletions);
  const retained = sessions.filter(({ id }) => !deleted.has(id));
  return retained.length === sessions.length ? sessions : retained;
}
