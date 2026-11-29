import type { ReactNode } from 'react';

import { JudgeReasons } from '@/components/features/runs/judge/JudgeReasons';
import { NumberedClaim } from '@/components/features/runs/judge/NumberedClaim';
import { Mention } from '@/components/shared/Mention';
import { OutcomeIcon } from '@/components/shared/OutcomeIcon';
import { Sentence } from '@/components/shared/Sentence';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { formatMark, type JudgeReason } from '@/lib/judge';
import type { DisagreementClaim } from '@/lib/judge-disagreement';

type DisputedClaimRowsProps = {
  claim: DisagreementClaim;
  reasons: readonly JudgeReason[];
  loading: boolean;
  fact: string;
  aside: string | null;
  textId?: string;
  children?: ReactNode;
};

export function DisputedClaimRows({
  claim,
  reasons,
  loading,
  fact,
  aside,
  textId,
  children,
}: DisputedClaimRowsProps) {
  return (
    <div className="flex flex-col gap-2">
      <Sentence>
        {fact} The judge marked{' '}
        <Mention id={textId}>
          <NumberedClaim index={claim.index}>{claim.text}</NumberedClaim>
        </Mention>{' '}
        as{' '}
        <span data-slot="claim-mark" data-met={claim.judgeMet}>
          <Mention
            lead={<OutcomeIcon tone={claim.judgeMet ? 'done' : 'failed'} />}
          >
            {formatMark(claim.judgeMet)}
          </Mention>
        </span>
        .{aside !== null && ` ${aside}`}
      </Sentence>

      {loading ? (
        <div className="flex flex-col text-sm leading-5">
          <SkeletonLine className="w-80 max-w-full" />
          <SkeletonLine className="w-48" />
        </div>
      ) : (
        reasons.length > 0 && (
          <JudgeReasons
            reasons={reasons}
            label={`The judge’s reasons on claim ${claim.index + 1}`}
          />
        )
      )}

      {children}
    </div>
  );
}
