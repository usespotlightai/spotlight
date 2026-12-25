import type { WorkspaceReaderPort } from '@identity/application/ports/workspace-reader.port';
import type { DeliveryAddress } from '@integrations/application/commands/accept-delivery.command';
import type { DeliveryAddressee } from '@integrations/domain/aggregates/inbound-delivery.aggregate';

/** The team that a delivery is for: null for one to no team in particular, undefined where nobody knows the team. */
export const addresseeOf = async (
  workspaces: WorkspaceReaderPort,
  address: DeliveryAddress | null,
): Promise<DeliveryAddressee | null | undefined> => {
  if (!address) {
    return null;
  }

  const team = await workspaces.identifyTeam(address.slug, address.teamKey);

  return team
    ? {
        workspaceId: team.workspaceId,
        teamId: team.teamId,
        teamKey: address.teamKey,
      }
    : undefined;
};
