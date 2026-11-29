import { NumberedClaim } from '@/components/features/runs/judge/NumberedClaim';
import { VALUE_BLOCK } from '@/components/shared/value-block';
import { CLAIMS_LABEL, type DisagreementClaim } from '@/lib/judge-disagreement';
import { cn } from '@/lib/utils';

export function DisagreementClaimsRow({
  claims,
}: {
  claims: readonly DisagreementClaim[];
}) {
  return (
    <ol aria-label={CLAIMS_LABEL} className={cn(VALUE_BLOCK, 'flex flex-col')}>
      {claims.map((claim) => (
        <li key={claim.index}>
          <NumberedClaim index={claim.index}>{claim.text}</NumberedClaim>
        </li>
      ))}
    </ol>
  );
}
