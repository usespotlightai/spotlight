import { FACT_VALUE } from '@/components/shared/FactRow';
import { Mention } from '@/components/shared/Mention';
import { Sentence } from '@/components/shared/Sentence';
import {
  claimAnswerLabel,
  type GivenClaimAnswer,
} from '@/lib/judge-disagreement';
import { nonEmpty } from '@/lib/non-empty';

export function ClaimAnsweredRows({ answer }: { answer: GivenClaimAnswer }) {
  return (
    <>
      <Sentence>
        Answered{' '}
        <Mention tone="value">
          <span data-slot="claim-answer">
            {claimAnswerLabel(answer.answer)}
          </span>
        </Mention>
        .
      </Sentence>
      {nonEmpty(answer.note) && (
        <p data-slot="claim-note" className={FACT_VALUE}>
          {answer.note}
        </p>
      )}
    </>
  );
}
