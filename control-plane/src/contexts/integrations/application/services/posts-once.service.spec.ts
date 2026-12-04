import type {
  CallAuth,
  IntegrationRuntimePort,
  PostResult,
} from '@integrations/application/ports/integration-runtime.port';
import { PostsOnce } from '@integrations/application/services/posts-once.service';
import { ActsAs } from '@integrations/domain/value-objects/acts-as.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { Integration } from '@integrations/domain/value-objects/integration.vo';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import {
  EveryScope,
  InMemoryEffects,
} from '@shared-kernel/application/ports/effects.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const SLACK = Integration.of({
  key: IntegrationKey.of('slack'),
  apiSpecs: ['mcp'],
  connectsOver: null,
  actsAs: ActsAs.team(),
});

const POSTED: PostResult = {
  kind: 'posted',
  marks: [{ kind: 'slack.thread', value: 'C1/1700.2' }],
};

const posting = (
  effects: InMemoryEffects,
  scope: string | null,
  answer: () => Promise<readonly PostResult[]> = async () => [POSTED],
) => {
  const post = vi.fn(answer);
  const posts = new PostsOnce(
    partial<IntegrationRuntimePort>({ post }),
    effects,
    new EveryScope(scope),
  );
  const callAuth = vi.fn(async () => partial<CallAuth>({}));

  return {
    post,
    callAuth,
    notify: () => posts.post([], SLACK, 'task.waiting', partial({}), callAuth),
  };
};

describe('PostsOnce', () => {
  it('posts once for a delivery of an event, and answers a repeat with the marks of the first post', async () => {
    const effects = new InMemoryEffects();
    await posting(effects, 'event:event_1:work.notify').notify();

    const again = posting(effects, 'event:event_1:work.notify');

    await expect(again.notify()).resolves.toEqual([POSTED]);
    expect(again.post).not.toHaveBeenCalled();
    expect(again.callAuth).not.toHaveBeenCalled();
  });

  it('posts again for another event', async () => {
    const effects = new InMemoryEffects();
    await posting(effects, 'event:event_1:work.notify').notify();

    const next = posting(effects, 'event:event_2:work.notify');
    await next.notify();

    expect(next.post).toHaveBeenCalledTimes(1);
  });

  it('posts again after the service refused a post', async () => {
    const effects = new InMemoryEffects();
    await expect(
      posting(effects, 'event:event_1:work.notify', async () => {
        throw new UpstreamError('posting to Slack', 'invalid_blocks', 400);
      }).notify(),
    ).rejects.toThrow('invalid_blocks');

    const again = posting(effects, 'event:event_1:work.notify');
    await again.notify();

    expect(again.post).toHaveBeenCalledTimes(1);
  });

  it('does not post again after a post that failed for a reason it cannot tell', async () => {
    const effects = new InMemoryEffects();
    await expect(
      posting(effects, 'event:event_1:work.notify', async () => {
        throw new Error('socket hang up');
      }).notify(),
    ).rejects.toThrow('socket hang up');

    const again = posting(effects, 'event:event_1:work.notify');

    await expect(again.notify()).resolves.toEqual([]);
    expect(again.post).not.toHaveBeenCalled();
  });

  it('does not post where an earlier post started and never ended', async () => {
    const effects = new InMemoryEffects();
    await effects.claim({
      scope: 'event:event_1:work.notify',
      key: 'post:slack:task.waiting',
      request: null,
    });

    const again = posting(effects, 'event:event_1:work.notify');

    await expect(again.notify()).resolves.toEqual([]);
    expect(again.post).not.toHaveBeenCalled();
  });

  it('posts each time outside the delivery of an event', async () => {
    const effects = new InMemoryEffects();
    await posting(effects, null).notify();
    const again = posting(effects, null);
    await again.notify();

    expect(again.post).toHaveBeenCalledTimes(1);
    expect(effects.rows.size).toBe(0);
  });
});
