import { describe, expect, it } from 'vitest';

import { atAddress } from '@/lib/cli-command';

describe('atAddress', () => {
  it('leaves the command as it is for Spotlight’s own address', () => {
    expect(
      atAddress('spotlight skills add setup', 'https://app.usespotlight.tech'),
    ).toBe('spotlight skills add setup');
  });

  it('names the address of another Spotlight', () => {
    expect(
      atAddress('spotlight skills add setup', 'https://spotlight.acme.dev'),
    ).toBe('spotlight skills add setup --url https://spotlight.acme.dev');
  });
});
