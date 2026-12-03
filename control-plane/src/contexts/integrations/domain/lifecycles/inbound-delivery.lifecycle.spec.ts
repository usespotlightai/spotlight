import { InvalidInboundDeliveryTransitionError } from '@integrations/domain/exceptions/invalid-inbound-delivery-transition.error';
import { INBOUND_DELIVERY_LIFECYCLE } from '@integrations/domain/lifecycles/inbound-delivery.lifecycle';
import { describe, expect, it } from 'vitest';

describe('inbound delivery lifecycle', () => {
  it('ends only when a delivery is done', () => {
    expect(INBOUND_DELIVERY_LIFECYCLE.terminal).toEqual(['done']);
  });

  it('delivers again only a delivery that failed', () => {
    expect(INBOUND_DELIVERY_LIFECYCLE.eventsFrom('failed')).toEqual([
      'redeliver',
    ]);
    expect(() => INBOUND_DELIVERY_LIFECYCLE.next('redeliver', 'done')).toThrow(
      new InvalidInboundDeliveryTransitionError(
        'cannot be delivered again while done',
      ),
    );
  });
});
