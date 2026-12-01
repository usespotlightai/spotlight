import { ReactionDeferredError } from '@integrations/application/errors/reaction-deferred.error';
import { UnreportedCloseReactions } from '@integrations/application/services/unreported-close-reactions.service';
import { DeliveryFailure } from '@integrations/domain/value-objects/delivery-failure.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { Happened } from '@work/application/contracts/happenings.contract';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');

const CLOSE = {
  pullRequest: 'https://github.com/acme/api/pull/66',
  merged: true,
};

const RAISED = partial<Happened>({ happening: 'github.pull_request.merged' });

const reactionsWith = (failure: DeliveryFailure | null) => {
  const react = vi.fn(async () => failure);
  const closedUnreported = vi.fn(() => [RAISED]);
  const logger = partial<LoggerPort>({ warn: vi.fn() });

  return {
    react,
    closedUnreported,
    logger,
    service: new UnreportedCloseReactions(
      { conflicted: () => [], closedUnreported },
      { react },
      logger,
    ),
  };
};

describe('UnreportedCloseReactions', () => {
  it('hands work what the webhook of the close would have raised, once for its key', async () => {
    const { service, react, closedUnreported } = reactionsWith(null);

    await service.closed(WORKSPACE, CLOSE, 'github-unreported-close:evt_1');

    expect(closedUnreported).toHaveBeenCalledWith(CLOSE);
    expect(react).toHaveBeenCalledWith(
      WORKSPACE,
      null,
      [RAISED],
      'github-unreported-close:evt_1',
    );
  });

  it('fails, to be tried again, when work could not react yet, such as on a task it cannot load', async () => {
    const { service } = reactionsWith(DeliveryFailure.transient('busy'));

    await expect(
      service.closed(WORKSPACE, CLOSE, 'github-unreported-close:evt_1'),
    ).rejects.toBeInstanceOf(ReactionDeferredError);
  });

  it('says so, and lets go, when work cannot react at all', async () => {
    const { service, logger } = reactionsWith(
      DeliveryFailure.permanent('no such line'),
    );

    await service.closed(WORKSPACE, CLOSE, 'github-unreported-close:evt_1');

    expect(logger.warn).toHaveBeenCalled();
  });
});
