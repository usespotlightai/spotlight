import { useEffect, useRef } from 'react';

import type { useChatMessage } from '@/hooks/useChatMessage';
import { type ChatSendResult, useChatSend } from '@/hooks/useChatSend';
import type { SharedDraft } from '@/hooks/useSharedDraft';
import { useStillOpen } from '@/hooks/useStillOpen';
import type { Outgoing } from '@/lib/chat-input';
import { queryCacheOwner } from '@/lib/query-cache';
import { tellUnsent } from '@/lib/unsent-message';

type LatestDraft = {
  readonly generation: number | undefined;
  readonly sentText: string | undefined;
};

const forwardSend = (
  onSend: (message: Outgoing, restore: (error?: unknown) => void) => void,
  outgoing: Outgoing,
  shared: SharedDraft | null,
  latest: { readonly current: LatestDraft },
  stillOpen: () => boolean,
  restore: () => void,
) => {
  const owner = queryCacheOwner();
  const sentGeneration = shared?.synced ? shared.generation : undefined;

  onSend(
    shared
      ? {
          ...outgoing,
          coAuthors: shared.coAuthors(),
          ...(shared.synced && { draftGeneration: shared.generation }),
        }
      : outgoing,
    (error) => {
      const sameDraft =
        sentGeneration === undefined ||
        latest.current.generation === sentGeneration;

      if (stillOpen() && sameDraft) {
        restore();
      } else if (sameDraft || latest.current.sentText !== outgoing.body) {
        tellUnsent(owner, outgoing, error);
      }
    },
  );
};

type SendingOptions = {
  message: ReturnType<typeof useChatMessage>;
  shared: SharedDraft | null;
  disabled: boolean;
  pending: boolean;
  locked: string | null;
  heldBecause?: (written: string) => string | null;
  running: boolean;
  onStop?: () => void;
  onSend?: (message: Outgoing, restore: (error?: unknown) => void) => void;
};

export function useChatSending({
  message,
  shared,
  disabled,
  pending,
  locked,
  heldBecause,
  running,
  onStop,
  onSend,
}: SendingOptions): ChatSendResult & { held: string | null } {
  const held = locked ?? heldBecause?.(message.written.text) ?? null;
  const stillOpen = useStillOpen();
  const generation = shared?.generation;
  const sentText = shared?.sentText;
  const latest = useRef<LatestDraft>({ generation, sentText });
  useEffect(() => {
    latest.current = { generation, sentText };
  }, [generation, sentText]);

  const sending = useChatSend({
    outgoing: message.outgoing,
    empty: message.blank,
    attachmentsReadiness: message.attachmentsReadiness,
    disabled,
    pending: pending || held !== null,
    running,
    onStop,
    onSend:
      onSend &&
      ((outgoing, unsent) =>
        forwardSend(onSend, outgoing, shared, latest, stillOpen, () =>
          message.restore(unsent),
        )),
    release: message.release,
  });

  return { ...sending, held };
}
