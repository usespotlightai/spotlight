import type { ComponentProps } from 'react';

import type { ChatInput } from '@/components/shared/chat-input/ChatInput';
import { useSendChatMessage } from '@/hooks/api/useSendChatMessage';
import { useSession } from '@/hooks/api/useSession';
import type { Chat } from '@/lib/chat';

type Send = NonNullable<ComponentProps<typeof ChatInput>['onSend']>;

type SendToChat = {
  readonly pending: boolean;
  readonly send: (chat: Chat, ...sent: Parameters<Send>) => void;
};

/** Sends a message in a chat with a named agent, which brings its own model. */
export function useSendToChat(teamId: string): SendToChat {
  const { data: session } = useSession();
  const sending = useSendChatMessage();

  return {
    pending: sending.isPending,
    send: (chat, { body, attachments, files }, restore) =>
      sending.mutate(
        {
          teamId,
          chatId: chat.id,
          body,
          attachments,
          after: chat.messages.at(-1)?.position ?? -1,
          shown: {
            body,
            attachments: files,
            author: session
              ? {
                  id: session.user.id,
                  name: session.user.name,
                  image: session.user.image,
                }
              : null,
          },
        },
        { onError: restore },
      ),
  };
}
