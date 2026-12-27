import { IntegrationRow } from '@/components/features/integrations/IntegrationRow';
import { useMembers } from '@/hooks/api/useMembers';
import type { IntegrationConnectionsResponseDto } from '@/lib/api';
import {
  actsAsEachPerson,
  type Integration,
  joinedOf,
} from '@/lib/integration';

type IntegrationRowsProps = {
  integrations: readonly Integration[];
  teamId: string;
  admin: boolean;
  connections: IntegrationConnectionsResponseDto;
};

export function IntegrationRows({
  integrations,
  teamId,
  admin,
  connections: { mine, people },
}: IntegrationRowsProps) {
  const members = useMembers(people ? teamId : undefined);

  return integrations.map((each) => (
    <IntegrationRow
      key={each.integration}
      integration={each}
      teamId={teamId}
      admin={admin}
      mine={mine.find((one) => one.integration === each.integration) ?? null}
      joined={
        people && members.data && actsAsEachPerson(each)
          ? joinedOf(each.integration, people, members.data)
          : null
      }
    />
  ));
}
