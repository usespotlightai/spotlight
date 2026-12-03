import { InboundDelivery } from '@integrations/domain/aggregates/inbound-delivery.aggregate';
import { InvalidInboundDeliveryTransitionError } from '@integrations/domain/exceptions/invalid-inbound-delivery-transition.error';
import { InvalidIntegrationPartError } from '@integrations/domain/exceptions/invalid-integration-part.error';
import { DELIVERING } from '@integrations/domain/services/delivery-retry';
import { DeliveryFailure } from '@integrations/domain/value-objects/delivery-failure.vo';
import { InboundDeliveryId } from '@integrations/domain/value-objects/inbound-delivery-id.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-09-07T10:00:00.000Z');

const later = (ms: number) => new Date(NOW.getTime() + ms);

const received = () =>
  InboundDelivery.receive(
    {
      integration: IntegrationKey.of('github'),
      to: null,
      id: InboundDeliveryId.of('d_1'),
      headers: { 'x-delivery': 'd_1' },
      body: { action: 'closed' },
      causeFiringId: null,
    },
    NOW,
  );

const stored = (
  delivery: InboundDelivery,
  over: { attempts?: number; version?: number } = {},
) =>
  InboundDelivery.rehydrate({
    integration: delivery.integration,
    to: delivery.to,
    id: delivery.id,
    headers: delivery.headers,
    body: delivery.body,
    causeFiringId: delivery.causeFiringId,
    receivedAt: delivery.receivedAt,
    progress: delivery.progress,
    attempts: over.attempts ?? delivery.attempts,
    version: over.version ?? 1,
  });

describe('InboundDelivery', () => {
  it('waits to be read from the moment it is received', () => {
    const delivery = received();

    expect(delivery.progress).toEqual({
      kind: 'pending',
      dueAt: NOW,
      failure: null,
    });
    expect(delivery.isNew).toBe(true);
    expect(delivery.causeFiringId).toBeNull();
  });

  it('is known by its integration, team and delivery id', () => {
    expect(received().receivedAs).toBe('delivery:github::d_1');
  });

  it('refuses a delivery without an id', () => {
    expect(() => InboundDeliveryId.of(' ')).toThrow(
      InvalidIntegrationPartError,
    );
  });

  it('is claimed once it is due', () => {
    expect(stored(received()).claimed(NOW).progress).toEqual({
      kind: 'working',
      claimedAt: NOW,
      failure: null,
    });
  });

  it('is not claimed again while its lease holds', () => {
    const working = stored(stored(received()).claimed(NOW));

    expect(() => working.claimed(later(60_000))).toThrow(
      InvalidInboundDeliveryTransitionError,
    );
    expect(working.claimed(later(11 * 60_000)).progress).toEqual({
      kind: 'working',
      claimedAt: later(11 * 60_000),
      failure: null,
    });
  });

  it('counts an attempt when it is read', () => {
    const done = stored(received()).claimed(NOW).worked(later(1_000));

    expect(done.progress).toEqual({
      kind: 'done',
      at: later(1_000),
      failure: null,
    });
    expect(done.attempts).toBe(1);
  });

  it('waits longer each time it fails, and says why', () => {
    const failed = stored(received(), { attempts: 3 })
      .claimed(NOW)
      .failedWith(DeliveryFailure.transient('nope'), NOW);

    expect(failed.progress).toEqual({
      kind: 'pending',
      dueAt: later(16_000),
      failure: 'nope',
    });
    expect(failed.attempts).toBe(4);
    expect(failed.failure).toBe('nope');
    expect(failed.gaveUp).toBe(false);
  });

  it('gives up once it has had its attempts', () => {
    const failed = stored(received(), { attempts: DELIVERING.maxAttempts - 1 })
      .claimed(NOW)
      .failedWith(DeliveryFailure.transient('still nope'), NOW);

    expect(failed.progress).toEqual({
      kind: 'failed',
      at: NOW,
      failure: 'still nope',
    });
    expect(failed.gaveUp).toBe(true);
  });

  it('gives up at once on a failure no retry would mend', () => {
    const failed = stored(received())
      .claimed(NOW)
      .failedWith(DeliveryFailure.permanent('never'), NOW);

    expect(failed.progress).toEqual({
      kind: 'failed',
      at: NOW,
      failure: 'never',
    });
    expect(failed.failure).toBe('never');
    expect(failed.gaveUp).toBe(true);
  });

  it('is queued again with all its attempts once Spotlight gave up on it', () => {
    const failed = stored(received(), { attempts: DELIVERING.maxAttempts - 1 })
      .claimed(NOW)
      .failedWith(DeliveryFailure.transient('still nope'), NOW);
    const again = stored(failed, { version: 2 }).redelivered(later(60_000));

    expect(again.progress).toEqual({
      kind: 'pending',
      dueAt: later(60_000),
      failure: null,
    });
    expect(again.attempts).toBe(0);
    expect(again.failure).toBeNull();
    expect(again.gaveUp).toBe(false);
    expect(again.isClaimableAt(later(60_000))).toBe(true);
  });

  it('is queued again only once Spotlight gave up on it', () => {
    expect(() => stored(received()).redelivered(NOW)).toThrow(
      InvalidInboundDeliveryTransitionError,
    );
    expect(() =>
      stored(stored(received()).claimed(NOW).worked(NOW)).redelivered(NOW),
    ).toThrow(InvalidInboundDeliveryTransitionError);
  });

  it('cannot be finished by a worker that does not hold it', () => {
    expect(() => stored(received()).worked(NOW)).toThrow(
      InvalidInboundDeliveryTransitionError,
    );
    expect(() =>
      stored(received()).failedWith(DeliveryFailure.transient('nope'), NOW),
    ).toThrow(InvalidInboundDeliveryTransitionError);
  });

  it('refuses stored state that cannot happen', () => {
    expect(() => stored(received(), { version: 0 })).toThrow(
      InconsistentStateError,
    );
    expect(() => stored(received(), { attempts: -1 })).toThrow(
      InconsistentStateError,
    );
  });
});
