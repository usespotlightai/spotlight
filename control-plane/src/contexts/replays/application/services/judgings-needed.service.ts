import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import {
  comparisonLeftBy,
  leftByItsSearch,
  readByItsReplayAlone,
} from '@replays/domain/services/judging-needed';
import type { JudgingAttempt } from '@replays/domain/value-objects/judging-attempt';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

// Reads whether anybody still needs a judging that was asked for.
export class JudgingsNeeded {
  constructor(
    private readonly replays: Pick<ReplayRepository, 'ranAs'>,
    private readonly searches: Pick<SearchRepository, 'find'>,
  ) {}

  async needed(run: RunId, attempt: JudgingAttempt): Promise<boolean> {
    const replay = readByItsReplayAlone(attempt)
      ? await this.replays.ranAs(run)
      : null;

    return (
      !replay?.searchId ||
      replay.endedAt === null ||
      !leftByItsSearch(
        replay,
        await this.searches.find(replay.searchId),
        attempt,
      )
    );
  }

  // Whether anybody still reads how the run compares with another one.
  async comparisonNeeded(run: RunId): Promise<boolean> {
    const replay = await this.replays.ranAs(run);

    return (
      !replay?.searchId ||
      !comparisonLeftBy(await this.searches.find(replay.searchId))
    );
  }
}
