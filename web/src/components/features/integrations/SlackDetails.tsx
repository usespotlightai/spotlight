import { IntegrationAccount } from '@/components/features/integrations/IntegrationAccount';
import { IntegrationFacts } from '@/components/features/integrations/IntegrationFacts';
import {
  SlackAgent,
  type AgentInSlack,
} from '@/components/features/integrations/SlackAgent';
import { SlackNeed } from '@/components/features/integrations/SlackNeed';
import { ConfirmPopover } from '@/components/shared/ConfirmPopover';
import { FACT_LABEL, FACT_VALUE, FactRow } from '@/components/shared/FactRow';
import { useDisconnectSlack } from '@/hooks/api/useDisconnectSlack';
import type { SlackConnectionResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';

type SlackDetailsProps = {
  slug: string;
  teamId: string;
  slack: SlackConnectionResponseDto;
  agents: readonly AgentInSlack[];
  admin: boolean;
};

export function SlackDetails({
  slug,
  teamId,
  slack,
  agents,
  admin,
}: SlackDetailsProps) {
  const disconnect = useDisconnectSlack(slug);
  const connected = slack.status === 'connected';

  return (
    <IntegrationFacts>
      <FactRow>
        <dt className={FACT_LABEL}>
          {t('integrations.slackDetails.workspace')}
        </dt>
        <dd className={FACT_VALUE}>
          <IntegrationAccount
            linkedAccount={slack.account}
            connected={connected}
            purpose={t('integrations.slackDetails.purpose')}
            action={
              connected ? (
                admin && (
                  <ConfirmPopover
                    label={t('integrations.slackDetails.disconnect')}
                    pendingLabel={t('integrations.slackRow.disconnecting')}
                    pending={disconnect.isPending}
                    title={t('integrations.slackDetails.disconnectTitle')}
                    body={t('integrations.slackDetails.disconnectDescription')}
                    confirmLabel={t('integrations.slackDetails.disconnect')}
                    onConfirm={() => disconnect.mutate()}
                    failure={null}
                  />
                )
              ) : (
                <SlackNeed
                  slug={slug}
                  teamId={teamId}
                  slack={slack}
                  admin={admin}
                />
              )
            }
          />
        </dd>
      </FactRow>

      {connected && agents.length > 0 && (
        <FactRow>
          <dt className={FACT_LABEL}>
            {t('integrations.slackDetails.agents')}
          </dt>
          <dd className={FACT_VALUE}>
            <ul className="flex flex-col gap-2">
              {agents.map((each) => (
                <SlackAgent
                  key={each.agent.id}
                  slug={slug}
                  teamId={teamId}
                  inSlack={each}
                  admin={admin}
                />
              ))}
            </ul>
          </dd>
        </FactRow>
      )}
    </IntegrationFacts>
  );
}
