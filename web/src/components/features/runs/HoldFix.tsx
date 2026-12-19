import { CredentialFix } from '@/components/features/runs/CredentialFix';
import { HoldRetry } from '@/components/features/runs/HoldRetry';
import type { HoldCause } from '@/lib/run-waiting';

type HoldFixProps = {
  slug: string;
  cause: HoldCause;
};

// What a person can do about a held harness: fix a rejected credential, or retry a usage limit after a switch to another account (R11-P3-14, R11-P3-91).
export function HoldFix({ slug, cause }: HoldFixProps) {
  if (cause === 'rejected-credential') {
    return <CredentialFix slug={slug} />;
  }

  return (
    <span className="inline-flex items-center gap-2">
      Switched accounts?
      <HoldRetry slug={slug} />
    </span>
  );
}
