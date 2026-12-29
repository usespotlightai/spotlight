import { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import { ConnectionToken } from '@integrations/domain/value-objects/connection-token.vo';
import { goingTo } from '@integrations/integrations.tokens.fake-spec';
import { describe, expect, it } from 'vitest';

const token = ConnectionToken.of({
  access: AccessToken.of('at-1'),
  integrationName: 'Chat',
  ofPerson: true,
  named: goingTo('https://api.chat.example', 'https://files.chat.example'),
  agreed: goingTo('https://api.chat.example', 'https://old.chat.example'),
});

describe('ConnectionToken', () => {
  it('goes to a server that the integration names and the owner agreed to', () => {
    expect(token.mayGoTo('https://api.chat.example/v1')).toBe(true);
    expect(token.refusalAt('https://api.chat.example/v1')).toBeNull();
  });

  it('does not go to a server that the owner did not agree to', () => {
    expect(token.mayGoTo('https://files.chat.example/f')).toBe(false);
    expect(token.refusalAt('https://files.chat.example/f')).toBe('not-agreed');
  });

  it('does not go to a server that the integration names no more', () => {
    expect(token.mayGoTo('https://old.chat.example/')).toBe(false);
    expect(token.refusalAt('https://old.chat.example/')).toBe('not-named');
  });

  it('goes where its owner agrees to now once it is renewed', () => {
    const renewed = token.renewed({
      access: AccessToken.of('at-2'),
      agreed: goingTo('https://files.chat.example', 'https://new.example'),
    });

    expect(renewed.value).toBe('at-2');
    expect(renewed.mayGoTo('https://files.chat.example/')).toBe(true);
    expect(renewed.refusalAt('https://api.chat.example/')).toBe('not-agreed');
    expect(renewed.refusalAt('https://new.example/')).toBe('not-named');
    expect(renewed.equals(token)).toBe(false);
  });

  it('is found in an address, also when it is encoded there', () => {
    const odd = ConnectionToken.of({
      access: AccessToken.of('a+b/c =1'),
      integrationName: 'Chat',
      ofPerson: true,
      named: goingTo(),
      agreed: goingTo(),
    });
    const once = encodeURIComponent('a+b/c =1');

    for (const held of [
      once,
      once.toLowerCase(),
      encodeURIComponent(once),
      new URLSearchParams({ key: 'a+b/c =1' }).toString(),
      `%E0%A4%A&next=${once}`,
    ]) {
      expect(odd.isIn(`https://other.example/?key=${held}`)).toBe(true);
    }

    expect(odd.isIn('https://other.example/?key=a%2Bb')).toBe(false);
  });
});
