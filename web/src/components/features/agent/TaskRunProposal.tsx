import { type RefObject, useRef } from 'react';

import { ProposedTaskCard } from '@/components/features/agent/ProposedTaskCard';
import { useAcceptTaskProposal } from '@/hooks/api/useAcceptTaskProposal';
import { useDismissTaskProposal } from '@/hooks/api/useDismissTaskProposal';
import { useRestoreTaskProposal } from '@/hooks/api/useRestoreTaskProposal';
import { useFocusAfterDecision } from '@/hooks/useFocusAfterDecision';
import { useProposalOutcome } from '@/hooks/useProposalOutcome';
import type { TaskProposal } from '@/lib/task-proposal';

type TaskRunProposalProps = {
  slug: string;
  teamId: string;
  taskId: string;
  entry: TaskProposal;
  blockerTitles: readonly string[];
  replacement?: string | null;
  awaiting: RefObject<Set<number>>;
};

export function TaskRunProposal({
  slug,
  teamId,
  taskId,
  entry: { number, proposal, attachments },
  blockerTitles,
  replacement = null,
  awaiting,
}: TaskRunProposalProps) {
  const accept = useAcceptTaskProposal();
  const dismiss = useDismissTaskProposal();
  const restore = useRestoreTaskProposal();
  const pending = accept.isPending || dismiss.isPending || restore.isPending;
  const card = useRef<HTMLElement>(null);
  const decided = useFocusAfterDecision(card, `${proposal.state}:${pending}`);
  const { awaitOutcome, stopAwaiting } = useProposalOutcome(
    slug,
    teamId,
    proposal,
    card,
    { awaiting, key: number },
  );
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
      onCreate={() => {
        decided();
        awaitOutcome();
        accept.mutate(about, { onError: stopAwaiting });
      }}
      onDismiss={() => {
        decided();
        dismiss.mutate(about);
      }}
      onRestore={() => {
        decided();
        restore.mutate(about);
      }}
    />
  );
}
