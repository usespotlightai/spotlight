import type { AgentAdopted } from '@agents/domain/events/agent-adopted.event';
import type { AgentChanged } from '@agents/domain/events/agent-changed.event';
import type { AgentCreated } from '@agents/domain/events/agent-created.event';
import type { AgentDeleted } from '@agents/domain/events/agent-deleted.event';
import {
  type ChangeNoticeMapper,
  changedIn,
  noticing,
} from '@platform/live/change-notices';
import { AGENT_TOPIC } from '@platform/live/live-topics';

export const AGENTS_CHANGE_NOTICES: readonly ChangeNoticeMapper[] = [
  noticing<AgentCreated | AgentChanged | AgentAdopted | AgentDeleted>(
    'agents.agent-changed',
    ['agent.created', 'agent.changed', 'agent.adopted', 'agent.deleted'],
    (event) =>
      changedIn(event.workspaceId.value, AGENT_TOPIC, {
        agentId: event.agentId.value,
      }),
  ),
];
