import {
  credentialsIn,
  isCredentialHeader,
} from '@shared-kernel/domain/credential-headers';
import { describe, expect, it } from 'vitest';

describe('credentialsIn', () => {
  it('finds each credential, with its scheme and without', () => {
    expect(
      credentialsIn({
        Authorization: 'Bearer eyJhbGciOi',
        'webhook-signature': 'v1,abcdefgh=',
        'spotlight-callback-token': 'token_of_a_hook',
        'webhook-id': 'msg_12345678',
      }),
    ).toEqual([
      'Bearer eyJhbGciOi',
      'eyJhbGciOi',
      'v1,abcdefgh=',
      'abcdefgh=',
      'token_of_a_hook',
      'token_of_a_hook',
    ]);
  });

  it('leaves out one that is too short to be one', () => {
    expect(credentialsIn({ authorization: 'Bearer x' })).toEqual(['Bearer x']);
  });

  it('knows the names in any case', () => {
    expect(isCredentialHeader('Webhook-Signature')).toBe(true);
    expect(isCredentialHeader('webhook-id')).toBe(false);
  });
});
