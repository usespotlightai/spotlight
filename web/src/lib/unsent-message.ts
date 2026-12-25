import type { Attachment } from '@/lib/attachment';
import { t } from '@/lib/i18n';
import { onQueryCacheOwnerChange, queryCacheOwner } from '@/lib/query-cache';
import { failureMessage } from '@/lib/request-failure';
import { statusOf } from '@/lib/saved-queue';
import { toast } from '@/lib/toast';

export type UnsentMessage = {
  readonly body: string;
  readonly files: readonly Pick<Attachment, 'id' | 'name'>[];
};

export const refusalOf = (error: unknown): string =>
  statusOf(error) === 409
    ? t('inbox.unsentMessage.theConversationChangedBeforeIt')
    : failureMessage(error);

const copied = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    toast.add({
      type: 'success',
      title: t('inbox.unsentMessage.messageCopied'),
    });
  } catch {
    toast.add({
      type: 'error',
      title: t('inbox.unsentMessage.spotlightCouldNotCopyThe'),
    });
  }
};

export const tellUnsent = (
  owner: string | null,
  { body, files }: UnsentMessage,
  error: unknown,
): void => {
  // The words are not for the next person who logs in.
  if (queryCacheOwner() !== owner) {
    return;
  }

  const described = [
    refusalOf(error),
    ...(files.length === 0
      ? []
      : [
          t('inbox.unsentMessage.attachAgain', {
            files: files.map((each) => each.name).join(', '),
          }),
        ]),
  ].join(' ');
  const shown = toast.add({
    type: 'error',
    timeout: 0,
    title: t('inbox.unsentMessage.yourMessageWasNotSent'),
    description: described,
    ...(body.trim() !== '' && {
      actionProps: {
        children: t('inbox.unsentMessage.copyMessage'),
        onClick: () => void copied(body),
      },
    }),
  });
  const silence = onQueryCacheOwnerChange(() => {
    toast.close(shown);
    silence();
  });
};
