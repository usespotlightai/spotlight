import { toDelivery } from '@integrations/infrastructure/persistence/drizzle/mappers/inbound-delivery.mapper';
import type { inboundDelivery } from '@integrations/infrastructure/persistence/drizzle/schemas/delivery.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { describe, expect, it } from 'vitest';

type Row = typeof inboundDelivery.$inferSelect;

const AT = new Date('2026-12-01T09:00:00.000Z');

const aRow = (over: Partial<Row> = {}): Row => ({
  seq: 1,
  integration: 'slack',
  workspaceId: null,
  teamId: null,
  teamKey: null,
  id: 'delivery_1',
  headers: {},
  body: {},
  causeFiringId: null,
  state: 'pending',
  attempts: 0,
  dueAt: AT,
  claimedAt: null,
  failed: null,
  receivedAt: AT,
  handledAt: null,
  version: 1,
  ...over,
});

describe('toDelivery', () => {
  it('reads a failed delivery with its reason', () => {
    expect(
      toDelivery(
        aRow({ state: 'failed', handledAt: AT, failed: 'no such team' }),
      ).progress,
    ).toEqual({ kind: 'failed', at: AT, failure: 'no such team' });
  });

  it('rejects a working delivery that no one claimed', () => {
    expect(() => toDelivery(aRow({ state: 'working' }))).toThrow(
      new InconsistentStateError(
        'inbound delivery',
        'is worked on by no one (delivery_1)',
      ),
    );
  });

  it('rejects a finished delivery without a time', () => {
    expect(() => toDelivery(aRow({ state: 'done' }))).toThrow(
      new InconsistentStateError(
        'inbound delivery',
        'finished at no time (delivery_1)',
      ),
    );
  });

  it('rejects a failed delivery without a reason', () => {
    expect(() => toDelivery(aRow({ state: 'failed', handledAt: AT }))).toThrow(
      new InconsistentStateError(
        'inbound delivery',
        'failed for no reason (delivery_1)',
      ),
    );
  });
});
