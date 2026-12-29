import {
  type AccessQuestion,
  AccessRechecks,
  KEPT_UNANSWERED_MS,
  SHARED_FOR_MS,
} from '@platform/access/access-rechecks';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const RECHECK_MS = 30_000;

const asking = (key = 'sandbox') => {
  const ask = vi.fn<AccessQuestion['ask']>(async () => true);

  return { key, otherwise: 'refused' as const, ask };
};

const rechecks = (warn = vi.fn()) =>
  new AccessRechecks(partial<LoggerPort>({ warn }));

const never = () => new Promise<boolean>(() => undefined);

const gone = async (): Promise<boolean> => {
  throw new Error('the database is gone');
};

describe('AccessRechecks', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps a connection while the answer is yes, and closes it at the first no', async () => {
    const question = asking();
    const open = rechecks().whileOpen([question]);

    expect(await open.refusal()).toBeNull();
    question.ask.mockResolvedValue(false);
    await vi.advanceTimersByTimeAsync(RECHECK_MS);
    expect(await open.refusal()).toBe('refused');
  });

  it('says first that the session ended', async () => {
    const no = async () => false;

    expect(
      await rechecks()
        .whileOpen([
          { key: 'session', otherwise: 'signed-out', ask: no },
          { key: 'sandbox', otherwise: 'refused', ask: no },
        ])
        .refusal(),
    ).toBe('signed-out');
  });

  it('asks once for connections of one person to one thing, for a short time', async () => {
    const all = rechecks();
    const [question, other] = [asking(), asking('another sandbox')];
    const connections = Array.from({ length: 20 }, () =>
      all.whileOpen([question]),
    );

    await Promise.all(connections.map((each) => each.refusal()));
    await all.whileOpen([other]).refusal();
    expect(question.ask).toHaveBeenCalledTimes(1);
    expect(other.ask).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(SHARED_FOR_MS);
    await connections[0]?.refusal();
    expect(question.ask).toHaveBeenCalledTimes(2);
  });

  it('asks anew for each connection that opens, and takes no answer for an error', async () => {
    const all = rechecks();
    const question = asking();

    expect(await all.first([question])).toBeNull();
    question.ask.mockResolvedValue(false);
    expect(await all.first([question])).toBe('refused');
    question.ask.mockImplementation(gone);
    await expect(all.first([question])).rejects.toThrow('gone');
  });

  it.each([
    ['fails', gone],
    ['never answers', never],
  ])(
    'keeps a connection for some minutes while the question %s, and then closes it',
    async (_how, ask) => {
      const question = asking();
      const open = rechecks().whileOpen([question]);
      await open.refusal();
      question.ask.mockImplementation(ask);
      const from = Date.now();
      let refusal = null;

      while (refusal === null) {
        await vi.advanceTimersByTimeAsync(RECHECK_MS);
        const asked = open.refusal();
        await vi.advanceTimersByTimeAsync(10_000);
        refusal = await asked;
      }

      expect(refusal).toBe('unanswered');
      expect(Date.now() - from).toBeGreaterThanOrEqual(KEPT_UNANSWERED_MS);
      expect(Date.now() - from).toBeLessThanOrEqual(
        KEPT_UNANSWERED_MS + RECHECK_MS + 10_000,
      );
    },
  );

  it.each([
    ['fails', gone],
    ['never answers', never],
  ])(
    'takes a no for an answer, also while another question %s',
    async (_how, ask) => {
      const no = {
        key: 'a no',
        otherwise: 'refused' as const,
        ask: async () => false,
      };
      const unanswered = {
        key: 'no answer',
        otherwise: 'signed-out' as const,
        ask,
      };

      for (const questions of [
        [unanswered, no],
        [no, unanswered],
      ]) {
        const all = rechecks();
        const asked = Promise.all([
          all.whileOpen(questions).refusal(),
          all.first(questions),
        ]);
        await vi.advanceTimersByTimeAsync(10_000);

        expect(await asked).toEqual(['refused', 'refused']);
      }
    },
  );

  it('knows whether the last check had an answer', async () => {
    const question = asking();
    const open = rechecks().whileOpen([question]);
    expect(open.confirmed).toBe(false);

    await open.refusal();
    expect(open.confirmed).toBe(true);
    question.ask.mockImplementation(gone);
    await vi.advanceTimersByTimeAsync(RECHECK_MS);
    await open.refusal();
    expect(open.confirmed).toBe(false);
  });

  it('warns again every hour while an outage lasts', async () => {
    const warn = vi.fn();
    const question = asking();
    question.ask.mockImplementation(gone);
    const open = rechecks(warn).whileOpen([question]);

    for (let minute = 0; minute <= 150; minute += 1) {
      await open.refusal();
      await vi.advanceTimersByTimeAsync(60_000);
    }

    expect(warn).toHaveBeenCalledTimes(3);
  });

  it('warns once for each outage, however many connections are open', async () => {
    const warn = vi.fn();
    const all = rechecks(warn);
    const question = asking();
    const connections = Array.from({ length: 5 }, () =>
      all.whileOpen([question]),
    );
    const outage = async () => {
      question.ask.mockImplementation(gone);
      for (let check = 0; check < 6; check += 1) {
        await Promise.all(connections.map((each) => each.refusal()));
        await vi.advanceTimersByTimeAsync(RECHECK_MS);
      }
      question.ask.mockResolvedValue(true);
    };

    await outage();
    expect(warn).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(KEPT_UNANSWERED_MS);
    await outage();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('goes on as before when the answers come back', async () => {
    const question = asking();
    const open = rechecks().whileOpen([question]);
    question.ask.mockImplementation(gone);
    await vi.advanceTimersByTimeAsync(KEPT_UNANSWERED_MS - 1);
    expect(await open.refusal()).toBeNull();

    question.ask.mockResolvedValue(true);
    expect(await open.refusal()).toBeNull();
    question.ask.mockImplementation(gone);
    await vi.advanceTimersByTimeAsync(KEPT_UNANSWERED_MS - 1);
    expect(await open.refusal()).toBeNull();
  });
});
