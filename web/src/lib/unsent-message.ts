import type { Attachment } from '@/lib/attachment';
import { onQueryCacheOwnerChange, queryCacheOwner } from '@/lib/query-cache';
import { failureMessage } from '@/lib/request-failure';
import { statusOf } from '@/lib/saved-queue';
import { toast } from '@/lib/toast';

export type UnsentMessage = {
  readonly body: string;
  readonly files: readonly Pick<Attachment, 'name'>[];
};

export const refusalOf = (error: unknown): string =>
  statusOf(error) === 409
    ? 'The conversation changed before it could be sent.'
    : failureMessage(error);

const copied = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    toast.add({ type: 'success', title: 'Message copied' });
  } catch {
    toast.add({ type: 'error', title: 'Spotlight could not copy the message' });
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

  const attached =
    files.length === 0
      ? ''
      : ` Attach again: ${files.map((each) => each.name).join(', ')}.`;
  const shown = toast.add({
    type: 'error',
    timeout: 0,
    title: 'Your message was not sent',
    description: `${refusalOf(error)}${attached}`,
    ...(body.trim() !== '' && {
      actionProps: {
        children: 'Copy message',
        onClick: () => void copied(body),
      },
    }),
  });
  const silence = onQueryCacheOwnerChange(() => {
    toast.close(shown);
    silence();
  });
};
