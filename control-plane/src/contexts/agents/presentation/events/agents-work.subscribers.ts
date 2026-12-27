import type { AdmitWakeUps } from '@agents/application/services/admit-wake-ups.service';
import type { AgentCeiling } from '@agents/application/services/agent-ceiling.service';
import type { DeclaredRoutines } from '@agents/application/services/declared-routines.service';
import type { RoutineTurns } from '@agents/application/services/routine-turns.service';
import type { RunCharges } from '@agents/application/services/run-charges.service';
import type { AgentAdopted } from '@agents/domain/events/agent-adopted.event';
import type { AgentChanged } from '@agents/domain/events/agent-changed.event';
import type { AgentCreated } from '@agents/domain/events/agent-created.event';
import type { AgentDeleted } from '@agents/domain/events/agent-deleted.event';
import type { ChargeSettled } from '@agents/domain/events/charge-settled.event';
import type { RoutineCameDue } from '@agents/domain/events/routine-came-due.event';
import type { WakeUpCancelled } from '@agents/domain/events/wake-up-cancelled.event';
import type { WakeUpEnded } from '@agents/domain/events/wake-up-ended.event';
import type { WakeUpLapsed } from '@agents/domain/events/wake-up-lapsed.event';
import type { WakeUpRefused } from '@agents/domain/events/wake-up-refused.event';
import type { WakeUpRequested } from '@agents/domain/events/wake-up-requested.event';
import type { AgentSpendRepository } from '@agents/domain/repositories/agent-spend.repository';
import type { NotebookRepository } from '@agents/domain/repositories/notebook.repository';
import type { RoutineRepository } from '@agents/domain/repositories/routine.repository';
import type { WakeUpRepository } from '@agents/domain/repositories/wake-up.repository';
import { RunPrice } from '@agents/domain/value-objects/run-price.vo';
import {
  RUN_USAGE_RECORDED,
  type RunUsageRecordedIntegrationEvent,
} from '@shared-kernel/application/integration-events/run-usage-recorded.integration-event';
import {
  type DomainEventSubscriber,
  subscribing,
} from '@shared-kernel/application/ports/domain-event-subscriber.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

type WakeUpClosed =
  | WakeUpEnded
  | WakeUpLapsed
  | WakeUpRefused
  | WakeUpCancelled;

const CLOSED = [
  'wake-up.ended',
  'wake-up.lapsed',
  'wake-up.refused',
  'wake-up.cancelled',
];

const priceOf = ({ usage }: RunUsageRecordedIntegrationEvent): RunPrice => {
  if (!usage.known) {
    return RunPrice.unknown;
  }

  const { harnessCost: amount, harnessCurrency: currency, metered } = usage;

  return RunPrice.of(
    amount !== null && currency !== null ? { amount, currency } : null,
    metered,
  );
};

// Those that save several aggregates, one transaction for each, set callsOut and can run again.
export const agentsWorkSubscribers = (
  admitting: AdmitWakeUps,
  ceiling: AgentCeiling,
  charges: RunCharges,
  declared: DeclaredRoutines,
  turns: RoutineTurns,
  stored: {
    readonly notebooks: NotebookRepository;
    readonly routines: RoutineRepository;
    readonly spends: AgentSpendRepository;
    readonly wakeUps: WakeUpRepository;
  },
): readonly DomainEventSubscriber[] => [
  subscribing<WakeUpRequested | WakeUpClosed>(
    'agents.admit-next-wake-up',
    ['wake-up.requested', ...CLOSED],
    (event) => admitting.next(event.agent.id),
    { callsOut: true },
  ),
  subscribing<ChargeSettled>(
    'agents.admit-wake-up-with-new-room',
    ['agent-spend.charge-settled'],
    (event) => admitting.next(event.agentId),
    { callsOut: true },
  ),
  subscribing<WakeUpClosed>(
    'agents.release-reservation-of-closed-wake-up',
    CLOSED,
    (event) => charges.close(event.wakeUpId),
  ),
  subscribing<RunUsageRecordedIntegrationEvent>(
    'agents.settle-price-of-run',
    [RUN_USAGE_RECORDED],
    (event) => charges.settle(RunId.of(event.runId), priceOf(event)),
  ),
  subscribing<RoutineCameDue>(
    'agents.wake-agent-for-routine',
    ['routine.came-due'],
    (event) => turns.wake(event),
    { callsOut: true },
  ),
  subscribing<WakeUpEnded>(
    'agents.count-turn-of-routine',
    ['wake-up.ended'],
    (event) => turns.count(event.wakeUpId, event.causes, event.outcome),
    { callsOut: true },
  ),
  subscribing<WakeUpLapsed>(
    'agents.count-lapsed-turn-of-routine',
    ['wake-up.lapsed'],
    (event) => turns.count(event.wakeUpId, event.causes, 'failed'),
    { callsOut: true },
  ),
  subscribing<WakeUpRefused>(
    'agents.keep-follow-up-of-refused-wake-up',
    ['wake-up.refused'],
    (event) => turns.lose(event.causes),
    { callsOut: true },
  ),
  subscribing<AgentCreated | AgentChanged | AgentAdopted>(
    'agents.follow-declared-routines',
    ['agent.created', 'agent.changed', 'agent.adopted'],
    (event) => declared.follow(event.agentId),
    { callsOut: true },
  ),
  subscribing<AgentChanged | AgentAdopted>(
    'agents.weigh-spending-against-ceiling',
    ['agent.changed', 'agent.adopted'],
    (event) => ceiling.weigh(event.agentId),
  ),
  subscribing<AgentDeleted>(
    'agents.delete-notebook-of-deleted-agent',
    ['agent.deleted'],
    (event) => stored.notebooks.removeOf(event.agentId),
  ),
  subscribing<AgentDeleted>(
    'agents.delete-routines-of-deleted-agent',
    ['agent.deleted'],
    (event) => stored.routines.removeOf(event.agentId),
  ),
  subscribing<AgentDeleted>(
    'agents.delete-wake-ups-of-deleted-agent',
    ['agent.deleted'],
    (event) => stored.wakeUps.removeOf(event.agentId),
  ),
  subscribing<AgentDeleted>(
    'agents.delete-spending-of-deleted-agent',
    ['agent.deleted'],
    (event) => stored.spends.removeOf(event.agentId),
  ),
];
