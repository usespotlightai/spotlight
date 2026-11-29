import { use } from 'react';

import { DisagreementAnswered } from '@/components/features/inbox/disagreements/DisagreementAnswered';
import { DisagreementCardHeader } from '@/components/features/inbox/disagreements/DisagreementCardHeader';
import { DisagreementClaimsRow } from '@/components/features/inbox/disagreements/DisagreementClaimsRow';
import { DisagreementForm } from '@/components/features/inbox/disagreements/DisagreementForm';
import { DecisionCard } from '@/components/shared/DecisionCard';
import { Sentence } from '@/components/shared/Sentence';
import { useAnswerJudgeDisagreement } from '@/hooks/api/useAnswerJudgeDisagreement';
import {
  disagreementTitleOf,
  type JudgeDisagreement,
  sentenceOf,
  withdrawnBecauseOf,
} from '@/lib/judge-disagreement';
import { NOT_ANSWERED, SettledPartContext } from '@/lib/settled-part';
import { taskTracePath } from '@/lib/task';

type JudgeDisagreementCardProps = {
  slug: string;
  teamId: string;
  disagreement: JudgeDisagreement;
};

export function JudgeDisagreementCard({
  slug,
  teamId,
  disagreement,
}: JudgeDisagreementCardProps) {
  const send = useAnswerJudgeDisagreement();
  const settled = use(SettledPartContext);

  const { notMet, state } = disagreement;
  const answering = state === 'open';
  const aside = withdrawnBecauseOf(disagreement);

  return (
    <DecisionCard
      data-slot="judge-disagreement"
      data-state={state}
      aria-label="Disagreement with the judge"
      className={state === 'withdrawn' ? 'opacity-70' : undefined}
    >
      <DisagreementCardHeader
        state={state}
        title={
          settled && state === 'open'
            ? NOT_ANSWERED
            : disagreementTitleOf(disagreement)
        }
        sending={send.isPending}
        trace={taskTracePath(slug, teamId, disagreement.taskId)}
      />

      <Sentence>
        {sentenceOf(disagreement)}
        {aside !== null && ` ${aside}`}
      </Sentence>

      {notMet ? (
        <DisagreementAnswered disagreement={disagreement} answer={notMet} />
      ) : answering ? (
        <DisagreementForm
          disagreement={disagreement}
          pending={send.isPending}
          onAnswer={(body) =>
            send.mutate({
              slug,
              teamId,
              disagreementId: disagreement.id,
              answer: body,
            })
          }
        />
      ) : (
        <DisagreementClaimsRow claims={disagreement.claims} />
      )}
    </DecisionCard>
  );
}
