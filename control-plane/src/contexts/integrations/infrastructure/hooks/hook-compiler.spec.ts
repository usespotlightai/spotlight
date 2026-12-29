import { HookCompiler } from '@integrations/infrastructure/hooks/hook-compiler';
import { compileHook } from '@integrations/infrastructure/hooks/hook.compile';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { describe, expect, it } from 'vitest';

const expressions = new CelExpressionEngine();

const NO_SCHEME =
  'must start with https://. Use http:// only for requests that a host in the team’s network sends';
const PASSWORD =
  'must not have a user or a password in it, because Spotlight cannot send such a request. To know that a request comes from Spotlight, let the receiver check its signature or its OIDC token';
const HTTPS = 'must be https unless sent from the team’s network';
const NO_ADDRESS =
  'is not a complete address. Check the host and the port, as in https://acme.com:8443/hooks';
const NO_ADDRESS_WITH_PASSWORD =
  'is not a complete address. Check the host and the port, as in https://acme.com:8443/hooks. In a password, write / as %2F, ? as %3F and # as %23';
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

  return (read.ok ? read.refusedOnSaving : read.problems).map(
    (each) => each.reason,
  );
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
    [{ url: `https://user:pa55@acme.com:\${{ vars.host }}/` }, PASSWORD],
    [{ url: `http://\${{ vars.host }}/x` }, HTTPS],
    [{ url: `HTTP:\${{ vars.host }}/x` }, HTTPS],
    [{ url: 'https://' }, NO_ADDRESS],
    [{ url: 'http://', ...network }, NO_ADDRESS],
    [{ url: 'https://acme .com/x' }, NO_ADDRESS],
    [{ url: 'https://acme.com:99999/' }, NO_ADDRESS],
    [{ url: 'https://a<b.com/' }, NO_ADDRESS],
    [
      { url: 'http://user:p/a@acme.internal/', ...network },
      NO_ADDRESS_WITH_PASSWORD,
    ],
    [{ url: `https://\${{ vars.host }} .com/` }, NO_ADDRESS],
    [{ url: `https://\${{ vars.host }} /x` }, NO_ADDRESS],
    [{ url: `https://acme .com/\${{ vars.host }}` }, NO_ADDRESS],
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
    [
      { url: 'https://acme.com', headers: { 'x-note': 'one\rtwo' } },
      LINE_BREAK,
    ],
  ])('refuses %j where it is saved', (request, reason) => {
    expect(refused(request)).toEqual([reason]);
    expect(compileHook(hookOf(request), expressions).ok).toBe(true);
    expect(reason).not.toContain('pa55');
  });

  it('names all that is wrong at once', () => {
    const read = new HookCompiler(expressions).compile({
      ...hookOf({
        url: `http://user:pa55@acme.com/\${{ vars.host }}`,
        headers: { 'x-note': 'one\ntwo' },
      }),
      on: 'pull-request.opening',
      when: 'event.nobody',
      match: { paths: ['db/**', './docs/'] },
    });

    expect(
      read.ok ? [] : read.problems.map((each) => each.field.rendered),
    ).toEqual([
      'when',
      'match.paths[1]',
      'steps[0].request.url',
      'steps[0].request.url',
      'steps[0].request.headers.x-note',
    ]);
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

      expect(read).toMatchObject({ ok: true, refusedOnSaving: [] });
    },
  );

  it('refuses an address that is too long, and counts only one that is known as a whole', () => {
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
    expect(
      refused({ url: `${start.padEnd(8_300, 'x')}/\${{ vars.host }}` }),
    ).toEqual([]);
  });

  it.each([
    { url: 'https://acme.com/@me?to=a@b.c' },
    { url: 'https://acme.com//a@b?next=https://a@b.c' },
    { url: ' HTTPS://acme.com' },
    { url: 'http://acme.internal:8443/x', ...network },
    { url: 'http://user:pa55@acme.internal', ...network },
    { url: 'https://user:pa 55@acme.com', ...network },
    { url: `https://user:\${{ vars.host }}@acme.com`, ...network },
    { url: `http://\${{ vars.host }}/x`, ...network },
    { url: `https://acme.com:\${{ vars.host }}/?to=https://a@b.c` },
    { url: `https://[\${{ vars.host }}]/x` },
    { url: `https://\${{ vars.host }}/a b` },
    { url: `https://\${{ vars.host }} ` },
    { url: `https://acme.com \${{ vars.host }}` },
    { url: `https://my user:\${{ vars.host }}@acme.com/`, ...network },
    { url: 'http://user:p%2Fa@acme.internal/', ...network },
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
