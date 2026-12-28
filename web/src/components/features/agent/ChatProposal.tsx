import { useRef } from 'react';

import { ProposedTaskCard } from '@/components/features/agent/ProposedTaskCard';
import { useAcceptProposal } from '@/hooks/api/useAcceptProposal';
import { useDismissProposal } from '@/hooks/api/useDismissProposal';
import { useRestoreProposal } from '@/hooks/api/useRestoreProposal';
import { useFocusAfterDecision } from '@/hooks/useFocusAfterDecision';
import { useProposalOutcome } from '@/hooks/useProposalOutcome';
import {
  type ProposalWaits,
  useDismissalReason,
} from '@/hooks/useProposalWaits';
import type { Attachment } from '@/lib/attachment';
import type { Proposal } from '@/lib/chat';

type ChatProposalProps = {
  slug: string;
  teamId: string;
  chatId: string;
  position: number;
  proposal: Proposal;
  blockerTitles?: readonly string[];
  replacement?: string | null;
  attachments: readonly Attachment[];
  waits: ProposalWaits;
};

export function ChatProposal({
  slug,
  teamId,
  chatId,
  position,
  proposal,
  blockerTitles = [],
  replacement = null,
  attachments,
  waits,
}: ChatProposalProps) {
  const accept = useAcceptProposal();
  const dismiss = useDismissProposal();
  const restore = useRestoreProposal();
  const pending = accept.isPending || dismiss.isPending || restore.isPending;
  const reason = useDismissalReason(waits, position);
  const card = useRef<HTMLElement>(null);
  const decided = useFocusAfterDecision(card, `${proposal.state}:${pending}`);
  const outcome = useProposalOutcome(slug, teamId, proposal, card, {
    waits,
    key: position,
  });

  return (
    <ProposedTaskCard
      ref={card}
      slug={slug}
      teamId={teamId}
      proposal={proposal}
      blockerTitles={blockerTitles}
      replacement={replacement}
      attachments={attachments}
      pending={pending}
      reason={reason}
      onReason={(changed) => waits.setReason(position, changed)}
      onCreate={() => {
        decided();
        outcome.sent();
        void accept
          .mutateAsync({ teamId, chatId, position })
          .then(outcome.accepted, outcome.refused);
      }}
      onDismiss={(because) => {
        decided();
        void dismiss.mutateAsync({ teamId, chatId, position, because }).then(
          () => waits.setReason(position, null),
          () => {
            // It is open again, with what the person wrote.
          },
        );
      }}
      onRestore={() => {
        decided();
        waits.setReason(position, null);
        restore.mutate({ teamId, chatId, position });
      }}
    />
  );
}
