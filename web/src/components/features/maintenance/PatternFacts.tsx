import { Link } from 'react-router';

import { FixProofList } from '@/components/features/maintenance/FixProofList';
import { PatternSearchProgress } from '@/components/features/maintenance/PatternSearchProgress';
import { PullRequestLink } from '@/components/features/maintenance/PullRequestLink';
import { MemoryPullRequestPill } from '@/components/features/memory/MemoryPullRequestPill';
import { FACT_LABEL, FACT_VALUE, FactRow } from '@/components/shared/FactRow';
import {
  changeVerdictOf,
  fixOf,
  fixPathOf,
  fixProofsOf,
  historyCheckOf,
  type Pattern,
  searchProposalOf,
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

// Where the pattern is: a proposed search or memory change links its pull request on GitHub, a fix in Spotlight links to its task.
function PatternState({
  pattern,
  fixedIn,
}: {
  pattern: Pattern;
  fixedIn: string | null;
}) {
  const proposal = searchProposalOf(pattern);

  if (proposal !== null) {
    return (
      <>
        {proposal.lead} <PullRequestLink href={proposal.pullRequest} />
        {proposal.tail}
      </>
    );
  }

  const memoryChange =
    pattern.route?.kind === 'memory-change' ? pattern.route.pullRequest : null;

  if (memoryChange !== null) {
    return (
      <span className="inline-flex flex-wrap items-center gap-2">
        {stateOf(pattern)}
        <MemoryPullRequestPill pullRequest={memoryChange} />
      </span>
    );
  }

  return fixedIn === null ? (
    stateOf(pattern)
  ) : (
    <Link to={fixedIn} className="underline-offset-2 hover:underline">
      {stateOf(pattern)}
    </Link>
  );
}

export function PatternFacts({ slug, teamId, pattern }: PatternFactsProps) {
  const fixedIn = fixPathOf(slug, teamId, pattern);
  const fix = fixOf(pattern);
  const historyCheck = historyCheckOf(pattern);
  const changeVerdict = changeVerdictOf(pattern);
  const proofs = fixProofsOf(pattern);
  const searched =
    pattern.state === 'fixing' &&
    pattern.route?.kind === 'search' &&
    pattern.outsideChange === null;

  return (
    <dl data-slot="pattern-facts">
      {!waitsForTeam(pattern) && (
        <FactRow wide>
          <dt className={FACT_LABEL}>State</dt>
          <dd className={FACT_VALUE}>
            <PatternState pattern={pattern} fixedIn={fixedIn} />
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
