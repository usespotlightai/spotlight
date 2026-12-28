import { HookCompiler } from '@integrations/infrastructure/hooks/hook-compiler';
import { compileHook } from '@integrations/infrastructure/hooks/hook.compile';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { describe, expect, it } from 'vitest';

const expressions = new CelExpressionEngine();

const NO_SCHEME =
  'must start with https://. Use http:// only for requests that a host in the team’s network sends';
const PASSWORD =
  'must not have a user or a password in it. Send them in a header instead';
const LINE_BREAK = 'has a line break in it. A header must be on one line';

const hookOf = (request: Readonly<Record<string, unknown>>) => ({
  key: 'dba',
  on: 'tool.using',
  steps: [{ name: 'review', request }],
  vars: { host: 'a.example.com' },
  signing: { secret: `whsec_${'A'.repeat(32)}`, secretVersion: 1 },
});

const refused = (request: Readonly<Record<string, unknown>>) => {
  const read = new HookCompiler(expressions).compile(hookOf(request));

  return read.ok ? [] : read.problems.map((each) => each.reason);
};

const network = { from: 'network' };

describe('HookCompiler', () => {
  it.each([
    [{ url: 'acme.com/hooks' }, NO_SCHEME],
    [{ url: '/hooks' }, NO_SCHEME],
    [{ url: `acme.com/\${{ event.tool }}` }, NO_SCHEME],
    [{ url: 'acme.com:8443/x', ...network }, NO_SCHEME],
    [{ url: 'ftp://acme.com/x', ...network }, NO_SCHEME],
    [{ url: 'https://user:pa55@acme.com/x' }, PASSWORD],
    [{ url: 'https://pa55@acme.com/x' }, PASSWORD],
    [{ url: 'https://user:pa55 word@acme.com/x' }, PASSWORD],
    [{ url: 'https:user:pa55@acme.com/x' }, PASSWORD],
    [{ url: String.raw`https:\\user:pa55@acme.com/x` }, PASSWORD],
    [{ url: `https://user:\${{ vars.host }}@acme.com/x` }, PASSWORD],
    [{ url: 'http://user:pa55@acme.internal', ...network }, PASSWORD],
    [
      { url: 'https://acme.com', headers: { 'x-note': 'one\ntwo' } },
      LINE_BREAK,
    ],
    [
      {
        url: 'https://acme.com',
        headers: { 'x-note': `one\r\n\${{ event.tool }}` },
      },
      LINE_BREAK,
    ],
    [
      { url: 'https://acme.com', headers: { 'x-note': 'one\n' }, ...network },
      LINE_BREAK,
    ],
  ])('refuses %j where it is written', (request, reason) => {
    expect(refused(request)).toEqual([reason]);
    expect(compileHook(hookOf(request), expressions).ok).toBe(true);
    expect(reason).not.toContain('pa55');
  });

  it.each(['/db/', 'db/', '/', '**/db/**'])(
    'takes a hook for the changes to %s',
    (path) => {
      const read = new HookCompiler(expressions).compile({
        ...hookOf({ url: 'https://acme.com' }),
        on: 'pull-request.opening',
        match: { paths: [path] },
        vars: {},
      });

      expect(read).toMatchObject({ ok: true });
    },
  );

  it('refuses an address that is too long, and counts no expression', () => {
    const start = 'https://acme.com/';

    expect(refused({ url: start.padEnd(8_192, 'x') })).toEqual([]);
    for (const url of [start.padEnd(8_193, 'x'), start.padEnd(3_000, 'é')]) {
      expect(refused({ url })).toEqual([
        'can have at most 8192 characters once it is encoded',
      ]);
    }
    expect(
      refused({
        url: `${start.padEnd(7_000, 'x')}\${{ "${'x'.repeat(1_900)}" }}`,
      }),
    ).toEqual([]);
  });

  it.each([
    { url: 'https://acme.com/@me?to=a@b.c' },
    { url: 'https://acme.com//a@b?next=https://a@b.c' },
    { url: ' HTTPS://acme.com' },
    { url: 'http://acme.internal:8443/x', ...network },
    { url: `\${{ vars.host }}/x` },
    { url: `https://\${{ vars.host }}/@me` },
    { url: `https://acme.com/\${{ "a//b@c" }}` },
    { url: 'https://acme.com', headers: { 'x-note': 'one\n' } },
    {
      url: 'https://acme.com',
      headers: { 'x-note': `\${{ event.tool +\n"x" }}` },
    },
  ])('takes %j', (request) => {
    expect(refused(request)).toEqual([]);
  });
});
