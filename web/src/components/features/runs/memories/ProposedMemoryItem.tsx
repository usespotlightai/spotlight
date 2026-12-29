import { Inbox } from 'lucide-react';

import { MemoryPullRequestPill } from '@/components/features/memory/MemoryPullRequestPill';
import { MemoryCard } from '@/components/features/runs/memories/MemoryCard';
import { ButtonLink } from '@/components/ui/button-link';
import { t } from '@/lib/i18n';
import { inboxItemPath } from '@/lib/inbox';
import {
  leftAsItIs,
  leftAsItIsText,
  type ProposedMemory,
  proposalStateOf,
  proposalTitleOf,
} from '@/lib/memory';
import { nonEmpty } from '@/lib/non-empty';

type ProposedMemoryItemProps = {
  slug: string;
  proposal: ProposedMemory;
  reviewItemId: string | null;
};

export function ProposedMemoryItem({
  slug,
  proposal,
  reviewItemId,
}: ProposedMemoryItemProps) {
  const waiting =
    proposal.state === 'proposed' && nonEmpty(reviewItemId)
      ? reviewItemId
      : null;

  return (
    <MemoryCard
      slot="run-proposed-memory"
      body={proposal.body}
      about={
        leftAsItIs(proposal)
          ? [proposalTitleOf(proposal), leftAsItIsText(proposal)]
          : [
              proposal.forgets
                ? t('runs.proposedMemoryItem.forget', {
                    key: proposal.forgets.key,
                  })
                : proposal.draft.key,
              ...(waiting === null ? [proposalStateOf(proposal)] : []),
            ]
      }
      action={
        waiting !== null ? (
          <ButtonLink
            variant="outline"
            size="sm"
            to={inboxItemPath(slug, waiting)}
          >
            <Inbox aria-hidden className="size-3" />
            {proposalStateOf(proposal)}
          </ButtonLink>
        ) : (
          proposal.pullRequest && (
            <MemoryPullRequestPill
              pullRequest={proposal.pullRequest}
              held={proposal.pullRequest.held}
            />
          )
        )
      }
    />
  );
}
