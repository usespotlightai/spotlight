import { IntegrationAccount } from '@/components/features/integrations/IntegrationAccount';
import { IntegrationFacts } from '@/components/features/integrations/IntegrationFacts';
import { IntegrationPeople } from '@/components/features/integrations/IntegrationPeople';
import { TeamAccountControls } from '@/components/features/integrations/TeamAccountControls';
import { YourAccountControls } from '@/components/features/integrations/YourAccountControls';
import { YourToolRules } from '@/components/features/integrations/YourToolRules';
import { FACT_LABEL, FACT_VALUE, FactRow } from '@/components/shared/FactRow';
import { formatReadProblem, formatToolsRead } from '@/lib/api-spec';
import { t } from '@/lib/i18n';
import {
  actsAsEachPerson,
  type Integration,
  type ConnectedPerson,
  type MyConnection,
  formatConnectionProblem,
  formatTeamNewHosts,
  formatYourNewHosts,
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
  people: readonly ConnectedPerson[] | null;
};

export function IntegrationDetails({
  integration,
  teamId,
  admin,
  mine,
  people,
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
              waits={formatTeamNewHosts(integration, admin)}
              purpose={teamAccountPurpose(integration)}
              action={
                admin && (
                  <TeamAccountControls
                    integration={integration}
                    teamId={teamId}
                  />
                )
              }
            />
          </dd>
        </FactRow>
      )}

      {!usesTeamAccount(integration) && !actsAsEachPerson(integration) && (
        <FactRow>
          <dt className={FACT_LABEL}>
            {t('integrations.integrationDetails.account')}
          </dt>
          <dd className={FACT_VALUE}>
            {t('integrations.integrationDetails.accountNotNeeded')}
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
              waits={formatYourNewHosts(integration, mine)}
              purpose={t('integrations.integrationDetails.yourAccountPurpose')}
              action={
                <YourAccountControls
                  integration={integration}
                  teamId={teamId}
                  mine={mine}
                />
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

      {people && (
        <FactRow>
          <dt className={FACT_LABEL}>
            {t('integrations.integrationDetails.people')}
          </dt>
          <dd className={FACT_VALUE}>
            <IntegrationPeople people={people} />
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
