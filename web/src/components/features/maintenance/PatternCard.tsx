import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { DecisionButton } from '@/components/shared/DecisionButton';
import { DecisionCard } from '@/components/shared/DecisionCard';
import { DecisionControls } from '@/components/shared/DecisionControls';
import { DecisionHeader } from '@/components/shared/DecisionHeader';
import { DecisionTitle } from '@/components/shared/DecisionTitle';
import { FACT_LABEL, FACT_VALUE, FactRow } from '@/components/shared/FactRow';
import {
  causeOf,
  type CorrectionPattern,
  correctionPatternPath,
  fileLabelOf,
  type PatternDecision,
  seenOf,
  stateOf,
  statusOf,
  waitsForTeam,
} from '@/lib/maintenance';
import { taskPath } from '@/lib/task';

type PatternCardProps = {
  slug: string;
  teamId: string;
  pattern: CorrectionPattern;
  pending: boolean;
  full: boolean;
  onDecide: (decision: PatternDecision) => void;
  children?: ReactNode;
};

export function PatternCard({
  slug,
  teamId,
  pattern,
  pending,
  full,
  onDecide,
  children,
}: PatternCardProps) {
  const summaryId = `pattern-${pattern.id}-summary`;
  const fixedIn = pattern.route?.taskId ?? null;
  const fileable = pattern.type !== 'codebase' || !full;

  return (
    <DecisionCard data-slot="correction-pattern">
      <DecisionHeader
        title={
          <DecisionTitle status={statusOf(pattern)}>
            <Link
              id={summaryId}
              to={correctionPatternPath(
                slug,
                teamId,
                pattern.lineId,
                pattern.id,
              )}
              className="underline-offset-2 hover:underline"
            >
              {pattern.summary}
            </Link>
          </DecisionTitle>
        }
      />

      <dl>
        <FactRow>
          <dt className={FACT_LABEL}>Seen</dt>
          <dd className={FACT_VALUE}>{seenOf(pattern)}</dd>
        </FactRow>
        <FactRow>
          <dt className={FACT_LABEL}>Cause</dt>
          <dd className={FACT_VALUE}>{causeOf(pattern)}</dd>
        </FactRow>
        <FactRow>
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
        {pattern.historyCheck && (
          <FactRow>
            <dt className={FACT_LABEL}>History check</dt>
            <dd className={FACT_VALUE}>
              {`${pattern.historyCheck.caught} caught, ${pattern.historyCheck.missed} missed, ${pattern.historyCheck.tooWide} too wide`}
            </dd>
          </FactRow>
        )}
      </dl>

      {children}

      {waitsForTeam(pattern) && (
        <>
          {!fileable && (
            <p className="pt-2 text-muted-foreground text-sm">
              Each maintenance slot on this line is taken. Filing opens when a
              maintenance task finishes.
            </p>
          )}
          <DecisionControls>
            <DecisionButton
              disabled={pending}
              onClick={() => onDecide('dismiss')}
              aria-describedby={summaryId}
            >
              Dismiss
            </DecisionButton>
            <DecisionButton
              variant="default"
              disabled={pending || !fileable}
              onClick={() => onDecide('file')}
              aria-describedby={summaryId}
            >
              {fileLabelOf(pattern)}
            </DecisionButton>
          </DecisionControls>
        </>
      )}
    </DecisionCard>
  );
}
