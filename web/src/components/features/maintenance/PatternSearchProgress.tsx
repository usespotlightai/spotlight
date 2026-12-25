import { FACT_LABEL, FACT_VALUE, FactRow } from '@/components/shared/FactRow';
import { useStationRunningReplays } from '@/hooks/api/useStationRunningReplays';
import { t } from '@/lib/i18n';
import { searchLadderOf, searchProgressOf } from '@/lib/station-open-work';

type PatternSearchProgressProps = {
  teamId: string;
  lineId: string;
  stationId: string;
};

// What the station's running search is doing for the pattern, and what it spent so far.
export function PatternSearchProgress({
  teamId,
  lineId,
  stationId,
}: PatternSearchProgressProps) {
  const search = useStationRunningReplays(teamId, lineId, stationId).data
    ?.search;

  if (!search) {
    return null;
  }

  const ladder = searchLadderOf(search);

  return (
    <>
      <FactRow wide>
        <dt className={FACT_LABEL}>
          {t('maintenance.patternSearchProgress.search')}
        </dt>
        <dd className={FACT_VALUE}>{searchProgressOf(search)}</dd>
      </FactRow>
      {ladder !== null && (
        <FactRow wide>
          <dt className={FACT_LABEL}>
            {t('maintenance.patternSearchProgress.models')}
          </dt>
          <dd className={FACT_VALUE}>{ladder}</dd>
        </FactRow>
      )}
    </>
  );
}
