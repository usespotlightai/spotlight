import { HoldRetry } from '@/components/features/runs/HoldRetry';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { t } from '@/lib/i18n';
import { secretsPath } from '@/lib/run-waiting';

type CredentialFixProps = {
  slug: string;
  harness: string;
};

// Where to fix a credential the model provider rejected, and a retry once it is fixed (R11-P3-14).
export function CredentialFix({ slug, harness }: CredentialFixProps) {
  return (
    <span className="inline-flex items-center gap-2">
      <TrailLink
        to={secretsPath(slug)}
        className="rounded-sm text-foreground underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        {t('runs.credentialFix.fixItInSecrets')}
      </TrailLink>
      <HoldRetry slug={slug} harness={harness} />
    </span>
  );
}
