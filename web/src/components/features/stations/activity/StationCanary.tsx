import { TabSection } from '@/components/features/stations/TabSection';
import { Button } from '@/components/ui/button';
import { useCanaries } from '@/hooks/api/useCanaries';
import { useStopCanary } from '@/hooks/api/useStopCanary';
import type { CanaryResponseDto } from '@/lib/api';
import {
  canaryEndingNote,
  canaryStateLabel,
  guardLabel,
  guardStanding,
  latestCanaryOf,
  marginLabel,
  rateOf,
  shareLabel,
  signedPoints,
  spendLabel,
} from '@/lib/canary';
import { formatDate } from '@/lib/date-format';
import { messageOf } from '@/lib/error';

const CANARY_TITLE = 'Canary';

const CANARY_NOTE =
  'An approved config pull request runs on a share of this station’s tasks before it merges, and is compared with live. A person starts it by approving the pull request on GitHub, or through the API.';

const DAY = { dateStyle: 'medium' } as const;

const STANDING = {
  'no-worse': 'No worse',
  worse: 'Worse',
  open: 'Not clear yet',
} as const;

type StationCanaryProps = {
  teamId: string;
  stationId: string;
};

export function StationCanary({ teamId, stationId }: StationCanaryProps) {
  const canaries = useCanaries(teamId);
  const latest = latestCanaryOf(canaries.data ?? [], stationId);

  return (
    <TabSection title={CANARY_TITLE} description={CANARY_NOTE}>
      {latest ? (
        <CanaryReading teamId={teamId} canary={latest} />
      ) : (
        <p className="text-muted-foreground text-sm">
          No canary has run at this station.
        </p>
      )}
    </TabSection>
  );
}

function CanaryReading({
  teamId,
  canary,
}: {
  teamId: string;
  canary: CanaryResponseDto;
}) {
  const stopping = useStopCanary();
  const running = canary.state === 'running';
  const ending = canaryEndingNote(canary);
  const spend = spendLabel(canary);

  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <p>
          <span className="font-medium">{canaryStateLabel(canary)}</span>
          <span className="text-muted-foreground">
            {' '}
            on {shareLabel(canary)} until{' '}
            {formatDate(new Date(canary.endsAt), DAY)}, with a margin of{' '}
            {marginLabel(canary)}
          </span>
        </p>
        {running && (
          <Button
            variant="outline"
            size="sm"
            disabled={stopping.isPending}
            onClick={() =>
              stopping.mutate({ teamId, canaryId: canary.canaryId })
            }
          >
            Stop
          </Button>
        )}
      </div>
      {stopping.isError && (
        <p role="alert" className="text-destructive text-xs">
          Could not stop the canary. {messageOf(stopping.error)}
        </p>
      )}
      {ending !== null && <p className="text-muted-foreground">{ending}</p>}
      {canary.variant && canary.live && (
        <p className="text-muted-foreground">
          Settled runs: {canary.variant.settled} on the new config,{' '}
          {canary.live.settled} on live.
        </p>
      )}
      {canary.guards.length > 0 && (
        <table className="w-full text-left">
          <thead className="text-muted-foreground">
            <tr>
              <th className="font-normal">Guard</th>
              <th className="font-normal">New config</th>
              <th className="font-normal">Live</th>
              <th className="font-normal">Difference</th>
              <th className="font-normal">Standing</th>
            </tr>
          </thead>
          <tbody>
            {canary.guards.map((guard) => (
              <tr key={guard.guard}>
                <td>{guardLabel(guard, canary.patternFrom)}</td>
                <td>{rateOf(guard.variant)}</td>
                <td>{rateOf(guard.live)}</td>
                <td>{signedPoints(guard.difference)}</td>
                <td>{STANDING[guardStanding(guard, canary.margin)]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {spend !== null && (
        <p className="text-muted-foreground">
          Extra spend on the new config: {spend}.
        </p>
      )}
      <p className="text-muted-foreground">
        Approved by {approverOf(canary.approvedBy)}.
      </p>
    </div>
  );
}

const approverOf = (approvedBy: string): string => {
  if (approvedBy === 'spotlight') {
    return 'Spotlight, for a change no replay can prove';
  }

  return approvedBy.startsWith('review:')
    ? `${approvedBy.slice('review:'.length)} on GitHub`
    : 'a person in Spotlight';
};
