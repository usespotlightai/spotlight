import { toSession } from '@assist/infrastructure/persistence/drizzle/mappers/assist-session.mapper';
import type { assistSession } from '@assist/infrastructure/persistence/drizzle/schemas/assist-session.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { describe, expect, it } from 'vitest';

type Row = typeof assistSession.$inferSelect;

const AT = new Date('2026-12-01T09:00:00.000Z');

const NOT_SETTLED_WHEN = new InconsistentStateError(
  'assist session',
  'is settled exactly when it submitted or failed',
);

const aRow = (over: Partial<Row> = {}): Row => ({
  id: 'assist_1',
  workspaceId: 'ws_1',
  purpose: 'replays.change-judge',
  key: 'judging:run_1:1',
  basedOnRunId: 'run_1',
  runId: 'run_2',
  resultSchema: {},
  status: 'ordered',
  model: null,
  result: null,
  failure: null,
  usageRecorded: false,
  inputTokens: null,
  outputTokens: null,
  cost: null,
  currency: null,
  orderedAt: AT,
  settledAt: null,
  runEndedAt: null,
  version: 0,
  ...over,
});

describe('toSession', () => {
  it('reads a submitted session with when it settled', () => {
    expect(
      toSession(
        aRow({
          status: 'submitted',
          model: 'model_1',
          result: { pass: true },
          settledAt: AT,
        }),
      ).progress,
    ).toEqual({
      kind: 'submitted',
      model: 'model_1',
      result: { pass: true },
      settledAt: AT,
    });
  });

  it('rejects an ordered session that settled', () => {
    expect(() => toSession(aRow({ settledAt: AT }))).toThrow(NOT_SETTLED_WHEN);
  });

  it('rejects a running session that settled', () => {
    expect(() =>
      toSession(aRow({ status: 'running', model: 'model_1', settledAt: AT })),
    ).toThrow(NOT_SETTLED_WHEN);
  });

  it('rejects a submitted session that never settled', () => {
    expect(() =>
      toSession(
        aRow({ status: 'submitted', model: 'model_1', result: { pass: true } }),
      ),
    ).toThrow(NOT_SETTLED_WHEN);
  });

  it('rejects a failed session that never settled', () => {
    expect(() =>
      toSession(aRow({ status: 'failed', failure: 'run-failed' })),
    ).toThrow(NOT_SETTLED_WHEN);
  });
});
