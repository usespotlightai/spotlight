import type { ReactNode } from 'react';

import { EntryHeader } from '@/components/features/agents/EntryHeader';
import { MessageCard } from '@/components/features/inbox/conversation/MessageCard';
import { AttachmentTiles } from '@/components/shared/attachment/AttachmentTiles';
import { PersonAvatar } from '@/components/shared/avatar/PersonAvatar';
import { ExpandableText } from '@/components/shared/ExpandableText';
import type { ChatMessage } from '@/lib/chat';
import { t } from '@/lib/i18n';
import type { Person } from '@/lib/person';

type SignedMessageProps = {
  message: ChatMessage;
  author: Person;
  at: string;
  children: ReactNode;
};

/** What a person wrote to an agent where the whole team reads it. */
export function SignedMessage({
  message: { body, attachments },
  author,
  at,
  children,
}: SignedMessageProps) {
  return (
    <article className="group/entry relative flex flex-col gap-3">
      <EntryHeader
        side="right"
        avatar={
          <PersonAvatar
            person={author}
            className="data-[size=sm]:size-[22px]"
          />
        }
        name={author.name}
        at={at}
      />

      {body && (
        <MessageCard className="-mx-3">
          <ExpandableText what={t('shared.expandableText.message')}>
            <p className="whitespace-pre-wrap break-words text-foreground text-sm leading-5">
              {body}
            </p>
          </ExpandableText>
        </MessageCard>
      )}

      <AttachmentTiles attachments={attachments} />

      {children}
    </article>
  );
}
