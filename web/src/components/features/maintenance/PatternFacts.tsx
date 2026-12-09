import { Link } from 'react-router';

import { FixProofList } from '@/components/features/maintenance/FixProofList';
import { PatternSearchProgress } from '@/components/features/maintenance/PatternSearchProgress';
import { FACT_LABEL, FACT_VALUE, FactRow } from '@/components/shared/FactRow';
import {
  changeVerdictOf,
  fixOf,
  fixPathOf,
  fixProofsOf,
  historyCheckOf,
  type Pattern,
  seenOf,
  stateOf,
  waitsForTeam,
} from '@/lib/maintenance';
import { nonEmpty } from '@/lib/non-empty';

type PatternFactsProps = {
  slug: string;
  teamId: string;
  pattern: Pattern;
};

export function PatternFacts({ slug, teamId, pattern }: PatternFactsProps) {
  const fixedIn = fixPathOf(slug, teamId, pattern);
  const fix = fixOf(pattern);
  const historyCheck = historyCheckOf(pattern);
  const changeVerdict = changeVerdictOf(pattern);
  const proofs = fixProofsOf(pattern);
  const searched =
    pattern.state === 'fixing' && pattern.route?.kind === 'search';

  return (
    <dl data-slot="pattern-facts">
      {!waitsForTeam(pattern) && (
        <FactRow wide>
          <dt className={FACT_LABEL}>State</dt>
          <dd className={FACT_VALUE}>
            {fixedIn === null ? (
              stateOf(pattern)
            ) : (
              <Link to={fixedIn} className="underline-offset-2 hover:underline">
                {stateOf(pattern)}
              </Link>
            )}
          </dd>
        </FactRow>
      )}
      {searched &&
        pattern.stationIds.map((stationId) => (
          <PatternSearchProgress
            key={stationId}
            teamId={teamId}
            lineId={pattern.lineId}
            stationId={stationId}
          />
        ))}
      <FactRow wide>
        <dt className={FACT_LABEL}>Seen</dt>
        <dd className={FACT_VALUE}>{seenOf(pattern)}</dd>
      </FactRow>
      {nonEmpty(fix) && (
        <FactRow wide>
          <dt className={FACT_LABEL}>Since the fix</dt>
          <dd className={FACT_VALUE}>{fix}</dd>
        </FactRow>
      )}
      {nonEmpty(changeVerdict) && (
        <FactRow wide>
          <dt className={FACT_LABEL}>After the merge</dt>
          <dd className={FACT_VALUE}>{changeVerdict}</dd>
        </FactRow>
      )}
      {nonEmpty(historyCheck) && (
        <FactRow wide>
          <dt className={FACT_LABEL}>History check</dt>
          <dd className={FACT_VALUE}>{historyCheck}</dd>
        </FactRow>
      )}
      {proofs.length > 0 && (
        <FactRow wide>
          <dt className={FACT_LABEL}>Removes the cause</dt>
          <dd className={FACT_VALUE}>
            <FixProofList proofs={proofs} detailed />
          </dd>
        </FactRow>
      )}
    </dl>
  );
}
