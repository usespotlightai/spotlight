import { Button } from '@/components/ui/button';
import { useRetryHeldHarnesses } from '@/hooks/api/useRetryHeldHarnesses';
import { conflicts } from '@/lib/error';

type HoldRetryProps = {
  slug: string;
  harness: string;
  // The id of the words that say what the retry is for.
  describedBy?: string;
};

// Lets the held harness start its next run now; a retry refused because the last one met the hold again says to retry later (R11-P3-14, R11-P3-91).
export function HoldRetry({ slug, harness, describedBy }: HoldRetryProps) {
  const retry = useRetryHeldHarnesses(slug, harness);

  return (
    <Button
      variant="outline"
      size="sm"
      aria-describedby={describedBy}
      disabled={retry.isPending || retry.isSuccess}
      onClick={() => retry.mutate()}
    >
      {retry.isSuccess
        ? 'Retrying'
        : conflicts(retry.error)
          ? 'Retry later'
          : 'Retry'}
    </Button>
  );
}
