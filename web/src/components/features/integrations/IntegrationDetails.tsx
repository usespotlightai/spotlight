import { IntegrationAccount } from '@/components/features/integrations/IntegrationAccount';
import { IntegrationFacts } from '@/components/features/integrations/IntegrationFacts';
import { IntegrationPeople } from '@/components/features/integrations/IntegrationPeople';
import { TeamAccountActions } from '@/components/features/integrations/TeamAccountActions';
import { TeamAccountButton } from '@/components/features/integrations/TeamAccountButton';
import { YourAccountActions } from '@/components/features/integrations/YourAccountActions';
import { YourAccountButton } from '@/components/features/integrations/YourAccountButton';
import { YourToolRules } from '@/components/features/integrations/YourToolRules';
import { FACT_LABEL, FACT_VALUE, FactRow } from '@/components/shared/FactRow';
import { formatReadProblem, formatToolsRead } from '@/lib/api-spec';
import { t } from '@/lib/i18n';
import {
  actsAsEachPerson,
  type Integration,
  type Joined,
  type MyConnection,
  formatConnectionProblem,
  teamAccountPurpose,
  usesTeamAccount,
} from '@/lib/integration';
import { nonEmpty } from '@/lib/non-empty';
import { cn } from '@/lib/utils';

type IntegrationDetailsProps = {
  integration: Integration;
  teamId: string;
  admin: boolean;
  mine: MyConnection | null;
  joined: Joined | null;
};

export function IntegrationDetails({
  integration,
  teamId,
  admin,
  mine,
  joined,
}: IntegrationDetailsProps) {
  const { spec } = integration;
  const problem = spec ? formatReadProblem(spec) : null;

  return (
    <IntegrationFacts>
      {usesTeamAccount(integration) && (
        <FactRow>
          <dt className={FACT_LABEL}>
            {t('integrations.integrationDetails.teamAccount')}
          </dt>
          <dd className={FACT_VALUE}>
            <IntegrationAccount
              linkedAccount={integration.linkedAccount}
              connected={integration.connectionStatus === 'connected'}
              problem={formatConnectionProblem(integration)}
              purpose={teamAccountPurpose(integration)}
              action={
                admin &&
                (integration.connectionStatus === 'connected' ? (
                  <TeamAccountActions
                    integration={integration}
                    teamId={teamId}
                  />
                ) : (
                  <TeamAccountButton
                    integration={integration}
                    teamId={teamId}
                  />
                ))
              }
            />
          </dd>
        </FactRow>
      )}

      {actsAsEachPerson(integration) && (
        <FactRow>
          <dt className={FACT_LABEL}>
            {t('integrations.integrationDetails.yourAccount')}
          </dt>
          <dd className={FACT_VALUE}>
            <IntegrationAccount
              linkedAccount={mine?.linkedAccount ?? null}
              connected={Boolean(mine)}
              purpose={t('integrations.integrationDetails.itsToolsActAsYou')}
              action={
                mine ? (
                  <YourAccountActions
                    integration={integration}
                    teamId={teamId}
                  />
                ) : (
                  <YourAccountButton
                    integration={integration}
                    teamId={teamId}
                  />
                )
              }
            />
          </dd>
        </FactRow>
      )}

      {mine && mine.tools.length > 0 && (
        <FactRow>
          <dt className={FACT_LABEL}>
            {t('integrations.integrationDetails.yourToolRules')}
          </dt>
          <dd className={FACT_VALUE}>
            <YourToolRules
              teamId={teamId}
              integration={integration.integration}
              tools={mine.tools}
            />
          </dd>
        </FactRow>
      )}

      {joined && (
        <FactRow>
          <dt className={FACT_LABEL}>
            {t('integrations.integrationDetails.people')}
          </dt>
          <dd className={FACT_VALUE}>
            <IntegrationPeople joined={joined} />
          </dd>
        </FactRow>
      )}

      {spec && (
        <FactRow>
          <dt className={FACT_LABEL}>
            {t('integrations.integrationDetails.tools')}
          </dt>
          <dd
            className={cn(FACT_VALUE, nonEmpty(problem) && 'text-destructive')}
          >
            {problem ?? formatToolsRead(spec)}
          </dd>
        </FactRow>
      )}

      <FactRow>
        <dt className={FACT_LABEL}>
          {t('integrations.integrationDetails.definedIn')}
        </dt>
        <dd className={FACT_VALUE}>{integration.path}</dd>
      </FactRow>
    </IntegrationFacts>
  );
}
