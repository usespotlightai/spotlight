import type { ComponentProps } from 'react';

import { ChatInput } from '@/components/shared/chat-input/ChatInput';
import { useStopChat } from '@/hooks/api/useStopChat';
import { useChatDraft } from '@/hooks/useChatDraft';
import { useSendToChat } from '@/hooks/useSendToChat';
import { answersSomeone, type Chat } from '@/lib/chat';

type SendToAgent = NonNullable<ComponentProps<typeof ChatInput>['onSend']>;

type AgentComposerProps = {
  slug: string;
  teamId: string;
  // Absent where the first message starts it.
  chat?: Chat;
  // Where what is not sent yet is kept.
  draftKey: string;
  label: string;
  placeholder: string;
  starting?: boolean;
  focusOnOpen?: boolean;
  onStart?: SendToAgent;
};

/** Writes to an agent in a chat, or starts that chat. */
export function AgentComposer({
  slug,
  teamId,
  chat,
  draftKey,
  label,
  placeholder,
  starting = false,
  focusOnOpen,
  onStart,
}: AgentComposerProps) {
  const draft = useChatDraft(slug, draftKey, '');
  const { pending, send } = useSendToChat(teamId);
  const stop = useStopChat();

  return (
    <ChatInput
      slug={slug}
      label={label}
      placeholder={placeholder}
      pending={pending || starting}
      running={chat?.progress === 'in-progress' && answersSomeone(chat)}
      onStop={chat ? () => stop.mutate({ teamId, chatId: chat.id }) : undefined}
      settings={null}
      focusOnOpen={focusOnOpen}
      draft={draft}
      onSend={(...sent) => {
        if (chat) {
          send(chat, ...sent);
        } else {
          onStart?.(...sent);
        }
      }}
    />
  );
}
