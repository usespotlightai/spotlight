import { UsageExampleRun } from '@/components/features/maintenance/UsageExampleRun';
import { UsageFindingText } from '@/components/features/maintenance/UsageFindingText';
import { FACT_LABEL, FACT_VALUE, FactRow } from '@/components/shared/FactRow';
import { t } from '@/lib/i18n';
import type { UsageFinding } from '@/lib/maintenance';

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
  const { prose } = finding;

  if (prose !== null) {
    return (
      <UsageFindingText
        slug={slug}
        teamId={teamId}
        finding={{ ...finding, prose }}
      />
    );
  }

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
            {t('maintenance.usageFindingDetails.proposedChange')}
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
          {t('maintenance.usageFindingDetails.whatTheRunsShow')}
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
            {t('maintenance.usageFindingDetails.exampleRuns')}
          </h2>
          <ul className="flex flex-col divide-y divide-border">
            {finding.examples.map((example) => (
              <UsageExampleRun
                key={example.runId}
                slug={slug}
                teamId={teamId}
                example={example}
              />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
