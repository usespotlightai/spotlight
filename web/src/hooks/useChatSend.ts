import type { SubmitEvent } from 'react';

import type { Unsent } from '@/hooks/useChatMessage';
import type { AttachmentsReadiness } from '@/lib/attachments-machine';
import type { Outgoing } from '@/lib/chat-input';

type ChatSend = {
  outgoing: Outgoing;
  empty: boolean;
  attachmentsReadiness: AttachmentsReadiness;
  disabled: boolean;
  pending: boolean;
  running: boolean;
  onStop: (() => void) | undefined;
  onSend: ((message: Outgoing, unsent: Unsent) => void) | undefined;
  release: () => Unsent;
};

export type ChatSendResult = {
  send: (event?: SubmitEvent) => void;
  unsendable: boolean;
  stopping: (() => void) | null;
};

export function useChatSend({
  outgoing,
  empty,
  attachmentsReadiness,
  disabled,
  pending,
  running,
  onStop,
  onSend,
  release,
}: ChatSend): ChatSendResult {
  const unsendable =
    disabled || empty || attachmentsReadiness !== 'ready' || pending;
  const stopping = running && empty ? (onStop ?? null) : null;

  const send = (event?: SubmitEvent) => {
    event?.preventDefault();

    if (!unsendable) {
      const unsent = release();
      onSend?.(outgoing, unsent);
    }
  };

  return { send, unsendable, stopping };
}
