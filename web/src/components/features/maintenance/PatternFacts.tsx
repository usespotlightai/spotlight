import { Link } from 'react-router';

import { FACT_LABEL, FACT_VALUE, FactRow } from '@/components/shared/FactRow';
import {
  causeOf,
  fixOf,
  foundByOf,
  historyCheckOf,
  type Pattern,
  seenOf,
  stateOf,
} from '@/lib/maintenance';
import { nonEmpty } from '@/lib/non-empty';
import { taskPath } from '@/lib/task';

type PatternFactsProps = {
  slug: string;
  teamId: string;
  pattern: Pattern;
};

export function PatternFacts({ slug, teamId, pattern }: PatternFactsProps) {
  const fixedIn = pattern.route?.taskId ?? null;
  const fix = fixOf(pattern);
  const historyCheck = historyCheckOf(pattern);

  return (
    <dl data-slot="pattern-facts">
      <FactRow wide>
        <dt className={FACT_LABEL}>State</dt>
        <dd className={FACT_VALUE}>
          {fixedIn === null ? (
            stateOf(pattern)
          ) : (
            <Link
              to={taskPath(slug, teamId, fixedIn)}
              className="underline-offset-2 hover:underline"
            >
              {stateOf(pattern)}
            </Link>
          )}
        </dd>
      </FactRow>
      <FactRow wide>
        <dt className={FACT_LABEL}>Seen</dt>
        <dd className={FACT_VALUE}>{seenOf(pattern)}</dd>
      </FactRow>
      <FactRow wide>
        <dt className={FACT_LABEL}>Found by</dt>
        <dd className={FACT_VALUE}>{foundByOf(pattern)}</dd>
      </FactRow>
      <FactRow wide>
        <dt className={FACT_LABEL}>Cause</dt>
        <dd className={FACT_VALUE}>{causeOf(pattern)}</dd>
      </FactRow>
      {nonEmpty(fix) && (
        <FactRow wide>
          <dt className={FACT_LABEL}>Since the fix</dt>
          <dd className={FACT_VALUE}>{fix}</dd>
        </FactRow>
      )}
      {nonEmpty(historyCheck) && (
        <FactRow wide>
          <dt className={FACT_LABEL}>History check</dt>
          <dd className={FACT_VALUE}>{historyCheck}</dd>
        </FactRow>
      )}
    </dl>
  );
}
