import { CircleDot, FlaskConical } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import type { LineMaintenance } from '@/lib/maintenance';
import { patternPath, stateOf } from '@/lib/maintenance';
import {
  checkDetailOf,
  checkTitleOf,
  OPEN_WORK_LABEL,
  openPatternsAt,
  searchDetailOf,
  searchTitleOf,
  type StationRunningReplays,
} from '@/lib/station-open-work';

const ICON = 'mt-0.5 size-4 shrink-0 text-muted-foreground';

type StationOpenWorkProps = {
  slug: string;
  teamId: string;
  stationId: string;
  maintenance: LineMaintenance | undefined;
  running: StationRunningReplays | undefined;
  failed: boolean;
  retrying: boolean;
  onRetry: () => void;
};

function Row({
  icon,
  title,
  detail,
}: {
  icon: ReactNode;
  title: ReactNode;
  detail: string;
}) {
  return (
    <li className="flex min-w-0 items-start gap-2">
      {icon}
      <span className="flex min-w-0 flex-col">
        <span className="text-foreground break-words">{title}</span>
        <span className="text-muted-foreground">{detail}</span>
      </span>
    </li>
  );
}

// Patterns about the station that are still open, and what Spotlight is replaying for it now.
export function StationOpenWork({
  slug,
  teamId,
  stationId,
  maintenance,
  running,
  failed,
  retrying,
  onRetry,
}: StationOpenWorkProps) {
  const patterns = maintenance ? openPatternsAt(maintenance, stationId) : [];
  const search = running?.search ?? null;
  const checks = running?.checks ?? [];
  const couldNotLoad = failed ? (
    <CouldNotLoad
      what="The station’s patterns and tests"
      retrying={retrying}
      onRetry={onRetry}
      className="py-2"
    />
  ) : null;

  if (patterns.length === 0 && search === null && checks.length === 0) {
    return couldNotLoad;
  }

  return (
    <>
      <ul aria-label={OPEN_WORK_LABEL} className="flex flex-col gap-3 text-sm">
        {search && (
          <Row
            icon={<FlaskConical aria-hidden className={ICON} />}
            title={searchTitleOf(search)}
            detail={searchDetailOf(search)}
          />
        )}
        {checks.map((check) => (
          <Row
            key={check.checkId}
            icon={<FlaskConical aria-hidden className={ICON} />}
            title={checkTitleOf(check)}
            detail={checkDetailOf(check)}
          />
        ))}
        {patterns.map((pattern) => (
          <Row
            key={pattern.id}
            icon={<CircleDot aria-hidden className={ICON} />}
            title={
              <Link
                to={patternPath(slug, teamId, pattern.id)}
                className="hover:underline"
              >
                {pattern.summary}
              </Link>
            }
            detail={stateOf(pattern)}
          />
        ))}
      </ul>
      {couldNotLoad}
    </>
  );
}
