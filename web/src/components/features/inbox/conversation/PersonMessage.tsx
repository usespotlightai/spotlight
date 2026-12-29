import { MessageCard } from '@/components/features/inbox/conversation/MessageCard';
import { AttachmentTiles } from '@/components/shared/attachment/AttachmentTiles';
import { AvatarStack } from '@/components/shared/avatar/AvatarStack';
import { ExpandableText } from '@/components/shared/ExpandableText';
import { MessageHeader } from '@/components/shared/MessageHeader';
import type { Attachment } from '@/lib/attachment';
import { t } from '@/lib/i18n';
import { namesOf } from '@/lib/people-list';
import type { Person } from '@/lib/person';

type PersonMessageProps = {
  body: string;
  attachments: readonly Attachment[];
  authors: readonly Person[];
  at: string;
};

export function PersonMessage({
  body,
  attachments,
  authors,
  at,
}: PersonMessageProps) {
  return (
    <div className="flex flex-col gap-1.5">
      {authors.length > 0 && (
        <MessageHeader
          avatar={<AvatarStack people={authors} />}
          name={namesOf(authors)}
          at={at}
          className="justify-end px-3"
        />
      )}

      {body && (
        <MessageCard>
          <ExpandableText what={t('shared.expandableText.message')}>
            <p className="whitespace-pre-wrap break-words text-foreground text-sm leading-5">
              {body}
            </p>
          </ExpandableText>
        </MessageCard>
      )}

      <AttachmentTiles attachments={attachments} />
    </div>
  );
}
