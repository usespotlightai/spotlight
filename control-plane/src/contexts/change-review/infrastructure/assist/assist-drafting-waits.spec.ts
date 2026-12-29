import type { OrderedAssistSessions } from '@assist/application/ports/assist-session-waits.port';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { DraftingRound } from '@change-review/domain/value-objects/drafting-round.vo';
import { AssistDraftingWaits } from '@change-review/infrastructure/assist/assist-drafting-waits';
import type { QueuedWaitFact } from '@runs/application/ports/queued-waits.port';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const SINCE = new Date('2026-12-23T10:00:00.000Z');

const UNTIL = new Date('2026-12-23T14:00:00.000Z');

const reading = (waits: readonly QueuedWaitFact[]) => {
  const asked: OrderedAssistSessions[] = [];

  return {
    asked,
    waits: new AssistDraftingWaits({
      waitsOf: async (sessions) => {
        asked.push(sessions);
        return waits;
      },
    }),
  };
};

const ROUND = DraftingRound.draft(ChangeStackId.of('stack_1'), 2);

const WORKSPACE = WorkspaceId.of('ws_1');

describe('AssistDraftingWaits', () => {
  it('asks for the session of this round alone, and says nothing when no run of it waits', async () => {
    const { asked, waits } = reading([]);

    expect(await waits.of(WORKSPACE, ROUND)).toBeNull();
    expect(asked).toEqual([
      {
        workspaceId: 'ws_1',
        purpose: 'change-review.change-stack',
        keys: ['stack_1:draft:2'],
      },
    ]);
  });

  it('passes on all that the reason names', async () => {
    const { waits } = reading([
      {
        itsTurn: false,
        reason: 'hosts-offline',
        since: SINCE,
        quiet: { hosts: ['build-box'], since: SINCE },
        image: RunnerImage.of('ghcr.io/acme/runner:main'),
        until: UNTIL,
        harness: HarnessId.of('claude-code'),
      },
    ]);

    expect(await waits.of(WORKSPACE, ROUND)).toEqual({
      reason: 'hosts-offline',
      quiet: { hosts: ['build-box'], since: SINCE.toISOString() },
      image: 'ghcr.io/acme/runner:main',
      until: UNTIL.toISOString(),
      harness: 'claude-code',
    });
  });
});
