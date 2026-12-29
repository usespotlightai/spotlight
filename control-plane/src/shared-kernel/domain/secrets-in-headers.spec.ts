import { secretsInHeaders } from '@shared-kernel/domain/secrets-in-headers';
import { describe, expect, it } from 'vitest';

describe('secretsInHeaders', () => {
  it('finds the values of the headers named, with their scheme and without', () => {
    expect(
      secretsInHeaders(
        {
          Authorization: 'Bearer eyJhbGciOi',
          'webhook-signature': 'v1,abcdefgh=',
          'webhook-id': 'msg_12345678',
        },
        ['authorization', 'Webhook-Signature'],
      ),
    ).toEqual(['Bearer eyJhbGciOi', 'eyJhbGciOi', 'v1,abcdefgh=', 'abcdefgh=']);
  });

  it('leaves out one that is too short to be one', () => {
    expect(
      secretsInHeaders({ authorization: 'Bearer x' }, ['authorization']),
    ).toEqual(['Bearer x']);
  });
});
