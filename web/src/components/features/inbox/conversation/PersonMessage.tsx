import { MessageCard } from '@/components/features/inbox/conversation/MessageCard';
import { AttachmentTiles } from '@/components/shared/attachment/AttachmentTiles';
import { AvatarStack } from '@/components/shared/avatar/AvatarStack';
import { ExpandableText } from '@/components/shared/ExpandableText';
import type { Attachment } from '@/lib/attachment';
import { t } from '@/lib/i18n';
import { namesOf } from '@/lib/people-list';
import type { Person } from '@/lib/person';
import { cn } from '@/lib/utils';

type PersonMessageProps = {
  body: string;
  attachments: readonly Attachment[];
  authors: readonly Person[];
};

export function PersonMessage({
  body,
  attachments,
  authors,
}: PersonMessageProps) {
  const signed = authors.length > 0;

  return (
    <div className="relative flex flex-col items-start gap-1.5">
      <AttachmentTiles attachments={attachments} />

      {body && (
        <div className="self-stretch">
          <MessageCard className={cn(signed && 'pr-10')}>
            <ExpandableText what={t('shared.expandableText.message')}>
              <p className="whitespace-pre-wrap text-foreground text-sm leading-6">
                {body}
              </p>
            </ExpandableText>
          </MessageCard>
        </div>
      )}

      <AvatarStack
        people={authors}
        label={t('inbox.personMessage.authorsWroteThis', {
          authors: namesOf(authors),
        })}
        className="absolute -top-2 -right-2"
      />
    </div>
  );
}
