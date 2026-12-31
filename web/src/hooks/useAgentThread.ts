import { type OpenChat, useOpenChat } from '@/hooks/api/useOpenChat';
import { startOfThread, threadNamed } from '@/lib/agent-view';
import type { ChatSummaryResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';

export type AgentThreadState = {
  // As the address names it: a thread, or the message that a new one starts from.
  readonly id: string;
  // Whether it exists, and so has a chat to load.
  readonly exists: boolean;
  readonly open: OpenChat;
  readonly title: string;
  // The message of the team chat that it is about. Null for a thread of its own.
  readonly from: number | null;
};

/** A thread that is open, or the one that a reply to a message starts. */
export function useAgentThread(
  slug: string,
  teamId: string,
  id: string,
  threads: readonly ChatSummaryResponseDto[],
): AgentThreadState {
  const position = startOfThread(id);
  const thread = threadNamed(threads, id);
  const threadId = thread?.id ?? (position === null ? id : undefined);
  const open = useOpenChat(slug, teamId, threadId);

  return {
    id,
    exists: threadId !== undefined,
    open,
    title: open.chat?.title ?? thread?.title ?? t('agents.threadPane.title'),
    from: position ?? thread?.startedFrom ?? open.chat?.startedFrom ?? null,
  };
}
