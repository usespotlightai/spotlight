import { useRef } from 'react';

import { ProposedTaskCard } from '@/components/features/agent/ProposedTaskCard';
import { useAcceptTaskProposal } from '@/hooks/api/useAcceptTaskProposal';
import { useDismissTaskProposal } from '@/hooks/api/useDismissTaskProposal';
import { useRestoreTaskProposal } from '@/hooks/api/useRestoreTaskProposal';
import { useFocusAfterDecision } from '@/hooks/useFocusAfterDecision';
import { useProposalOutcome } from '@/hooks/useProposalOutcome';
import {
  type ProposalWaits,
  useDismissalReason,
} from '@/hooks/useProposalWaits';
import type { TaskProposal } from '@/lib/task-proposal';

type TaskRunProposalProps = {
  slug: string;
  teamId: string;
  taskId: string;
  entry: TaskProposal;
  blockerTitles: readonly string[];
  replacement?: string | null;
  waits: ProposalWaits;
};

export function TaskRunProposal({
  slug,
  teamId,
  taskId,
  entry: { number, proposal, attachments },
  blockerTitles,
  replacement = null,
  waits,
}: TaskRunProposalProps) {
  const accept = useAcceptTaskProposal();
  const dismiss = useDismissTaskProposal();
  const restore = useRestoreTaskProposal();
  const pending = accept.isPending || dismiss.isPending || restore.isPending;
  const reason = useDismissalReason(waits, number);
  const card = useRef<HTMLElement>(null);
  const decided = useFocusAfterDecision(card, `${proposal.state}:${pending}`);
  const outcome = useProposalOutcome(slug, teamId, proposal, card, {
    waits,
    key: number,
  });
  const about = { teamId, taskId, number };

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
      onReason={(changed) => waits.setReason(number, changed)}
      onCreate={() => {
        decided();
        outcome.sent();
        void accept.mutateAsync(about).then(outcome.accepted, outcome.refused);
      }}
      onDismiss={(because) => {
        decided();
        void dismiss.mutateAsync({ ...about, because }).then(
          () => waits.setReason(number, null),
          () => {
            // It is open again, with what the person wrote.
          },
        );
      }}
      onRestore={() => {
        decided();
        waits.setReason(number, null);
        restore.mutate(about);
      }}
    />
  );
}
