import { Undo2 } from 'lucide-react';
import { type Ref, use, useId, useState } from 'react';

import { ProposedTaskFacts } from '@/components/features/agent/ProposedTaskFacts';
import { Collapsible } from '@/components/shared/Collapsible';
import { CopyIconAction } from '@/components/shared/CopyIconAction';
import { DecisionButton } from '@/components/shared/DecisionButton';
import { DecisionCard } from '@/components/shared/DecisionCard';
import { DecisionControls } from '@/components/shared/DecisionControls';
import { DecisionHeader } from '@/components/shared/DecisionHeader';
import { DecisionTitle } from '@/components/shared/DecisionTitle';
import { DismissalForm } from '@/components/shared/DismissalForm';
import { FoldToggle } from '@/components/shared/FoldToggle';
import { IconAction } from '@/components/shared/IconAction';
import { OverflowFade } from '@/components/shared/OverflowFade';
import type { Attachment } from '@/lib/attachment';
import {
  type Proposal,
  proposalStatusOf,
  proposalText,
  proposalTitleOf,
} from '@/lib/chat';
import { DockedContext } from '@/lib/decision-tray';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { cn } from '@/lib/utils';

// As in the API.
const REASON_MAX_LENGTH = 500;

type ProposedTaskCardProps = {
  slug: string;
  teamId: string;
  proposal: Proposal;
  blockerTitles?: readonly string[];
  replacement?: string | null;
  attachments: readonly Attachment[];
  pending: boolean;
  onCreate: () => void;
  onDismiss: (because: string) => void;
  onRestore: () => void;
  ref?: Ref<HTMLElement>;
};

export function ProposedTaskCard({
  slug,
  teamId,
  proposal,
  blockerTitles = [],
  replacement = null,
  attachments,
  pending,
  onCreate,
  onDismiss,
  onRestore,
  ref,
}: ProposedTaskCardProps) {
  const titleId = useId();
  const docked = use(DockedContext) !== null;
  const [unfolded, setUnfolded] = useState(false);
  // Null until the person starts to dismiss it. Kept while it is dismissed, so that a dismissal that fails loses no text.
  const [reason, setReason] = useState<string | null>(null);
  const dismissed =
    proposal.state === 'dismissed' || proposal.state === 'replaced';
  const folded = dismissed && !unfolded;
  const facts = (
    <ProposedTaskFacts
      slug={slug}
      teamId={teamId}
      proposal={proposal}
      blockerTitles={blockerTitles}
      attachments={attachments}
      titleId={titleId}
    />
  );

  return (
    <DecisionCard
      ref={ref}
      data-slot="proposed-task"
      className={cn(
        'gap-0 transition-[padding] duration-200 ease-out-quad motion-reduce:transition-none',
        dismissed && 'opacity-70',
        folded && 'pb-2',
      )}
    >
      <DecisionHeader
        title={
          <DecisionTitle status={proposalStatusOf(proposal)}>
            {proposalTitleOf(proposal, replacement)}
            {folded && (
              <span className="ml-2 font-normal text-muted-foreground">
                {proposal.title}
              </span>
            )}
          </DecisionTitle>
        }
        trailing={
          <span className="flex shrink-0 items-center gap-1">
            {dismissed && (
              <IconAction
                label={t('agent.proposedTaskCard.restoreLabel', {
                  title: proposal.title,
                })}
                tip={t('agent.proposedTaskCard.restore')}
                disabled={pending}
                focusNext
                onClick={() => {
                  setUnfolded(false);
                  setReason(null);
                  onRestore();
                }}
              >
                <Undo2 />
              </IconAction>
            )}
            {!docked && (
              <CopyIconAction
                text={proposalText(proposal)}
                label={t('agent.proposedTaskCard.copy', {
                  title: proposal.title,
                })}
              />
            )}
            {dismissed && (
              <FoldToggle
                folded={folded}
                what={t('agent.proposedTaskCard.proposal')}
                onToggle={() => setUnfolded((was) => !was)}
              />
            )}
          </span>
        }
      />

      <Collapsible open={!folded} appear={false}>
        <div className="flex flex-col gap-2 pt-2">
          {docked ? (
            facts
          ) : (
            <OverflowFade className="max-h-96">{facts}</OverflowFade>
          )}

          {proposal.state === 'dismissed' &&
            nonEmpty(proposal.dismissedBecause) && (
              <p className="text-sm text-muted-foreground">
                {t('agent.proposedTaskCard.because', {
                  reason: proposal.dismissedBecause,
                })}
              </p>
            )}

          <ProposalOutcome
            proposal={proposal}
            pending={pending}
            titleId={titleId}
            reason={reason}
            onReason={setReason}
            onCreate={onCreate}
            onDismiss={onDismiss}
          />
        </div>
      </Collapsible>
    </DecisionCard>
  );
}

type ProposalOutcomeProps = Pick<
  ProposedTaskCardProps,
  'proposal' | 'pending' | 'onCreate' | 'onDismiss'
> & {
  titleId: string;
  reason: string | null;
  onReason: (reason: string | null) => void;
};

function ProposalOutcome({
  proposal,
  pending,
  titleId,
  reason,
  onReason,
  onCreate,
  onDismiss,
}: ProposalOutcomeProps) {
  if (proposal.state === 'open' && reason !== null) {
    return (
      <DismissalForm
        name={proposal.title}
        pending={pending}
        reason={reason}
        maxLength={REASON_MAX_LENGTH}
        onReason={onReason}
        onDismiss={() => onDismiss(reason)}
        onCancel={() => onReason(null)}
      />
    );
  }

  if (proposal.state === 'open') {
    return (
      <DecisionControls>
        <DecisionButton
          disabled={pending}
          onClick={() => onReason('')}
          aria-describedby={titleId}
        >
          {t('agent.proposedTaskCard.dismiss')}
        </DecisionButton>
        <DecisionButton
          variant="default"
          data-focus-next
          disabled={pending || !nonEmpty(proposal.stationName)}
          onClick={onCreate}
          aria-describedby={titleId}
        >
          {t('agent.proposedTaskCard.createTask')}
        </DecisionButton>
      </DecisionControls>
    );
  }

  return null;
}
