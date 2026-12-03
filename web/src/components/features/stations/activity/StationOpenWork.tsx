import { CircleDot, FlaskConical } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';

import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { Button } from '@/components/ui/button';
import type { LineMaintenance } from '@/lib/maintenance';
import { patternPath, stateOf } from '@/lib/maintenance';
import {
  capsOpenWork,
  checkDetailOf,
  checkTitleOf,
  OPEN_WORK_LABEL,
  type OpenWork,
  openWorkAt,
  searchDetailOf,
  searchTitleOf,
  shownOpenWork,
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
  const [all, setAll] = useState(false);
  const work = openWorkAt(maintenance, running, stationId);
  const couldNotLoad = failed ? (
    <CouldNotLoad
      what="The station’s patterns and tests"
      retrying={retrying}
      onRetry={onRetry}
      className="py-2"
    />
  ) : null;

  if (work.length === 0) {
    return couldNotLoad;
  }

  return (
    <>
      <div className="flex flex-col gap-2">
        <ul
          aria-label={OPEN_WORK_LABEL}
          className="flex flex-col gap-3 text-sm"
        >
          {shownOpenWork(work, all).map((each) => (
            <OpenWorkRow
              key={keyOf(each)}
              work={each}
              slug={slug}
              teamId={teamId}
            />
          ))}
        </ul>
        {capsOpenWork(work) && (
          <Button
            variant="ghost"
            className="-ml-2.5 self-start text-muted-foreground"
            onClick={() => setAll((open) => !open)}
          >
            {all ? 'Show fewer' : `Show all ${work.length}`}
          </Button>
        )}
      </div>
      {couldNotLoad}
    </>
  );
}

const keyOf = (work: OpenWork): string => {
  switch (work.kind) {
    case 'search':
      return work.search.searchId;
    case 'check':
      return work.check.checkId;
    case 'pattern':
      return work.pattern.id;
  }
};

function OpenWorkRow({
  work,
  slug,
  teamId,
}: {
  work: OpenWork;
  slug: string;
  teamId: string;
}) {
  switch (work.kind) {
    case 'search':
      return (
        <Row
          icon={<FlaskConical aria-hidden className={ICON} />}
          title={searchTitleOf(work.search)}
          detail={searchDetailOf(work.search)}
        />
      );
    case 'check':
      return (
        <Row
          icon={<FlaskConical aria-hidden className={ICON} />}
          title={checkTitleOf(work.check)}
          detail={checkDetailOf(work.check)}
        />
      );
    case 'pattern':
      return (
        <Row
          icon={<CircleDot aria-hidden className={ICON} />}
          title={
            <Link
              to={patternPath(slug, teamId, work.pattern.id)}
              className="hover:underline"
            >
              {work.pattern.summary}
            </Link>
          }
          detail={stateOf(work.pattern)}
        />
      );
  }
}
