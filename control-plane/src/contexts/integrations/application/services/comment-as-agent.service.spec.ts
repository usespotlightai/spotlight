import type { InboxLinksPort } from '@integrations/application/ports/inbox-links.port';
import { CommentAsAgent } from '@integrations/application/services/comment-as-agent.service';
import { SaysOnce } from '@integrations/application/services/says-once.service';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import {
  EveryScope,
  InMemoryEffects,
} from '@shared-kernel/application/ports/effects.fake-spec';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const PAGE = 'https://github.com/acme/api/issues/3';

const SAID = {
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  agent: { name: 'Juno' },
  body: 'Time zones.',
  chatId: 'chat_1',
};

const commenting = () => {
  const comment = vi.fn(async (_at: object, _body: string) => {});
  const warn = vi.fn();

  return {
    comment,
    warn,
    service: new CommentAsAgent(
      { comment },
      partial<InboxLinksPort>({
        chat: async () => 'https://spotlight.example/chat_1',
      }),
      new SaysOnce(
        new InMemoryEffects(),
        new EveryScope('delivery_1'),
        partial<LoggerPort>({ warn }),
      ),
    ),
  };
};

describe('CommentAsAgent', () => {
  it('writes on the page under the name of the agent, once', async () => {
    const { service, comment } = commenting();

    await service.on(PAGE, SAID);
    await service.on(PAGE, SAID);

    expect(comment).toHaveBeenCalledOnce();
    expect(comment.mock.calls[0]).toMatchObject([
      { repository: { value: 'acme/api' }, number: 3 },
      '**Juno**\n\nTime zones.\n\n[Open in Spotlight](https://spotlight.example/chat_1)',
    ]);
  });

  it('cuts what is too long for GitHub, and keeps the link', async () => {
    const { service, comment } = commenting();

    await service.on(PAGE, { ...SAID, body: 'a'.repeat(100_000) });

    const text = comment.mock.calls[0]?.[1] ?? '';

    expect(text.length).toBeLessThan(65_536);
    expect(text).toContain('…\n\n[Open in Spotlight]');
  });

  it('writes nothing without words, or on a page that is no issue or pull request', async () => {
    const { service, comment } = commenting();

    await service.on(PAGE, { ...SAID, body: ' ' });
    await service.on('https://github.com/acme/api', SAID);
    expect(comment).not.toHaveBeenCalled();
  });

  it('comes back once the limit of GitHub resets, and logs a refusal', async () => {
    const { service, comment, warn } = commenting();
    const limit = new UpstreamLimitError('commenting', new Date());

    comment.mockRejectedValueOnce(limit);
    await expect(service.on(PAGE, SAID)).rejects.toBe(limit);

    comment.mockRejectedValueOnce(
      new UpstreamError('commenting', 'too long', 422, false),
    );
    await service.on(PAGE, SAID);
    expect(warn).toHaveBeenCalledOnce();

    await service.on(PAGE, SAID);
    expect(comment).toHaveBeenCalledTimes(3);
  });

  it('does not write again where the first may have arrived', async () => {
    const { service, comment, warn } = commenting();

    comment.mockRejectedValueOnce(new Error('The operation timed out'));
    await service.on(PAGE, SAID);
    await service.on(PAGE, SAID);

    expect(comment).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
