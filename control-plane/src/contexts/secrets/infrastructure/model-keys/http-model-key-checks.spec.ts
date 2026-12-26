import { ModelKey } from '@secrets/domain/value-objects/model-key.vo';
import { HttpModelKeyChecks } from '@secrets/infrastructure/model-keys/http-model-key-checks';
import { RecordingLogger } from '@secrets/testing/secrets.fakes.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const ANTHROPIC = 'sk-ant-api03-not-a-real-key';
const OPENAI = 'sk-proj-not-a-real-key';

const checking = (answer: () => Promise<Response>) => {
  const fetch = vi.fn<typeof globalThis.fetch>(answer);
  const logger = new RecordingLogger();
  const checks = new HttpModelKeyChecks(fetch, logger);

  return {
    fetch,
    logger,
    check: (raw = ANTHROPIC) => checks.check(ModelKey.of(raw)),
  };
};

const answering = (status: number) =>
  checking(async () => new Response('{}', { status }));

describe('HttpModelKeyChecks', () => {
  it.each([
    [
      ANTHROPIC,
      'https://api.anthropic.com/v1/models',
      { 'x-api-key': ANTHROPIC, 'anthropic-version': '2023-06-01' },
    ],
    [
      OPENAI,
      'https://api.openai.com/v1/models',
      { authorization: `Bearer ${OPENAI}` },
    ],
  ])('asks the provider of %s for its models', async (raw, url, headers) => {
    const { check, fetch } = answering(200);

    await expect(check(raw)).resolves.toBe('accepted');
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      url,
      expect.objectContaining({ headers, redirect: 'error' }),
    );
  });

  it.each([
    [401, 'refused'],
    [403, 'no-models'],
    [429, 'unanswered'],
    [500, 'unanswered'],
  ])('reads %s as %s', async (status, verdict) => {
    await expect(answering(status).check()).resolves.toBe(verdict);
  });

  it('does not know when the provider cannot be reached, and logs no key', async () => {
    const { check, logger } = checking(async () => {
      throw new TypeError('fetch failed');
    });

    await expect(check()).resolves.toBe('unanswered');
    expect(logger.warned).toEqual([
      { provider: 'anthropic', reason: 'fetch failed' },
    ]);
  });
});
