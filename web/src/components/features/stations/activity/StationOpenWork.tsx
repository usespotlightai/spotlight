import { CircleDot, FlaskConical } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';

import { PlatformPoolOff } from '@/components/features/runs/PlatformPoolOff';
import {
  ATTENTION_ICON,
  AttentionRow,
} from '@/components/features/stations/activity/AttentionRow';
import { StopRunning } from '@/components/features/stations/activity/StopRunning';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { ShowAllToggle } from '@/components/shared/ShowAllToggle';
import { useHarnesses } from '@/hooks/api/useHarnesses';
import { usePlatformPool } from '@/hooks/usePlatformPool';
import { t } from '@/lib/i18n';
import type { LineMaintenance } from '@/lib/maintenance';
import { patternPath, stateOf } from '@/lib/maintenance';
import {
  calibrationDetailOf,
  calibrationTitleOf,
  calibrationWaitOf,
  calibrationWaitsForPoolOf,
  capsOpenWork,
  checkDetailOf,
  checkPlanOf,
  checkTitleOf,
  OPEN_WORK_LABEL,
  type OpenWork,
  openWorkAt,
  searchDetailOf,
  searchPatternOf,
  searchLadderOf,
  searchPlanOf,
  searchTitleOf,
  shownOpenWork,
  type StationRunningReplays,
} from '@/lib/station-open-work';

const ICON = `${ATTENTION_ICON} text-muted-foreground`;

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
  const [stopNote, setStopNote] = useState<string | null>(null);
  const work = openWorkAt(maintenance, running, stationId);
  const stopped =
    stopNote !== null ? (
      <p role="status" className="text-muted-foreground text-xs">
        {stopNote}
      </p>
    ) : null;
  const couldNotLoad = failed ? (
    <CouldNotLoad
      what={t('stations.stationOpenWork.loadErrorSubject')}
      retrying={retrying}
      onRetry={onRetry}
      className="py-2"
    />
  ) : null;

  if (work.length === 0) {
    return (
      <>
        {stopped}
        {couldNotLoad}
      </>
    );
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
              stationId={stationId}
              onStopped={setStopNote}
            />
          ))}
        </ul>
        {stopped}
        {capsOpenWork(work) && (
          <ShowAllToggle
            all={all}
            count={work.length}
            onToggle={() => setAll((open) => !open)}
          />
        )}
      </div>
      {couldNotLoad}
    </>
  );
}

const nonNull = (note: string | null): string[] =>
  note === null ? [] : [note];

const keyOf = (work: OpenWork): string => {
  switch (work.kind) {
    case 'search':
      return work.search.searchId;
    case 'calibration':
      return work.calibration.replayId;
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
  stationId,
  onStopped,
}: {
  work: OpenWork;
  slug: string;
  teamId: string;
  stationId: string;
  onStopped: (note: string | null) => void;
}) {
  const { data: harnesses } = useHarnesses();
  const platformPool = usePlatformPool(slug);

  switch (work.kind) {
    case 'search':
      return (
        <AttentionRow
          icon={<FlaskConical aria-hidden className={ICON} />}
          title={searchTitleOf(work.search)}
          detail={searchDetailOf(work.search)}
          notes={[
            searchPlanOf(work.search),
            ...nonNull(searchLadderOf(work.search)),
            ...nonNull(searchPatternOf(work.search)),
          ]}
          action={
            <StopRunning
              target={{ kind: 'search', teamId, id: work.search.searchId }}
              onStopped={onStopped}
            />
          }
        />
      );
    case 'calibration': {
      const poolWait = platformPool
        ? calibrationWaitsForPoolOf(work.calibration)
        : null;

      return (
        <AttentionRow
          icon={<FlaskConical aria-hidden className={ICON} />}
          title={calibrationTitleOf(work.calibration)}
          detail={calibrationDetailOf(work.calibration)}
          notes={nonNull(
            poolWait ?? calibrationWaitOf(work.calibration, harnesses),
          )}
          links={
            platformPool &&
            poolWait !== null && (
              <span className="text-muted-foreground break-words">
                <PlatformPoolOff slug={slug} platformPool={platformPool} />
              </span>
            )
          }
          action={
            <StopRunning
              target={{
                kind: 'calibration',
                teamId,
                stationId,
                id: work.calibration.replayId,
              }}
              onStopped={onStopped}
            />
          }
        />
      );
    }
    case 'check':
      return (
        <AttentionRow
          icon={<FlaskConical aria-hidden className={ICON} />}
          title={checkTitleOf(work.check)}
          detail={checkDetailOf(work.check)}
          notes={nonNull(checkPlanOf(work.check))}
          action={
            <StopRunning
              target={{ kind: 'check', teamId, id: work.check.checkId }}
              onStopped={onStopped}
            />
          }
        />
      );
    case 'pattern':
      return (
        <AttentionRow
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
