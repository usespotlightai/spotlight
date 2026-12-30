import {
  AT_ONCE,
  WakeUpsInMemory,
} from '@agents/application/services/agents-in-memory.fake-spec';
import { LateQuestions } from '@agents/application/services/late-questions.service';
import { WakeUpVersionConflictError } from '@agents/domain/exceptions/wake-up-version-conflict.error';
import {
  causeOf,
  minutesAfter,
  NOON,
} from '@agents/domain/woken-agent.fake-spec';
import type { RunFacts } from '@runs/application/ports/run-facts.port';
import type { RunsPort } from '@runs/application/ports/runs.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it, vi } from 'vitest';

const working = (id: string, over: Partial<RunFacts> = {}): RunFacts =>
  partial<RunFacts>({
    runId: RunId.of(id),
    state: 'claimed',
    ended: false,
    stopRequested: false,
    spent: { queuedMs: 0, runningMs: 0, firstStartedAt: NOON },
    ...over,
  });

const begun = async (...facts: readonly RunFacts[]) => {
  const wakeUps = new WakeUpsInMemory();
  const cancel = vi.fn<RunsPort['cancel']>(async () => ({
    was: 'claimed',
    started: true,
  }));
  const cancelIfQueued = vi.fn<RunsPort['cancelIfQueued']>(async () => ({
    outcome: 'cancelled',
    started: false,
  }));

  for (const { runId } of facts) {
    const wakeUp = await wakeUps.waiting(
      `of_${runId.value}`,
      NOON,
      causeOf(`task-asked:${runId.value}:3`, 'task-asked'),
    );

    await wakeUps.port.save(wakeUp.admit(0, NOON).start(runId, NOON));
  }

  return {
    wakeUps,
    cancel,
    cancelIfQueued,
    late: new LateQuestions(
      wakeUps.port,
      { of: async () => facts },
      partial<RunsPort>({ cancel, cancelIfQueued }),
      { isStuck: async () => true },
      AT_ONCE,
    ),
  };
};

describe('LateQuestions', () => {
  it('stops a run after 10 minutes, together with its wake-up', async () => {
    const { late, wakeUps, cancel } = await begun(working('run_1'));

    await late.giveUp(minutesAfter(9));
    expect(cancel).not.toHaveBeenCalled();

    await late.giveUp(minutesAfter(10));
    expect(cancel).toHaveBeenCalledOnce();
    expect(wakeUps.state('of_run_1')).toBe('cancelled');
  });

  it('cancels a run that no runner took after 15 minutes, together with its wake-up', async () => {
    const { late, wakeUps, cancelIfQueued } = await begun(
      working('run_1', {
        state: 'queued',
        spent: { queuedMs: 0, runningMs: 0, firstStartedAt: null },
      }),
    );

    await late.giveUp(minutesAfter(14));
    expect(cancelIfQueued).not.toHaveBeenCalled();

    await late.giveUp(minutesAfter(15));
    expect(cancelIfQueued).toHaveBeenCalledOnce();
    expect(wakeUps.state('of_run_1')).toBe('cancelled');
  });

  it('leaves a run alone that waits for a person', async () => {
    const { late, wakeUps, cancel } = await begun(
      working('run_1', { state: 'suspended' }),
    );

    await late.giveUp(minutesAfter(60));

    expect(cancel).not.toHaveBeenCalled();
    expect(wakeUps.state('of_run_1')).toBe('started');
  });

  it.each(['ended', 'unknown'] as const)(
    'keeps the wake-up when its run is %s by the time it is stopped',
    async (was) => {
      const { late, wakeUps, cancel } = await begun(working('run_1'));

      cancel.mockResolvedValue({ was, started: true });
      await late.giveUp(minutesAfter(10));

      expect(wakeUps.state('of_run_1')).toBe('started');
    },
  );

  it('decides again at the next look when somebody else moved the wake-up', async () => {
    const { late, wakeUps } = await begun(working('run_1'));
    const save = vi
      .spyOn(wakeUps.port, 'save')
      .mockRejectedValueOnce(new WakeUpVersionConflictError());

    await late.giveUp(minutesAfter(10));
    expect(wakeUps.state('of_run_1')).toBe('started');

    await late.giveUp(minutesAfter(11));
    expect(save).toHaveBeenCalledTimes(2);
    expect(wakeUps.state('of_run_1')).toBe('cancelled');
  });

  it('looks at the others when it cannot stop one, and says which', async () => {
    const { late, wakeUps, cancel } = await begun(
      working('run_1'),
      working('run_2'),
    );

    cancel.mockRejectedValueOnce(new Error('disk full'));

    await expect(late.giveUp(minutesAfter(10))).rejects.toThrow(/of_run_1$/);
    expect(wakeUps.state('of_run_1')).toBe('started');
    expect(wakeUps.state('of_run_2')).toBe('cancelled');
  });
});
