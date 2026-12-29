import type { AgentAdopted } from '@agents/domain/events/agent-adopted.event';
import type { AgentChanged } from '@agents/domain/events/agent-changed.event';
import type { AgentCreated } from '@agents/domain/events/agent-created.event';
import type { AgentDeleted } from '@agents/domain/events/agent-deleted.event';
import type { CeilingLifted } from '@agents/domain/events/ceiling-lifted.event';
import type { CeilingReached } from '@agents/domain/events/ceiling-reached.event';
import type { ChargeSettled } from '@agents/domain/events/charge-settled.event';
import type { NotebookRevised } from '@agents/domain/events/notebook-revised.event';
import type { RestBegan } from '@agents/domain/events/rest-began.event';
import type { RestEnded } from '@agents/domain/events/rest-ended.event';
import type { RoutineCameDue } from '@agents/domain/events/routine-came-due.event';
import type { RoutineCancelled } from '@agents/domain/events/routine-cancelled.event';
import type { RoutineChanged } from '@agents/domain/events/routine-changed.event';
import type { RoutinePaused } from '@agents/domain/events/routine-paused.event';
import type { WakeUpAdmitted } from '@agents/domain/events/wake-up-admitted.event';
import type { WakeUpCancelled } from '@agents/domain/events/wake-up-cancelled.event';
import type { WakeUpEnded } from '@agents/domain/events/wake-up-ended.event';
import type { WakeUpLapsed } from '@agents/domain/events/wake-up-lapsed.event';
import type { WakeUpRefused } from '@agents/domain/events/wake-up-refused.event';
import type { WakeUpRequested } from '@agents/domain/events/wake-up-requested.event';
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
  noticing<
    | NotebookRevised
    | CeilingReached
    | CeilingLifted
    | RestBegan
    | RestEnded
    | ChargeSettled
  >(
    'agents.own-work-changed',
    [
      'notebook.revised',
      'agent-spend.ceiling-reached',
      'agent-spend.ceiling-lifted',
      'agent-spend.rest-began',
      'agent-spend.rest-ended',
      'agent-spend.charge-settled',
    ],
    (event) =>
      changedIn(event.workspaceId.value, AGENT_TOPIC, {
        agentId: event.agentId.value,
      }),
  ),
  noticing<
    | RoutineChanged
    | RoutinePaused
    | RoutineCancelled
    | RoutineCameDue
    | WakeUpRequested
    | WakeUpAdmitted
    | WakeUpRefused
    | WakeUpEnded
    | WakeUpLapsed
    | WakeUpCancelled
  >(
    'agents.plans-changed',
    [
      'routine.changed',
      'routine.paused',
      'routine.cancelled',
      'routine.came-due',
      'wake-up.requested',
      'wake-up.admitted',
      'wake-up.refused',
      'wake-up.ended',
      'wake-up.lapsed',
      'wake-up.cancelled',
    ],
    ({ agent }) =>
      changedIn(agent.workspaceId.value, AGENT_TOPIC, {
        agentId: agent.id.value,
      }),
  ),
];
