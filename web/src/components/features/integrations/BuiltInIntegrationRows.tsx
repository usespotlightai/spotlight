import { useState } from 'react';

import { IntegrationAccount } from '@/components/features/integrations/IntegrationAccount';
import { IntegrationFacts } from '@/components/features/integrations/IntegrationFacts';
import { IntegrationLogo } from '@/components/features/integrations/IntegrationLogo';
import { IntegrationRowFrame } from '@/components/features/integrations/IntegrationRowFrame';
import { ConnectDialog } from '@/components/shared/ConnectDialog';
import { FACT_LABEL, FACT_VALUE, FactRow } from '@/components/shared/FactRow';
import { Button } from '@/components/ui/button';
import { useAddBuiltInIntegration } from '@/hooks/api/useAddBuiltInIntegration';
import type { BuiltInIntegrationResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';

type BuiltInIntegrationRowsProps = {
  teamId: string;
  integrations: readonly BuiltInIntegrationResponseDto[];
};

/** The integrations a team can still add. Connecting one adds it first. */
export function BuiltInIntegrationRows({
  teamId,
  integrations,
}: BuiltInIntegrationRowsProps) {
  const add = useAddBuiltInIntegration(teamId);
  // Once it is added, its row here is gone, so the dialog cannot be in it.
  const [connecting, setConnecting] =
    useState<BuiltInIntegrationResponseDto | null>(null);
  const [open, setOpen] = useState(false);

  const connect = (integration: BuiltInIntegrationResponseDto) =>
    add.mutate(integration.integration, {
      onSuccess: () => {
        setConnecting(integration);
        setOpen(true);
      },
    });

  return (
    <>
      {integrations
        .filter((each) => !each.added)
        .map((each) => (
          <IntegrationRowFrame
            key={each.integration}
            slot="built-in-integration"
            logo={<IntegrationLogo logo={null} name={each.name} />}
            name={each.name}
            summary={t('integrations.builtInIntegrationRows.purpose')}
            need={
              <Button
                data-need="built-in"
                variant="outline"
                disabled={add.isPending}
                onClick={() => connect(each)}
              >
                {t('integrations.builtInIntegrationRows.connect', {
                  name: each.name,
                })}
              </Button>
            }
          >
            <IntegrationFacts>
              <FactRow>
                <dt className={FACT_LABEL}>
                  {t('integrations.integrationDetails.teamAccount')}
                </dt>
                <dd className={FACT_VALUE}>
                  <IntegrationAccount
                    linkedAccount={null}
                    connected={false}
                    purpose={t('integrations.integration.teamAccountPurpose')}
                    action={
                      <Button
                        variant="outline"
                        disabled={add.isPending}
                        onClick={() => connect(each)}
                      >
                        {t('integrations.builtInIntegrationRows.connect', {
                          name: each.name,
                        })}
                      </Button>
                    }
                  />
                </dd>
              </FactRow>
            </IntegrationFacts>
          </IntegrationRowFrame>
        ))}

      {connecting && (
        <ConnectDialog
          teamId={teamId}
          integration={connecting.integration}
          name={connecting.name}
          open={open}
          onOpenChange={setOpen}
        />
      )}
    </>
  );
}
