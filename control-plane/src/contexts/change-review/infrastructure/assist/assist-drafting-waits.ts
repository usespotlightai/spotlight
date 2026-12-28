import type { AssistSessionWaitsPort } from '@assist/application/ports/assist-session-waits.port';
import type { StackWaitDto } from '@change-review/application/dto/change-stack.dto';
import type { DraftingWaitsPort } from '@change-review/application/ports/drafting-waits.port';
import type { DraftingRound } from '@change-review/domain/value-objects/drafting-round.vo';
import {
  DRAFTING_PURPOSE,
  draftingKeyOf,
} from '@change-review/infrastructure/assist/assist-rounds';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class AssistDraftingWaits implements DraftingWaitsPort {
  constructor(private readonly sessions: AssistSessionWaitsPort) {}

  // By the key the session was ordered under, so that of an earlier try is not read.
  async of(
    workspaceId: WorkspaceId,
    round: DraftingRound,
  ): Promise<StackWaitDto | null> {
    const wait = firstOf(
      await this.sessions.waitsOf({
        workspaceId: workspaceId.value,
        purpose: DRAFTING_PURPOSE,
        keys: [draftingKeyOf(round)],
      }),
    );

    return wait
      ? {
          reason: wait.reason,
          until: wait.until?.toISOString() ?? null,
          quiet: wait.quiet && {
            hosts: wait.quiet.hosts,
            since: wait.quiet.since?.toISOString() ?? null,
          },
          image: wait.image?.value ?? null,
          harness: wait.harness?.value ?? null,
        }
      : null;
  }
}
