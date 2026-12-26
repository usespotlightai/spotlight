import { TokenHostNotAgreedError } from '@integrations/application/errors/token-host-not-agreed.error';
import { attempted } from '@integrations/infrastructure/integrations/call-attempts';
import { deliveryFailureOf } from '@integrations/infrastructure/webhooks/delivery-failures';
import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import { describe, expect, it } from 'vitest';

const REFUSED = new TokenHostNotAgreedError(
  'Linear',
  'files.example.com',
  false,
);

describe('a call to a host that nobody allowed the team account for', () => {
  it('fails a webhook delivery for good, as a repeat meets the same refusal', () => {
    expect(deliveryFailureOf(REFUSED)).toMatchObject({
      transient: false,
      reason:
        'The team account of Linear is not allowed for files.example.com yet, so nothing was sent there. An admin must connect it again.',
    });
  });

  it('fails the step of a hook as one that is not allowed', async () => {
    const attempt = await attempted(() => Promise.reject(REFUSED), null);

    expect(attempt).toMatchObject({
      kind: 'failed',
      fact: { kind: 'blocked', reason: REFUSED.message },
    });
  });
});

class Busy extends ApplicationError {
  readonly kind = 'unavailable' as const;
}

describe('a service that is too busy for the call', () => {
  it('fails a webhook delivery only for now, as a repeat can pass', () => {
    expect(deliveryFailureOf(new Busy('Please try again.'))).toMatchObject({
      transient: true,
      reason: 'Please try again.',
    });
  });
});
