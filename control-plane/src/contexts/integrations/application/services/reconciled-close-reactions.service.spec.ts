import { ReactionDeferredError } from '@integrations/application/errors/reaction-deferred.error';
import { ReconciledCloseReactions } from '@integrations/application/services/reconciled-close-reactions.service';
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
  closedAt: new Date('2026-11-30T22:59:00Z'),
};

const RAISED = partial<Happened>({ happening: 'github.pull_request.merged' });

const reactionsWith = (failure: DeliveryFailure | null) => {
  const react = vi.fn(async () => failure);
  const reconciledClose = vi.fn(() => [RAISED]);
  const logger = partial<LoggerPort>({ warn: vi.fn() });

  return {
    react,
    reconciledClose,
    logger,
    service: new ReconciledCloseReactions(
      { conflicted: () => [], rerunRefused: () => [], reconciledClose },
      { react },
      logger,
    ),
  };
};

describe('ReconciledCloseReactions', () => {
  it('hands work what the webhook of the close would have raised, once for its key', async () => {
    const { service, react, reconciledClose } = reactionsWith(null);

    await service.closed(WORKSPACE, CLOSE, 'github-reconciled-close:evt_1');

    expect(reconciledClose).toHaveBeenCalledWith(CLOSE);
    expect(react).toHaveBeenCalledWith(
      WORKSPACE,
      null,
      [RAISED],
      'github-reconciled-close:evt_1',
    );
  });

  it('fails, to be tried again, when work could not react yet, such as on a task it cannot load', async () => {
    const { service } = reactionsWith(DeliveryFailure.transient('busy'));

    await expect(
      service.closed(WORKSPACE, CLOSE, 'github-reconciled-close:evt_1'),
    ).rejects.toBeInstanceOf(ReactionDeferredError);
  });

  it('says so, and lets go, when work cannot react at all', async () => {
    const { service, logger } = reactionsWith(
      DeliveryFailure.permanent('no such line'),
    );

    await service.closed(WORKSPACE, CLOSE, 'github-reconciled-close:evt_1');

    expect(logger.warn).toHaveBeenCalled();
  });
});
