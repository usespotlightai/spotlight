import { Button } from '@/components/ui/button';
import { useRetryHeldHarnesses } from '@/hooks/api/useRetryHeldHarnesses';

type HoldRetryProps = {
  slug: string;
};

// Lets the held harnesses of the workspace start their next run now (R11-P3-14, R11-P3-91).
export function HoldRetry({ slug }: HoldRetryProps) {
  const retry = useRetryHeldHarnesses(slug);

  return (
    <Button
      variant="outline"
      size="sm"
      disabled={retry.isPending || retry.isSuccess}
      onClick={() => retry.mutate()}
    >
      {retry.isSuccess ? 'Retrying' : 'Retry'}
    </Button>
  );
}
