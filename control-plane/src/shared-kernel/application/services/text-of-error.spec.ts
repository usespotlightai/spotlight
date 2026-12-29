import { textOfError } from '@shared-kernel/application/services/text-of-error';
import { describe, expect, it } from 'vitest';

const revoked = (): unknown => {
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();

  return proxy;
};

describe('textOfError', () => {
  it.each<[string, unknown, string]>([
    ['the message of an error', new Error('nobody home'), 'nobody home'],
    ['a text that was thrown', 'nobody home', 'nobody home'],
    ['nothing', undefined, 'undefined'],
    [
      'a message without the NUL that Postgres refuses',
      new Error('no\u0000body'),
      'nobody',
    ],
    [
      'a message that is no text',
      Object.assign(new Error('x'), { message: { code: 7 } }),
      '[object Object]',
    ],
    [
      'an object that has no text',
      Object.create(null),
      'An error that cannot be read',
    ],
    ['a revoked proxy', revoked(), 'An error that cannot be read'],
  ])('gives %s', (_name, error, text) => {
    expect(textOfError(error)).toBe(text);
  });
});
