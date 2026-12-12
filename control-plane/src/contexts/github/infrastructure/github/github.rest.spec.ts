import { answered, call } from '@github/infrastructure/github/github.rest';
import { BackgroundWork } from '@platform/workers/background-work';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-12T00:20:00.000Z');
const RESET = new Date('2026-12-12T01:22:00.000Z');

const quotaHeaders = (remaining: number, reset = RESET) => ({
  'x-ratelimit-limit': '5000',
  'x-ratelimit-remaining': String(remaining),
  'x-ratelimit-reset': String(reset.getTime() / 1_000),
  'x-ratelimit-resource': 'core',
});

let left: number[] = [];
let sent = 0;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  sent = 0;
  vi.stubGlobal('fetch', async () => {
    sent += 1;
    return new Response('{}', {
      status: 200,
      headers: quotaHeaders(left.shift() ?? 4_000),
    });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a background read’s share of GitHub’s allowance', () => {
  it('stops calling once what is left nears the calls kept for live work, until the reset', async () => {
    left = [1_001, 1_000];
    const background = (token: string) =>
      BackgroundWork.run(() => call('/repos/acme/api/activity', token));

    await background('tok_kept');
    await background('tok_kept');
    await expect(background('tok_kept')).rejects.toBeInstanceOf(
      UpstreamLimitError,
    );
    await expect(background('tok_kept')).rejects.toMatchObject({
      resetsAt: RESET,
      retryable: true,
    });
    expect(sent).toBe(2);

    vi.setSystemTime(RESET);
    await background('tok_kept');

    expect(sent).toBe(3);
  });

  it('leaves live work the calls kept for it, and other installations their own allowance', async () => {
    left = [10];

    await BackgroundWork.run(() => call('/repos/acme/api/pulls', 'tok_live'));
    await call('/repos/acme/api/pulls', 'tok_live');
    await BackgroundWork.run(() => call('/repos/acme/api/pulls', 'tok_other'));

    expect(sent).toBe(3);
  });
});

describe('a live call once the allowance is spent', () => {
  it('stops calling GitHub until the reset, rather than being refused for each call', async () => {
    left = [0];

    await call('/repos/acme/api/pulls', 'tok_spent');
    await expect(
      call('/repos/acme/api/pulls', 'tok_spent'),
    ).rejects.toMatchObject({ resetsAt: RESET, retryable: true });
    await call('/repos/acme/api/pulls', 'tok_other_live');
    expect(sent).toBe(2);

    vi.setSystemTime(RESET);
    await call('/repos/acme/api/pulls', 'tok_spent');

    expect(sent).toBe(3);
  });
});

describe('a call GitHub refused for its limit', () => {
  const refused = (status: number, headers: Record<string, string>) =>
    answered(
      new Response(
        JSON.stringify({
          message:
            'API rate limit exceeded for installation ID 167012490. If you reach out to GitHub Support for help, please include the request ID.',
        }),
        { status, headers },
      ),
      'GitHub would not open the pull request',
    );

  it('says in one sentence when the limit resets', async () => {
    const error = await refused(403, quotaHeaders(0)).catch(
      (thrown: unknown) => thrown,
    );

    expect(error).toBeInstanceOf(UpstreamLimitError);
    expect(error).toMatchObject({
      resetsAt: RESET,
      status: 403,
      retryable: true,
      message:
        'GitHub would not open the pull request: the API limit resets at 01:22 UTC',
    });
  });

  it('waits what GitHub names for a limit of the moment, else a minute', async () => {
    await expect(refused(403, { 'retry-after': '30' })).rejects.toMatchObject({
      resetsAt: new Date(NOW.getTime() + 30_000),
    });
    await expect(refused(429, {})).rejects.toMatchObject({
      resetsAt: new Date(NOW.getTime() + 60_000),
    });
  });

  it('is no limit when GitHub refuses for another reason', async () => {
    const error = await answered(
      new Response(JSON.stringify({ message: 'Resource not accessible' }), {
        status: 403,
        headers: quotaHeaders(4_000),
      }),
      'GitHub would not open the pull request',
    ).catch((thrown: unknown) => thrown);

    expect(error).not.toBeInstanceOf(UpstreamLimitError);
    expect(error).toBeInstanceOf(UpstreamError);
    expect(error).toMatchObject({ retryable: false });
  });
});
