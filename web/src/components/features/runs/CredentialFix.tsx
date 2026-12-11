import { TrailLink } from '@/components/shell/layout/TrailLink';
import { Button } from '@/components/ui/button';
import { useRetryHeldHarnesses } from '@/hooks/api/useRetryHeldHarnesses';
import { secretsPath } from '@/lib/run-waiting';

type CredentialFixProps = {
  slug: string;
};

// Where to fix a credential the model provider rejected, and a retry once it is fixed (R11-P3-14).
export function CredentialFix({ slug }: CredentialFixProps) {
  const retry = useRetryHeldHarnesses(slug);

  return (
    <span className="inline-flex items-center gap-2">
      <TrailLink
        to={secretsPath(slug)}
        className="rounded-sm text-foreground underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        Fix it in Secrets
      </TrailLink>
      <Button
        variant="outline"
        size="sm"
        disabled={retry.isPending || retry.isSuccess}
        onClick={() => retry.mutate()}
      >
        {retry.isSuccess ? 'Retrying' : 'Retry'}
      </Button>
    </span>
  );
}
