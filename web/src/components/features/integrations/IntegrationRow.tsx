import { IntegrationDetails } from '@/components/features/integrations/IntegrationDetails';
import { IntegrationLogo } from '@/components/features/integrations/IntegrationLogo';
import { IntegrationNeed } from '@/components/features/integrations/IntegrationNeed';
import { IntegrationReadProblem } from '@/components/features/integrations/IntegrationReadProblem';
import { IntegrationRowFrame } from '@/components/features/integrations/IntegrationRowFrame';
import {
  type Integration,
  type ConnectedPerson,
  type MyConnection,
} from '@/lib/integration';

type IntegrationRowProps = {
  integration: Integration;
  teamId: string;
  admin: boolean;
  mine: MyConnection | null;
  people: readonly ConnectedPerson[] | null;
};

export function IntegrationRow({
  integration,
  teamId,
  admin,
  mine,
  people,
}: IntegrationRowProps) {
  return (
    <IntegrationRowFrame
      slot="integration"
      logo={<IntegrationLogo logo={integration.logo} name={integration.name} />}
      name={integration.name}
      mark={
        integration.spec && <IntegrationReadProblem spec={integration.spec} />
      }
      need={
        <IntegrationNeed
          integration={integration}
          teamId={teamId}
          admin={admin}
          mine={mine}
        />
      }
    >
      <IntegrationDetails
        integration={integration}
        teamId={teamId}
        admin={admin}
        mine={mine}
        people={people}
      />
    </IntegrationRowFrame>
  );
}
