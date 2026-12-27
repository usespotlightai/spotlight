import { AdmitWakeUps } from '@agents/application/services/admit-wake-ups.service';
import {
  AT_ONCE,
  juno,
  OneAgent,
  SpendsInMemory,
  WakeUpsInMemory,
} from '@agents/application/services/agents-in-memory.fake-spec';
import type { Agent } from '@agents/domain/aggregates/agent.aggregate';
import { MonthlyCeiling } from '@agents/domain/value-objects/monthly-ceiling.vo';
import { RunPrice } from '@agents/domain/value-objects/run-price.vo';
import { JUNO, minutesAfter, NOON } from '@agents/domain/woken-agent.fake-spec';
import { firstOf } from '@shared-kernel/domain/item-at';
import { describe, expect, it } from 'vitest';

const begun = (agent: Agent | null = juno()) => {
  const agents = new OneAgent(agent);
  const wakeUps = new WakeUpsInMemory();
  const spends = new SpendsInMemory();
  const admitting = new AdmitWakeUps(
    agents.port,
    spends.port,
    wakeUps.port,
    AT_ONCE,
    { now: () => NOON, sleep: async () => {} },
  );

  return { agents, wakeUps, spends, next: () => admitting.next(JUNO.id) };
};

describe('AdmitWakeUps', () => {
  it('lets the oldest go, reserves its cost once, and keeps the others waiting', async () => {
    const { wakeUps, spends, next } = begun();

    await wakeUps.waiting('wake_1');
    await wakeUps.waiting('wake_2', minutesAfter(1));
    await next();
    await next();

    expect(wakeUps.state('wake_1')).toBe('admitted');
    expect(wakeUps.state('wake_2')).toBe('waiting');
    expect(spends.charges).toEqual([['wake_1', 'reserved', 0.5]]);
  });

  it('refuses while the agent is paused, and reserves nothing', async () => {
    const { wakeUps, spends, next } = begun(juno({ paused: true }));

    await wakeUps.waiting('wake_1');
    await next();

    expect(wakeUps.state('wake_1')).toBe('refused');
    expect(spends.stored).toEqual([]);
  });

  it('refuses without room under the ceiling, and tells the team once', async () => {
    const { wakeUps, spends, next } = begun(
      juno({ monthlyCeiling: MonthlyCeiling.of(1) }),
    );

    await wakeUps.waiting('wake_1');
    await next();

    const month = firstOf(spends.stored);

    if (!month) {
      throw new Error('Nothing was reserved');
    }

    await spends.port.save(
      month.settle(
        'wake_1',
        RunPrice.of({ amount: 0.9, currency: 'USD' }, { calls: 0, cost: null }),
        NOON,
      ),
    );

    const first = firstOf(wakeUps.stored);

    if (first) {
      await wakeUps.port.save(first.end('spoke', NOON));
    }

    await wakeUps.waiting('wake_2');
    await next();
    await wakeUps.waiting('wake_3');
    await next();

    expect(wakeUps.state('wake_2')).toBe('refused');
    expect(
      spends.kinds.filter((kind) => kind === 'agent-spend.ceiling-reached'),
    ).toHaveLength(1);
  });

  it('stores nothing about an agent that was deleted meanwhile', async () => {
    const { agents, wakeUps, spends, next } = begun();

    await wakeUps.waiting('wake_1');
    // It is still there when the wake-up is read, and gone when the reservation takes its lock.
    agents.port.withId = async () => juno();
    agents.stored = null;
    await next();

    expect(spends.stored).toEqual([]);
    expect(wakeUps.state('wake_1')).toBe('waiting');
  });
});
