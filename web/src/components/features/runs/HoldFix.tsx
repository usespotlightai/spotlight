import { useId } from 'react';

import { CredentialFix } from '@/components/features/runs/CredentialFix';
import { HoldRetry } from '@/components/features/runs/HoldRetry';
import { t } from '@/lib/i18n';
import type { HeldHarness } from '@/lib/run-waiting';

type HoldFixProps = {
  slug: string;
  held: HeldHarness;
};

// What a person can do about a held harness: fix a rejected credential, or retry a usage limit after a switch to another account. Each hold, and each time it comes back, gets a fresh retry (R11-P3-14, R11-P3-91).
export function HoldFix({ slug, held }: HoldFixProps) {
  const words = useId();
  const key = `${held.harness}:${held.until}`;

  if (held.cause === 'rejected-credential') {
    return <CredentialFix key={key} slug={slug} harness={held.harness} />;
  }

  return (
    <span className="inline-flex items-center gap-2">
      <span id={words}>{t('runs.holdFix.switchedAccounts')}</span>
      <HoldRetry
        key={key}
        slug={slug}
        harness={held.harness}
        describedBy={words}
      />
    </span>
  );
}
