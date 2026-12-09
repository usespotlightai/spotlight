import { Button } from '@/components/ui/button';
import { useProposeCeilingRaise } from '@/hooks/api/useCalibration';
import type { CeilingRaiseResponseDto } from '@/lib/api';
import { proposeLabel, RAISE_PROPOSED } from '@/lib/ceiling-raise';
import { messageOf } from '@/lib/error';

type ProposeCeilingRaiseProps = {
  teamId: string;
  stationId: string;
  raise: CeilingRaiseResponseDto;
};

// The one action a start refused under a written ceiling offers: a config pull request raising it.
export function ProposeCeilingRaise({
  teamId,
  stationId,
  raise,
}: ProposeCeilingRaiseProps) {
  const proposing = useProposeCeilingRaise();

  return (
    <span className="flex shrink-0 flex-col items-end gap-1">
      <Button
        variant="outline"
        size="sm"
        disabled={proposing.isPending || proposing.isSuccess}
        onClick={() =>
          proposing.mutate({ teamId, stationId, ceiling: raise.ceiling })
        }
      >
        {proposing.isPending ? 'Proposing…' : proposeLabel(raise)}
      </Button>
      {proposing.isSuccess && (
        <span role="status" className="text-muted-foreground text-xs">
          {RAISE_PROPOSED}
        </span>
      )}
      {proposing.isError && (
        <span
          role="alert"
          className="max-w-xs text-right text-destructive text-xs"
        >
          {messageOf(proposing.error, 'Could not propose the raise.')}
        </span>
      )}
    </span>
  );
}
