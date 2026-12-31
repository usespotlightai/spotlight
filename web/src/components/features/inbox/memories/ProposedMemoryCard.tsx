import { use, useId, useRef, useState } from 'react';

import { ProposedMemoryControls } from '@/components/features/inbox/memories/ProposedMemoryControls';
import { ProposedMemoryFacts } from '@/components/features/inbox/memories/ProposedMemoryFacts';
import { MemoryPullRequestPill } from '@/components/features/memory/MemoryPullRequestPill';
import { Collapsible } from '@/components/shared/Collapsible';
import { CopyIconAction } from '@/components/shared/CopyIconAction';
import { DecisionCard } from '@/components/shared/DecisionCard';
import { DecisionHeader } from '@/components/shared/DecisionHeader';
import { DecisionTitle } from '@/components/shared/DecisionTitle';
import { FoldToggle } from '@/components/shared/FoldToggle';
import { useFocusAfterDecision } from '@/hooks/useFocusAfterDecision';
import { DockedContext } from '@/lib/decision-tray';
import { t } from '@/lib/i18n';
import {
  dismissable,
  leftAsItIs,
  leftAsItIsText,
  shownStateOf,
  type MemoryDraftFailure,
  type ProposedMemory,
  proposalStatusOf,
  proposalTitleOf,
  undecided,
  type MemorySourcePage,
} from '@/lib/memory';
import { NOT_DECIDED, SettledPartContext } from '@/lib/settled-part';
import { cn } from '@/lib/utils';

type ProposedMemoryCardProps = {
  memory: ProposedMemory;
  failure: MemoryDraftFailure | null;
  position: number;
  source: MemorySourcePage;
  pending: boolean;
  blocked: string | null;
  onAccept: () => void;
  onReject: () => void;
};

function ProposedMemoryTitle({
  memory,
  folded,
}: {
  memory: ProposedMemory;
  folded: boolean;
}) {
  const settled = use(SettledPartContext);

  return (
    <DecisionTitle status={proposalStatusOf(memory)}>
      {settled && undecided(memory) ? NOT_DECIDED : proposalTitleOf(memory)}
      {folded && (
        <span className="ml-2 font-normal text-muted-foreground">
          {memory.body}
        </span>
      )}
    </DecisionTitle>
  );
}

export function ProposedMemoryCard({
  memory,
  failure,
  position,
  source,
  pending,
  blocked,
  onAccept,
  onReject,
}: ProposedMemoryCardProps) {
  const card = useRef<HTMLElement>(null);
  const decided = useFocusAfterDecision(card, `${memory.state}:${pending}`);
  const [unfolded, setUnfolded] = useState(false);
  const docked = use(DockedContext) !== null;
  const closed = shownStateOf(memory) === 'closed';
  const folded = closed && !unfolded;
  const open = dismissable(memory);
  const bodyId = useId();

  return (
    <DecisionCard
      ref={card}
      data-slot="proposed-memory"
      className={cn(
        'gap-0 transition-[opacity,padding] duration-200 ease-out-quad motion-reduce:transition-none',
        closed && 'opacity-70',
        folded && 'pb-2',
      )}
    >
      <DecisionHeader
        title={<ProposedMemoryTitle memory={memory} folded={folded} />}
        trailing={
          <span className="flex shrink-0 items-center gap-1">
            {memory.pullRequest && (
              <MemoryPullRequestPill
                pullRequest={memory.pullRequest}
                held={memory.pullRequest.held}
              />
            )}
            {!docked && (
              <CopyIconAction
                text={memory.body}
                label={t('inbox.proposedMemoryCard.copy', {
                  position,
                })}
              />
            )}
            {closed && (
              <FoldToggle
                folded={folded}
                what={t('inbox.proposedMemoryCard.memory', {
                  position,
                })}
                onToggle={() => setUnfolded((was) => !was)}
              />
            )}
          </span>
        }
      />

      {leftAsItIs(memory) && (
        <p className="pt-2 text-muted-foreground text-sm leading-5">
          {leftAsItIsText(memory)}
        </p>
      )}

      <Collapsible open={!folded} appear={false}>
        <div className="pt-2">
          <ProposedMemoryFacts
            memory={memory}
            failure={failure}
            source={source}
            bodyId={bodyId}
          />
        </div>
      </Collapsible>

      <Collapsible open={open} appear={false}>
        <div className="pt-2">
          <ProposedMemoryControls
            memory={memory}
            position={position}
            pending={pending}
            blocked={blocked}
            bodyId={bodyId}
            onAccept={() => {
              if (memory.draft.writable) {
                decided();
              }
              onAccept();
            }}
            onReject={() => {
              decided();
              onReject();
            }}
          />
        </div>
      </Collapsible>
    </DecisionCard>
  );
}
