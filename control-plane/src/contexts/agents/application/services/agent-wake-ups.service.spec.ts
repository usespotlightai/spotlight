import { AgentWakeUps } from '@agents/application/services/agent-wake-ups.service';
import type { RequestWakeUps } from '@agents/application/services/request-wake-ups.service';
import type { RunCharges } from '@agents/application/services/run-charges.service';
import type { Agent } from '@agents/domain/aggregates/agent.aggregate';
import { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import { WakeUpCancelled } from '@agents/domain/events/wake-up-cancelled.event';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { WakeUpRepository } from '@agents/domain/repositories/wake-up.repository';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import { causeOf, JUNO, NOON } from '@agents/domain/woken-agent.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

describe('AgentWakeUps', () => {
  it.each([
    ['conversation-gone', partial<Agent>({})],
    ['agent-gone', null],
  ])('cancels a wake-up that has no place as %s', async (because, agent) => {
    const wakeUp = WakeUp.request({
      id: WakeUpId.of('wake_1'),
      agent: JUNO,
      place: WakeUpPlace.main,
      cause: causeOf('question', 'task-asked'),
      at: NOON,
    }).admit(NOON);
    const save = vi.fn<WakeUpRepository['save']>(async () => {});
    const agentWakeUps = new AgentWakeUps(
      partial<RequestWakeUps>({}),
      partial<AgentRepository>({ withId: async () => agent }),
      partial<WakeUpRepository>({ withId: async () => wakeUp, save }),
      partial<RunCharges>({}),
      { inTransaction: (work) => work() },
      { now: () => NOON, sleep: async () => {} },
    );

    await agentWakeUps.cancel('wake_1');

    expect(
      save.mock.calls
        .flatMap(([saved]) => saved.pullEvents())
        .flatMap((each) =>
          each instanceof WakeUpCancelled ? [each.because] : [],
        ),
    ).toEqual([because]);
  });
});
