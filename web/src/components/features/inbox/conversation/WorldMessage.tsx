import { MessageCard } from '@/components/features/inbox/conversation/MessageCard';
import { IntegrationLogo } from '@/components/features/integrations/IntegrationLogo';
import { AttachmentTiles } from '@/components/shared/attachment/AttachmentTiles';
import { AvatarStack } from '@/components/shared/avatar/AvatarStack';
import { ExpandableText } from '@/components/shared/ExpandableText';
import { MarkdownEditor } from '@/components/shared/form/MarkdownEditor';
import { GithubLogo } from '@/components/shared/icons';
import { MessageHeader } from '@/components/shared/MessageHeader';
import type { MessageSource } from '@/hooks/api/useMessageSources';
import type { Attachment } from '@/lib/attachment';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { namesOf } from '@/lib/people-list';
import type { Person } from '@/lib/person';

type WorldMessageProps = {
  body: string;
  attachments: readonly Attachment[];
  authors: readonly Person[];
  source: MessageSource | null;
  at: string;
  deferredTo: string | null;
};

const signatureOf = (
  authors: readonly Person[],
  from: string | null,
): string | null => {
  if (authors.length === 0) {
    return from;
  }

  return nonEmpty(from)
    ? t('inbox.worldMessage.authorsIn', { authors: namesOf(authors), from })
    : namesOf(authors);
};

export function WorldMessage({
  body,
  attachments,
  authors,
  source,
  at,
  deferredTo,
}: WorldMessageProps) {
  const from = source?.name ?? null;
  const signature = signatureOf(authors, from);

  return (
    <div className="flex flex-col gap-1.5">
      {nonEmpty(signature) && (
        <MessageHeader
          avatar={
            <AvatarStack people={authors}>
              {source && (
                <span className="flex size-[22px] shrink-0 items-center justify-center rounded-full border border-border bg-card">
                  <SourceLogo source={source} />
                </span>
              )}
            </AvatarStack>
          }
          name={signature}
          at={at}
          className="justify-end px-3"
        />
      )}

      <MessageCard>
        <ExpandableText what={t('shared.expandableText.message')}>
          <MarkdownEditor
            readOnly
            keepLineBreaks
            initialValue={body}
            placeholder={''}
            ariaLabel={
              nonEmpty(from)
                ? t('inbox.worldMessage.bodyLabel', { from })
                : t('inbox.worldMessage.bodyLabelUnknownSource')
            }
            className="border-none bg-transparent p-0"
          />
        </ExpandableText>
      </MessageCard>

      <AttachmentTiles attachments={attachments} />

      {nonEmpty(deferredTo) && (
        <p className="px-3 text-muted-foreground text-xs">
          {t('inbox.worldMessage.deferredTo', { deferredTo })}
        </p>
      )}
    </div>
  );
}

function SourceLogo({ source }: { source: MessageSource }) {
  if (source.integration === 'github' && source.logo === null) {
    return (
      <GithubLogo aria-hidden className="size-3.5 shrink-0 text-foreground" />
    );
  }

  return (
    <IntegrationLogo
      logo={source.logo}
      name={source.name}
      className="size-3.5"
    />
  );
}
