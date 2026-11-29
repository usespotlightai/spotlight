import { useRef } from 'react';

import { DecisionButton } from '@/components/shared/DecisionButton';
import { DecisionCard } from '@/components/shared/DecisionCard';
import { DecisionControls } from '@/components/shared/DecisionControls';
import { DecisionHeader } from '@/components/shared/DecisionHeader';
import { DecisionTitle } from '@/components/shared/DecisionTitle';
import { FACT_VALUE } from '@/components/shared/FactRow';
import { Listing } from '@/components/shared/Listing';
import { Mention } from '@/components/shared/Mention';
import { Sentence } from '@/components/shared/Sentence';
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
      className={cn(
        proposal.state !== 'pending' &&
          proposal.state !== 'approved' &&
          'opacity-70',
      )}
    >
      <DecisionHeader
        title={
          <DecisionTitle status={changeStatusOf(proposal)}>
            {changeTitleOf(proposal)}
          </DecisionTitle>
        }
      />

      <div className="flex flex-col gap-2">
        <Sentence>
          {proposal.change === 'merge' ? 'Merge' : 'Retire'}{' '}
          <Listing
            items={proposal.memories.map((memory) => ({
              key: memory.id,
              node: (
                <Mention to={memoryPath(slug, teamId, memory.id)}>
                  {memory.handle}
                </Mention>
              ),
            }))}
          />
          {proposal.change === 'merge' && ' into one'}, because{' '}
          {findingOf(proposal)}.
        </Sentence>

        <p id={reasonId} className={FACT_VALUE}>
          {proposal.reason}
        </p>

        <ul className="flex flex-col gap-1">
          {proposal.memories.map((memory) => (
            <li key={memory.id} className={FACT_VALUE}>
              <span className="text-muted-foreground">
                {memory.handle},{' '}
                {KIND_LABELS[kindOf(memory.kind)].toLowerCase()}
                {memory.status === 'retired' ? ', retired' : ''}:{' '}
              </span>
              {memory.body}
            </li>
          ))}
          {nonEmpty(proposal.body) && (
            <li className={FACT_VALUE}>
              <span className="text-muted-foreground">Merged: </span>
              {proposal.body}
            </li>
          )}
        </ul>
      </div>

      {open && lapsed.length > 0 && (
        <p className="pt-2 text-muted-foreground text-sm">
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
            aria-label={`Keep ${what}`}
            aria-describedby={reasonId}
          >
            Keep
          </DecisionButton>
          <DecisionButton
            variant="default"
            data-focus-next
            disabled={pending || lapsed.length > 0}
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
        </DecisionControls>
      )}
    </DecisionCard>
  );
}
