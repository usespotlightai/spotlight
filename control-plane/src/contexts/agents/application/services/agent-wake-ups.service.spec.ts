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
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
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
    }).admit(0, NOON);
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

  it('says what a run is for only while its wake-up is there for it', async () => {
    const run = RunId.of('run_1');
    const waiting = WakeUp.request({
      id: WakeUpId.of('wake_1'),
      agent: JUNO,
      place: WakeUpPlace.main,
      cause: causeOf('question', 'task-asked'),
      at: NOON,
    }).admit(1, NOON);
    const started = waiting.start(run, NOON);
    const causesFor = async (wakeUp: WakeUp | null) =>
      (
        await new AgentWakeUps(
          partial<RequestWakeUps>({}),
          partial<AgentRepository>({}),
          partial<WakeUpRepository>({ withId: async () => wakeUp }),
          partial<RunCharges>({}),
          { inTransaction: (work) => work() },
          { now: () => NOON, sleep: async () => {} },
        ).causesFor('wake_1', run)
      )?.map(({ key }) => key) ?? null;

    // Its run never got as far as Agents, and nothing else ended it.
    expect(await causesFor(waiting)).toEqual(['question']);
    expect(await causesFor(started)).toEqual(['question']);
    expect(await causesFor(started.end('failed', NOON))).toEqual(['question']);
    expect(await causesFor(started.cancel('took-too-long', NOON))).toEqual([
      'question',
    ]);

    expect(await causesFor(null)).toBeNull();
    expect(await causesFor(waiting.cancel('took-too-long', NOON))).toBeNull();
    expect(await causesFor(waiting.start(RunId.of('run_2'), NOON))).toBeNull();
  });
});
