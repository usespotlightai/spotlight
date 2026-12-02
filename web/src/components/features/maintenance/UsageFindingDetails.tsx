import { Link } from 'react-router';

import { FACT_LABEL, FACT_VALUE, FactRow } from '@/components/shared/FactRow';
import { exampleRunAt, type UsageFinding } from '@/lib/maintenance';
import { plainPreview } from '@/lib/plain-preview';
import { runPath } from '@/lib/run';

type UsageFindingDetailsProps = {
  slug: string;
  teamId: string;
  finding: UsageFinding;
};

export function UsageFindingDetails({
  slug,
  teamId,
  finding,
}: UsageFindingDetailsProps) {
  return (
    <>
      {finding.proposal !== null && (
        <section
          aria-labelledby="pattern-proposal"
          className="flex flex-col gap-1"
        >
          <h2
            id="pattern-proposal"
            className="font-medium text-foreground text-sm"
          >
            Proposed change
          </h2>
          <p
            data-slot="usage-proposal"
            className="text-foreground text-sm leading-6"
          >
            {finding.proposal}
          </p>
        </section>
      )}
      <section
        aria-labelledby="pattern-finding"
        className="flex flex-col gap-1"
      >
        <h2
          id="pattern-finding"
          className="font-medium text-foreground text-sm"
        >
          What the runs show
        </h2>
        <dl data-slot="usage-finding">
          {finding.facts.map((fact) => (
            <FactRow key={fact.label} wide>
              <dt className={FACT_LABEL}>{fact.label}</dt>
              <dd className={FACT_VALUE}>{fact.value}</dd>
            </FactRow>
          ))}
        </dl>
      </section>
      {finding.examples.length > 0 && (
        <section
          aria-labelledby="pattern-examples"
          className="flex flex-col gap-1"
        >
          <h2
            id="pattern-examples"
            className="font-medium text-foreground text-sm"
          >
            Example runs
          </h2>
          <ul className="flex flex-col divide-y divide-border">
            {finding.examples.map((example) => (
              <li
                key={example.runId}
                data-slot="usage-example"
                className="flex flex-wrap gap-x-3 py-2 text-sm leading-6"
              >
                <Link
                  to={runPath(slug, teamId, example.runId)}
                  className="text-foreground underline-offset-2 hover:underline"
                >
                  {`Run on ${exampleRunAt(example.beganAt)}`}
                </Link>
                <span className="text-muted-foreground">
                  {plainPreview(example.note)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
