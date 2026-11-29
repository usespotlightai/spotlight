import { useRef } from 'react';

import { DecisionButton } from '@/components/shared/DecisionButton';
import { DecisionCard } from '@/components/shared/DecisionCard';
import { DecisionControls } from '@/components/shared/DecisionControls';
import { DecisionHeader } from '@/components/shared/DecisionHeader';
import { DecisionTitle } from '@/components/shared/DecisionTitle';
import { FACT_VALUE } from '@/components/shared/FactRow';
import { Mention } from '@/components/shared/Mention';
import { Sentence } from '@/components/shared/Sentence';
import { VALUE_BLOCK } from '@/components/shared/value-block';
import { useFocusAfterDecision } from '@/hooks/useFocusAfterDecision';
import { KIND_LABELS, kindOf, memoryPath } from '@/lib/memory';
import {
  changeStatusOf,
  changeTitleOf,
  findingOf,
  type UpkeepDecision,
  type UpkeepProposal,
} from '@/lib/memory-upkeep';
import { nonEmpty } from '@/lib/non-empty';
import { cn } from '@/lib/utils';

type UpkeepProposalCardProps = {
  slug: string;
  teamId: string;
  proposal: UpkeepProposal;
  pending: boolean;
  onDecide: (decision: UpkeepDecision) => void;
};

export function UpkeepProposalCard({
  slug,
  teamId,
  proposal,
  pending,
  onDecide,
}: UpkeepProposalCardProps) {
  const card = useRef<HTMLElement>(null);
  const decided = useFocusAfterDecision(card, `${proposal.state}:${pending}`);
  const open = proposal.state === 'pending';
  const what = proposal.memories.map((each) => each.handle).join(' and ');
  const reasonId = `upkeep-${proposal.id}-reason`;
  const lapsed = proposal.inactiveMemories;

  return (
    <DecisionCard
      ref={card}
      data-slot="upkeep-proposal"
      className={cn(changeStatusOf(proposal) === 'dismissed' && 'opacity-70')}
    >
      <DecisionHeader
        title={
          <DecisionTitle status={changeStatusOf(proposal)}>
            {changeTitleOf(proposal)}
          </DecisionTitle>
        }
      />

      <Sentence>Spotlight found that {findingOf(proposal)}.</Sentence>

      <p id={reasonId} className={FACT_VALUE}>
        {proposal.reason}
      </p>

      {proposal.memories.map((memory) => (
        <div key={memory.id} className="flex flex-col gap-1">
          <p className="text-muted-foreground text-xs leading-5">
            <Mention to={memoryPath(slug, teamId, memory.id)}>
              {memory.handle}
            </Mention>{' '}
            {KIND_LABELS[kindOf(memory.kind)]}
            {memory.status === 'retired' ? ', retired' : ''}
          </p>
          <p className={VALUE_BLOCK}>{memory.body}</p>
        </div>
      ))}

      {nonEmpty(proposal.body) && (
        <div className="flex flex-col gap-1">
          <p className="text-muted-foreground text-xs leading-5">Merged</p>
          <p className={VALUE_BLOCK}>{proposal.body}</p>
        </div>
      )}

      {open && lapsed.length > 0 && (
        <p className="text-muted-foreground text-sm leading-6">
          {`${lapsed.join(' and ')} ${lapsed.length === 1 ? 'was' : 'were'} retired after the sweep, so this change no longer applies.`}
        </p>
      )}

      {open && (
        <DecisionControls>
          <DecisionButton
            disabled={pending}
            onClick={() => {
              decided();
              onDecide('rejected');
            }}
            aria-label={`Dismiss the change to ${what}`}
            aria-describedby={reasonId}
          >
            Dismiss
          </DecisionButton>
          {lapsed.length === 0 && (
            <DecisionButton
              variant="default"
              data-focus-next
              disabled={pending}
              onClick={() => {
                decided();
                onDecide('approved');
              }}
              aria-label={
                proposal.change === 'merge' ? `Merge ${what}` : `Retire ${what}`
              }
              aria-describedby={reasonId}
            >
              {proposal.change === 'merge' ? 'Merge' : 'Retire'}
            </DecisionButton>
          )}
        </DecisionControls>
      )}
    </DecisionCard>
  );
}
