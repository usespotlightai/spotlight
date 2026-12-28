import type { ReactNode } from 'react';

import { ChatPersonMessage } from '@/components/features/agent/ChatPersonMessage';
import { PersonMessage } from '@/components/features/inbox/conversation/PersonMessage';
import { WorldMessage } from '@/components/features/inbox/conversation/WorldMessage';
import type { AgentEntry } from '@/lib/agent-entries';
import type { Chat } from '@/lib/chat';

type PersonEntryProps = {
  slug: string;
  teamId: string;
  chat: Chat;
  entry: Extract<AgentEntry, { readonly kind: 'person' | 'happened' }>;
  children: ReactNode;
};

/** What somebody other than the agent brought into a conversation with it. */
export function PersonEntry({
  slug,
  teamId,
  chat,
  entry,
  children,
}: PersonEntryProps) {
  const { message } = entry;

  return (
    <article className="group/entry relative flex flex-col gap-3">
      <div className="-mx-3">
        {entry.kind === 'happened' ? (
          <WorldMessage
            body={message.body}
            attachments={message.attachments}
            authors={[]}
            source={null}
            at={entry.at}
            deferredTo={null}
          />
        ) : chat.scope === 'private' ? (
          <ChatPersonMessage
            slug={slug}
            teamId={teamId}
            message={message}
            targetStation={message.position === 0 ? chat.targetStation : null}
          />
        ) : (
          <PersonMessage
            body={message.body}
            attachments={message.attachments}
            authors={message.author ? [message.author] : []}
            at={entry.at}
          />
        )}
      </div>
      {children}
    </article>
  );
}
