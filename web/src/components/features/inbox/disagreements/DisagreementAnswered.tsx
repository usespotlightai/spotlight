import { NumberedClaim } from '@/components/features/runs/judge/NumberedClaim';
import { FACT_VALUE } from '@/components/shared/FactRow';
import { Mention } from '@/components/shared/Mention';
import { Sentence } from '@/components/shared/Sentence';
import type { NotMetAnswerResponseDto } from '@/lib/api';
import {
  type JudgeDisagreement,
  NO_CLAIM_COVERS_IT,
} from '@/lib/judge-disagreement';
import { nonEmpty } from '@/lib/non-empty';

type DisagreementAnsweredProps = {
  disagreement: JudgeDisagreement;
  answer: NotMetAnswerResponseDto;
};

export function DisagreementAnswered({
  disagreement,
  answer,
}: DisagreementAnsweredProps) {
  const named = disagreement.claims.find((each) => each.index === answer.claim);

  return (
    <div data-slot="disagreement-answered" className="flex flex-col gap-2">
      <Sentence>
        {named ? (
          <>
            The run did not meet{' '}
            <Mention>
              <span data-slot="not-met-answer">
                <NumberedClaim index={named.index}>{named.text}</NumberedClaim>
              </span>
            </Mention>
            .
          </>
        ) : (
          <>
            You answered{' '}
            <Mention tone="value">
              <span data-slot="not-met-answer">{NO_CLAIM_COVERS_IT}</span>
            </Mention>
            .
          </>
        )}
      </Sentence>
      {nonEmpty(answer.note) && <p className={FACT_VALUE}>{answer.note}</p>}
    </div>
  );
}
