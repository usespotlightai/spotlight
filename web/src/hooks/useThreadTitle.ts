import { useChat } from '@/hooks/api/useChat';
import { NEW_THREAD, startOfThread, threadNamed } from '@/lib/agent-view';
import type { ChatSummaryResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';

/** The title of the thread that fills the page. The list leaves out the thread of a question that nobody wrote in. */
export function useThreadTitle(
  teamId: string,
  // As the address names it. Undefined while another place fills the page.
  id: string | undefined,
  threads: readonly ChatSummaryResponseDto[],
): string | undefined {
  const exists =
    id !== undefined && id !== NEW_THREAD && startOfThread(id) === null;
  const { data: chat } = useChat(teamId, exists ? id : undefined);

  if (id === undefined) {
    return undefined;
  }

  if (id === NEW_THREAD) {
    return t('agents.agentAside.newThread');
  }

  return (
    // An address can also name a private chat, until the page leads on to it.
    (chat?.scope === 'thread' ? chat.title : undefined) ??
    threadNamed(threads, id)?.title ??
    t('agents.threadPane.title')
  );
}
