import {
  HARNESS_CONNECTED,
  TOOL_METERED,
} from '@runs/domain/value-objects/journal-entry-type';
import { Money } from '@runs/domain/value-objects/money.vo';
import { Tokens } from '@runs/domain/value-objects/tokens.vo';
import { readingOf } from '@runs/infrastructure/journal/attempt-reading';
import { encodedFacts } from '@runs/infrastructure/journal/control-plane-facts';
import { JournalBuilder } from '@runs/infrastructure/journal/journal-builder';
import { ModelUsage } from '@shared-kernel/domain/value-objects/model-usage.vo';
import { describe, expect, it } from 'vitest';

const encoded = (payload: object) =>
  Buffer.from(JSON.stringify(payload)).toString('base64');

describe('readingOf', () => {
  it('reads what each conversation of an attempt last reported it spent, and the tokens of its turns', () => {
    const journal = new JournalBuilder();
    journal.take({
      type: HARNESS_CONNECTED,
      at: new Date('2026-09-29T09:00:00.000Z'),
      message: null,
      data: encoded({
        protocol: 'acp/1',
        events: 1,
        session: 'session_1',
        reports: {
          background: false,
          selfStartedTurns: false,
          turnUsage: true,
          commandOutput: false,
        },
      }),
    });
    for (const [session, used, amount] of [
      ['session_1', 10, 0.5],
      ['session_1', 20, 1.25],
      ['session_2', 5, 0.25],
    ] as const) {
      journal.take({
        type: 'context.changed',
        at: new Date('2026-09-29T09:00:00.000Z'),
        message: null,
        data: encoded({
          session,
          used,
          size: 200_000,
          cost: { amount, currency: 'USD' },
        }),
      });
    }
    journal.take({
      type: 'turn.ended',
      at: new Date('2026-09-29T09:00:01.000Z'),
      message: null,
      data: encoded({
        turn: 1,
        stop: 'ended',
        usage: { input: 10, output: 20, cacheRead: 300 },
      }),
    });

    const reading = readingOf(journal, true);

    expect(reading.spent).toEqual({
      used: 5,
      size: 200_000,
      cost: Money.of(0.25, 'USD'),
    });
    expect(reading.spentBySession.get('session_1')?.cost).toEqual(
      Money.of(1.25, 'USD'),
    );
    expect(reading.tokens).toEqual(
      Tokens.of({ input: 10, output: 20, cacheRead: 300 }),
    );
  });

  it('reads nothing from an attempt with no journal', () => {
    expect(readingOf(new JournalBuilder(), true)).toMatchObject({
      ms: null,
      steps: [],
      spent: null,
      tokens: Tokens.UNREPORTED,
      calls: [],
    });
  });

  it('sums what tools reported their models used apart from what the harness used', () => {
    const at = new Date('2026-09-29T09:00:00.000Z');
    const journal = new JournalBuilder();
    const metered = (
      inputTokens: number,
      cost: { amount: number; currency: string } | null,
    ) =>
      journal.take({
        type: TOOL_METERED,
        at,
        message: null,
        data: encodedFacts({
          type: TOOL_METERED,
          at,
          call: {
            attempt: 1,
            tool: 'clairic.extract',
            integration: 'clairic',
            hook: null,
            model: 'clairic-1',
            inputTokens,
            outputTokens: 10,
            cost,
          },
        }),
      });

    metered(900, { amount: 0.0009, currency: 'USD' });
    metered(100, { amount: 0.0001, currency: 'USD' });
    metered(50, null);
    journal.take({ type: TOOL_METERED, at, message: null, data: 'broken' });

    const reading = readingOf(journal, true);

    expect(
      reading.metered.equals(
        ModelUsage.rehydrate({
          calls: 3,
          inputTokens: 1_050,
          outputTokens: 30,
          costs: [{ amount: 0.001, currency: 'USD' }],
          unpriced: 1,
        }),
      ),
    ).toBe(true);
    expect(reading.tokens).toEqual(Tokens.UNREPORTED);
    expect(reading.steps).toEqual([]);
    expect(journal.marks().endedAt).toBeNull();
  });
});
