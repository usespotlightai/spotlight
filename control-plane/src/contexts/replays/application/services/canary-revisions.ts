import {
  pauseBefore,
  REPLAY_REVISION_ATTEMPTS,
} from '@replays/application/services/replay-revisions';
import type { Canary } from '@replays/domain/aggregates/canary.aggregate';
import { CanaryVersionConflictError } from '@replays/domain/exceptions/canary-version-conflict.error';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';

// As reviseReplay, but in no transaction of its own: what a canary's change is decided by may call out. Null once the canary is gone.
export const reviseCanary = async (
  canaries: Pick<CanaryRepository, 'find' | 'save'>,
  clock: ClockPort,
  loaded: Canary,
  change: (canary: Canary) => Promise<Canary>,
): Promise<Canary | null> => {
  let found: Canary | null = loaded;

  for (let attempt = 1; ; attempt++) {
    if (attempt > 1) {
      await clock.sleep(pauseBefore(attempt));
      found = await canaries.find(loaded.id);
    }

    if (!found) {
      return null;
    }

    const changed = await change(found);

    if (changed === found) {
      return found;
    }

    try {
      await canaries.save(changed);
      return changed;
    } catch (error) {
      if (
        !(error instanceof CanaryVersionConflictError) ||
        attempt >= REPLAY_REVISION_ATTEMPTS
      ) {
        throw error;
      }
    }
  }
};
