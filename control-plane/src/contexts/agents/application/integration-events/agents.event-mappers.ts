import type { AgentAdopted } from '@agents/domain/events/agent-adopted.event';
import type { AgentChanged } from '@agents/domain/events/agent-changed.event';
import type { AgentCreated } from '@agents/domain/events/agent-created.event';
import type { AgentDeleted } from '@agents/domain/events/agent-deleted.event';
import type { AgentResumed } from '@agents/domain/events/agent-resumed.event';
import type { CeilingLifted } from '@agents/domain/events/ceiling-lifted.event';
import type { CeilingReached } from '@agents/domain/events/ceiling-reached.event';
import type { RestBegan } from '@agents/domain/events/rest-began.event';
import type { RestEnded } from '@agents/domain/events/rest-ended.event';
import type { RoutineCancelled } from '@agents/domain/events/routine-cancelled.event';
import type { RoutineIdle } from '@agents/domain/events/routine-idle.event';
import type { RoutinePaused } from '@agents/domain/events/routine-paused.event';
import type { WakeUpAdmitted } from '@agents/domain/events/wake-up-admitted.event';
import type { WakeUpCancelled } from '@agents/domain/events/wake-up-cancelled.event';
import type { WakeUpLapsed } from '@agents/domain/events/wake-up-lapsed.event';
import type { WakeUpRefused } from '@agents/domain/events/wake-up-refused.event';
import type { WokenAgent } from '@agents/domain/events/wake-up-requested.event';
import type { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import type { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import {
  AGENT_ACTIVE_AGAIN,
  type AgentActiveAgainIntegrationEvent,
} from '@shared-kernel/application/integration-events/agent-active-again.integration-event';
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
  AGENT_REST_BEGAN,
  type AgentRestBeganIntegrationEvent,
} from '@shared-kernel/application/integration-events/agent-rest-began.integration-event';
import {
  AGENT_REST_ENDED,
  type AgentRestEndedIntegrationEvent,
} from '@shared-kernel/application/integration-events/agent-rest-ended.integration-event';
import {
  CEILING_REACHED,
  type CeilingReachedIntegrationEvent,
} from '@shared-kernel/application/integration-events/ceiling-reached.integration-event';
import {
  ROUTINE_CANCELLED,
  type RoutineCancelledIntegrationEvent,
} from '@shared-kernel/application/integration-events/routine-cancelled.integration-event';
import {
  ROUTINE_IDLE,
  type RoutineIdleIntegrationEvent,
} from '@shared-kernel/application/integration-events/routine-idle.integration-event';
import {
  ROUTINE_PAUSED,
  type RoutinePausedIntegrationEvent,
} from '@shared-kernel/application/integration-events/routine-paused.integration-event';
import {
  WAKE_UP_ADMITTED,
  type WakeUpAdmittedIntegrationEvent,
  type WakeUpPlaceReference,
  type WakeUpCause as WakeUpCausePublished,
} from '@shared-kernel/application/integration-events/wake-up-admitted.integration-event';
import {
  WAKE_UP_CANCELLED,
  type WakeUpCancelledIntegrationEvent,
} from '@shared-kernel/application/integration-events/wake-up-cancelled.integration-event';
import {
  WAKE_UP_LAPSED,
  type WakeUpLapsedIntegrationEvent,
} from '@shared-kernel/application/integration-events/wake-up-lapsed.integration-event';
import {
  WAKE_UP_REFUSED,
  type WakeUpRefusedIntegrationEvent,
} from '@shared-kernel/application/integration-events/wake-up-refused.integration-event';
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

const ofAgent = (agent: WokenAgent) => ({
  agentId: agent.id.value,
  workspaceId: agent.workspaceId.value,
  teamId: agent.teamId.value,
});

const placeOf = ({ kind, reference }: WakeUpPlace): WakeUpPlaceReference => ({
  kind,
  reference,
});

const causeOf = ({
  kind,
  key,
  subject,
  instruction,
  late,
  happened,
}: WakeUpCause): WakeUpCausePublished => ({
  kind,
  key,
  subject,
  instruction,
  late,
  happened,
});

const aboutWakeUp = (
  event: WakeUpAdmitted | WakeUpRefused | WakeUpLapsed | WakeUpCancelled,
) => ({
  wakeUpId: event.wakeUpId.value,
  ...ofAgent(event.agent),
  place: placeOf(event.place),
  causes: event.causes.map(causeOf),
});

const aboutRoutine = (
  event: RoutineCancelled | RoutineIdle | RoutinePaused,
) => ({
  routineId: event.routineId.value,
  ...ofAgent(event.agent),
  place: placeOf(event.place),
  title: event.title,
});

const activeAgain = (
  event: AgentResumed | CeilingLifted,
): AgentActiveAgainIntegrationEvent => ({
  kind: AGENT_ACTIVE_AGAIN,
  agentId: event.agentId.value,
  workspaceId: event.workspaceId.value,
  teamId: event.teamId.value,
  stoppedAt: event.stoppedAt?.toISOString() ?? null,
  at: event.at.toISOString(),
});

const nearOrAt = (event: CeilingReached | RestBegan) => ({
  agentId: event.agentId.value,
  workspaceId: event.workspaceId.value,
  teamId: event.teamId.value,
  name: event.name,
  month: event.month.value,
  ceiling: event.ceiling,
  managedBy: event.managedBy,
});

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
  mapping<AgentResumed>('agent.resumed', activeAgain),
  mapping<CeilingLifted>('agent-spend.ceiling-lifted', activeAgain),
  mapping<CeilingReached>(
    'agent-spend.ceiling-reached',
    (event): CeilingReachedIntegrationEvent => ({
      kind: CEILING_REACHED,
      ...nearOrAt(event),
    }),
  ),
  mapping<RestBegan>(
    'agent-spend.rest-began',
    (event): AgentRestBeganIntegrationEvent => ({
      kind: AGENT_REST_BEGAN,
      ...nearOrAt(event),
      at: event.at.toISOString(),
    }),
  ),
  mapping<RestEnded>(
    'agent-spend.rest-ended',
    (event): AgentRestEndedIntegrationEvent => ({
      kind: AGENT_REST_ENDED,
      agentId: event.agentId.value,
      workspaceId: event.workspaceId.value,
      teamId: event.teamId.value,
      stoppedAt: event.stoppedAt?.toISOString() ?? null,
      at: event.at.toISOString(),
    }),
  ),
  mapping<WakeUpAdmitted>(
    'wake-up.admitted',
    (event): WakeUpAdmittedIntegrationEvent => ({
      kind: WAKE_UP_ADMITTED,
      ...aboutWakeUp(event),
      trust: event.place.trust,
    }),
  ),
  mapping<WakeUpRefused>(
    'wake-up.refused',
    (event): WakeUpRefusedIntegrationEvent => ({
      kind: WAKE_UP_REFUSED,
      ...aboutWakeUp(event),
      because: event.because,
    }),
  ),
  mapping<WakeUpLapsed>(
    'wake-up.lapsed',
    (event): WakeUpLapsedIntegrationEvent => ({
      kind: WAKE_UP_LAPSED,
      ...aboutWakeUp(event),
    }),
  ),
  mapping<WakeUpCancelled>(
    'wake-up.cancelled',
    (event): WakeUpCancelledIntegrationEvent => ({
      kind: WAKE_UP_CANCELLED,
      ...aboutWakeUp(event),
    }),
  ),
  mapping<RoutinePaused>(
    'routine.paused',
    (event): RoutinePausedIntegrationEvent => ({
      kind: ROUTINE_PAUSED,
      ...aboutRoutine(event),
    }),
  ),
  mapping<RoutineIdle>(
    'routine.idle',
    (event): RoutineIdleIntegrationEvent => ({
      kind: ROUTINE_IDLE,
      ...aboutRoutine(event),
    }),
  ),
  mapping<RoutineCancelled>(
    'routine.cancelled',
    (event): RoutineCancelledIntegrationEvent => ({
      kind: ROUTINE_CANCELLED,
      ...aboutRoutine(event),
      by: { kind: event.by.kind, id: event.by.id },
    }),
  ),
];
