import { NETWORK_CALL_LIFECYCLE } from '@runs/domain/lifecycles/network-call.lifecycle';
import { describe, expect, it } from 'vitest';

describe('NETWORK_CALL_LIFECYCLE', () => {
  it('ends once a call is answered, expired or cancelled', () => {
    expect(NETWORK_CALL_LIFECYCLE.terminal).toEqual([
      'answered',
      'expired',
      'cancelled',
    ]);
  });

  it('answers only a claimed call', () => {
    expect(NETWORK_CALL_LIFECYCLE.eventsFrom('waiting')).toEqual([
      'claim',
      'expire',
      'cancel',
    ]);
    expect(NETWORK_CALL_LIFECYCLE.eventsFrom('claimed')).toEqual([
      'answer',
      'expire',
      'cancel',
    ]);
  });
});
