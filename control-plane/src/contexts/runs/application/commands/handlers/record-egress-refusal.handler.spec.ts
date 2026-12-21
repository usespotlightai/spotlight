import { RecordEgressRefusalCommand } from '@runs/application/commands/egress.commands';
import {
  NOW,
  runOf,
  SHARED_TOKEN,
  sharedEgress,
} from '@runs/application/commands/handlers/egress-handlers.fake-spec';
import { RecordEgressRefusalHandler } from '@runs/application/commands/handlers/record-egress-refusal.handler';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const refusing = (
  refused: (
    proxyCredential: string,
    at: Date,
  ) => Promise<void> = async () => {},
) => {
  const egress = sharedEgress(
    Object.fromEntries([runOf('waiting', 'run_1', null)]),
  );
  const keeps = vi.fn(refused);
  const error = vi.fn();

  return {
    refused: keeps,
    error,
    handler: new RecordEgressRefusalHandler(
      { ...egress, refused: keeps },
      partial<ClockPort>({ now: () => NOW }),
      partial<LoggerPort>({ error }),
    ),
  };
};

describe('RecordEgressRefusalHandler', () => {
  it('keeps the refusal with the runner of the proxy credential when Spotlight does not know the egress token', async () => {
    const { handler, refused } = refusing();

    await handler.execute(new RecordEgressRefusalCommand('wrong', 'waiting'));

    expect(refused).toHaveBeenCalledWith('waiting', NOW);
  });

  it('keeps nothing when the egress may serve the runner after all', async () => {
    const { handler, refused } = refusing();

    await handler.execute(
      new RecordEgressRefusalCommand(SHARED_TOKEN, 'waiting'),
    );

    expect(refused).not.toHaveBeenCalled();
  });

  it('logs, and does not throw, when the refusal cannot be kept, so the egress is still answered 401', async () => {
    const { handler, error } = refusing(async () => {
      throw new Error('database down');
    });

    await expect(
      handler.execute(new RecordEgressRefusalCommand('wrong', 'waiting')),
    ).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledOnce();
  });
});
