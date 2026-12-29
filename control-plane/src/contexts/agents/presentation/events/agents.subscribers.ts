import type { DeleteAgents } from '@agents/application/services/delete-agents.service';
import type { SettleHarnesses } from '@agents/application/services/settle-harnesses.service';
import {
  HOST_BECAME_READY,
  type HostBecameReadyIntegrationEvent,
} from '@shared-kernel/application/integration-events/host-became-ready.integration-event';
import {
  TEAM_DELETED,
  type TeamDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/team-deleted.integration-event';
import {
  WORKSPACE_DELETED,
  type WorkspaceDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/workspace-deleted.integration-event';
import {
  type DomainEventSubscriber,
  subscribing,
} from '@shared-kernel/application/ports/domain-event-subscriber.port';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// Each saves several agents, one transaction for each, and does nothing to those that an earlier try has saved.
export const agentsSubscribers = (
  harnesses: SettleHarnesses,
  deleting: DeleteAgents,
): readonly DomainEventSubscriber[] => [
  subscribing<HostBecameReadyIntegrationEvent>(
    'agents.settle-harness-of-waiting-agents',
    [HOST_BECAME_READY],
    (event) => harnesses.settleIn(WorkspaceId.of(event.workspaceId)),
    { callsOut: true },
  ),
  subscribing<TeamDeletedIntegrationEvent>(
    'agents.delete-agents-of-deleted-team',
    [TEAM_DELETED],
    (event) => deleting.ofTeam(TeamId.of(event.teamId)),
    { callsOut: true },
  ),
  subscribing<WorkspaceDeletedIntegrationEvent>(
    'agents.delete-agents-of-deleted-workspace',
    [WORKSPACE_DELETED],
    (event) => deleting.ofWorkspace(WorkspaceId.of(event.workspaceId)),
    { callsOut: true },
  ),
];
