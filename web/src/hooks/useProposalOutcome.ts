import { type RefObject, useEffect } from 'react';
import { useNavigate } from 'react-router';

import { type ProposalWaits, useProposalWait } from '@/hooks/useProposalWaits';
import type { Proposal } from '@/lib/chat';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { observedOf } from '@/lib/proposal-wait-machine';
import { taskPath } from '@/lib/task';
import { toast } from '@/lib/toast';
import { useForwardTrail } from '@/lib/trail';

const inView = (element: HTMLElement | null): boolean => {
  const box = element?.getBoundingClientRect();

  return Boolean(
    box && box.height > 0 && box.bottom > 0 && box.top < window.innerHeight,
  );
};

type Awaited = {
  readonly waits: ProposalWaits;
  readonly key: number;
};

type ProposalOutcomeResult = {
  sent: () => void;
  accepted: () => void;
  refused: () => void;
};

export function useProposalOutcome(
  slug: string,
  teamId: string,
  proposal: Proposal,
  card: RefObject<HTMLElement | null>,
  { waits, key }: Awaited,
): ProposalOutcomeResult {
  const navigate = useNavigate();
  const trail = useForwardTrail();
  const wait = useProposalWait(waits, key);

  useEffect(() => {
    if (wait === null) {
      return;
    }

    const outcome = waits.dispatch(key, {
      type: 'observed',
      state: observedOf(proposal),
    });

    if (outcome === 'failed') {
      toast.add({
        type: 'error',
        title: t('common.useProposalOutcome.sorryTheTaskWasNot'),
        description: t('common.useProposalOutcome.theStationIsNotOn'),
      });
    }

    if (
      outcome !== 'created' ||
      !nonEmpty(proposal.taskId) ||
      inView(card.current)
    ) {
      return;
    }

    const to = taskPath(slug, teamId, proposal.taskId);

    toast.add({
      type: 'success',
      title: t('common.useProposalOutcome.taskCreated'),
      description: proposal.title,
      timeout: 10_000,
      actionProps: {
        children: t('common.useProposalOutcome.openTask'),
        onClick: () => void navigate(to, { state: { trail } }),
      },
    });
  }, [wait, proposal, slug, teamId, card, navigate, trail, waits, key]);

  return {
    sent: () => waits.dispatch(key, { type: 'sent' }),
    accepted: () => waits.dispatch(key, { type: 'accepted' }),
    refused: () => waits.dispatch(key, { type: 'refused' }),
  };
}
