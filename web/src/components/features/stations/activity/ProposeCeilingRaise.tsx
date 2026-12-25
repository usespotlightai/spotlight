import { ArrowUpRight } from 'lucide-react';

import { SECTION_LINK } from '@/components/shared/section-link';
import { Button } from '@/components/ui/button';
import { useProposeCeilingRaise } from '@/hooks/api/useCalibration';
import type { CeilingRaiseResponseDto } from '@/lib/api';
import { proposeLabel, RAISE_OPEN, RAISE_PROPOSED } from '@/lib/ceiling-raise';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';

type ProposeCeilingRaiseProps = {
  teamId: string;
  stationId: string;
  raise: CeilingRaiseResponseDto;
};

// The one action a start refused under a written ceiling offers: a config pull request raising it, or the one already open.
export function ProposeCeilingRaise({
  teamId,
  stationId,
  raise,
}: ProposeCeilingRaiseProps) {
  const proposing = useProposeCeilingRaise();

  if (raise.proposed) {
    return raise.proposed.url !== null ? (
      <a
        href={raise.proposed.url}
        target="_blank"
        rel="noopener noreferrer"
        className={SECTION_LINK}
      >
        {RAISE_OPEN}
        <ArrowUpRight aria-hidden className="size-3 shrink-0" />
      </a>
    ) : (
      <span role="status" className="text-muted-foreground text-xs">
        {RAISE_PROPOSED}
      </span>
    );
  }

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
        {proposing.isPending
          ? t('stations.proposeCeilingRaise.proposing')
          : proposeLabel(raise)}
      </Button>
      {raise.failed !== null && !proposing.isSuccess && (
        <span
          role="alert"
          className="max-w-xs text-right text-destructive text-xs"
        >
          {raise.failed}
        </span>
      )}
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
          {messageOf(
            proposing.error,
            t('stations.proposeCeilingRaise.couldNotProposeTheRaise'),
          )}
        </span>
      )}
    </span>
  );
}
