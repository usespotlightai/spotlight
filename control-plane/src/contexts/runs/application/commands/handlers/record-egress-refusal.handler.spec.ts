import { RecordEgressRefusalCommand } from '@runs/application/commands/egress.commands';
import {
  NOW,
  runOf,
  SHARED_TOKEN,
  sharedEgress,
} from '@runs/application/commands/handlers/egress-handlers.fake-spec';
import { RecordEgressRefusalHandler } from '@runs/application/commands/handlers/record-egress-refusal.handler';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const refusing = () => {
  const egress = sharedEgress(
    Object.fromEntries([runOf('waiting', 'run_1', null)]),
  );
  const refused = vi.fn(async () => {});

  return {
    refused,
    handler: new RecordEgressRefusalHandler(
      { ...egress, refused },
      partial<ClockPort>({ now: () => NOW }),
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
});
