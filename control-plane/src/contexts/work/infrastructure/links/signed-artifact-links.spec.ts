import { SignedArtifactLinks } from '@work/infrastructure/links/signed-artifact-links';
import { describe, expect, it } from 'vitest';

const LINK = {
  artifactId: 'artifact_1',
  version: 2,
  viewerId: 'user_ada',
  download: false,
};
const PATH = '/api/artifact-content';

const links = (secret = 'secret', now = () => 1_000) =>
  new SignedArtifactLinks(secret, PATH, now);

const tokenOf = (url: string) => url.slice(PATH.length + 1);

describe('SignedArtifactLinks', () => {
  it('opens what it signed', () => {
    const { url, expiresAt } = links().sign(LINK);

    expect(url.startsWith(`${PATH}/`)).toBe(true);
    expect(expiresAt.getTime()).toBe(1_000 + 15 * 60 * 1000);
    expect(links().open(tokenOf(url))).toEqual(LINK);
  });

  it('opens nothing after its time, with another secret or with a changed body', () => {
    const token = tokenOf(links().sign(LINK).url);
    const [, mac] = token.split('.');
    const forged = Buffer.from(
      JSON.stringify({ ...LINK, viewerId: 'user_bea', exp: 9e15 }),
    ).toString('base64url');

    expect(
      links('secret', () => 1_001 + 15 * 60 * 1000).open(token),
    ).toBeNull();
    expect(links('other').open(token)).toBeNull();
    expect(links().open(`${forged}.${mac}`)).toBeNull();
    expect(links().open(`${token}.more`)).toBeNull();
    expect(links().open('nonsense')).toBeNull();
    expect(links().open('')).toBeNull();
  });
});
