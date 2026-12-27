import type { AgentAdopted } from '@agents/domain/events/agent-adopted.event';
import type { AgentChanged } from '@agents/domain/events/agent-changed.event';
import type { AgentCreated } from '@agents/domain/events/agent-created.event';
import type { AgentDeleted } from '@agents/domain/events/agent-deleted.event';
import {
  AGENT_CHANGED,
  type AgentChangedIntegrationEvent,
} from '@shared-kernel/application/integration-events/agent-changed.integration-event';
import {
  AGENT_CREATED,
  type AgentCreatedIntegrationEvent,
} from '@shared-kernel/application/integration-events/agent-created.integration-event';
import {
  AGENT_DELETED,
  type AgentDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/agent-deleted.integration-event';
import {
  type IntegrationEventMapper,
  mapping,
} from '@shared-kernel/application/ports/integration-event-mapper.port';

const about = (
  event: AgentCreated | AgentChanged | AgentAdopted | AgentDeleted,
) => ({
  agentId: event.agentId.value,
  workspaceId: event.workspaceId.value,
  teamId: event.teamId.value,
  name: event.name.value,
  at: event.at.toISOString(),
});

const changed = (
  event: AgentChanged | AgentAdopted,
): AgentChangedIntegrationEvent => ({ kind: AGENT_CHANGED, ...about(event) });

export const AGENTS_EVENT_MAPPERS: readonly IntegrationEventMapper[] = [
  mapping<AgentCreated>(
    'agent.created',
    (event): AgentCreatedIntegrationEvent => ({
      kind: AGENT_CREATED,
      ...about(event),
    }),
  ),
  mapping<AgentChanged>('agent.changed', changed),
  mapping<AgentAdopted>('agent.adopted', changed),
  mapping<AgentDeleted>(
    'agent.deleted',
    (event): AgentDeletedIntegrationEvent => ({
      kind: AGENT_DELETED,
      ...about(event),
    }),
  ),
];
