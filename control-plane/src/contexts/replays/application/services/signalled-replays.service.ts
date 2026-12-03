import type { PatternSignalsPort } from '@replays/application/ports/pattern-signals.port';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import {
  type PatternDrop,
  patternDropOf,
  type SignalledRun,
} from '@replays/domain/services/pattern-recurrence';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplayOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

// The ended runs of a search's replays, scored on the per-run signal of the pattern it aims at; a run that left nothing to tell is left out.
export class SignalledReplays {
  constructor(
    private readonly signals: PatternSignalsPort,
    private readonly logger: LoggerPort,
  ) {}

  // Null when the runs could not be scored now; the caller tries again later.
  async of(
    search: Search,
    replay: ReplayOutcome | null,
  ): Promise<readonly SignalledRun[] | null> {
    const { aim } = search;
    const ran = (replay?.entries ?? []).flatMap((each) =>
      each.hasEnded && each.run !== null
        ? [{ run: each.run, taskId: each.taskId }]
        : [],
    );

    if (aim === null || ran.length === 0) {
      return [];
    }

    try {
      const scored = await this.signals.scored({
        workspaceId: search.workspaceId.value,
        teamId: search.teamId.value,
        code: aim.code,
        runs: ran.map((each) => ({
          runId: each.run.value,
          taskId: each.taskId.value,
        })),
      });

      return ran.flatMap((each) => {
        const signal = scored.get(each.run.value);

        return signal === 'shown' || signal === 'clear'
          ? [{ taskId: each.taskId, shown: signal === 'shown' }]
          : [];
      });
    } catch (error) {
      this.logger.warn(
        { err: error, searchId: search.id.value },
        'The runs of a pattern search could not be scored on its signal. Spotlight tries again later.',
      );

      return null;
    }
  }

  /**
   * How far each candidate cut the pattern against the seed on the pattern's
   * tasks both replayed: on its held-out replay once it has one, else on its
   * searched replay. Null when the runs could not be scored now.
   */
  async dropsOf(
    search: Search,
    outcomes: readonly ReplayOutcome[],
  ): Promise<ReadonlyMap<string, PatternDrop> | null> {
    const { aim } = search;

    if (aim === null) {
      return new Map();
    }

    const signalledOf = (replayId: ReplayId) =>
      this.of(
        search,
        outcomes.find((each) => each.id.equals(replayId)) ?? null,
      );
    const seed = await signalledOf(search.seed.replay.replayId);
    const drops = new Map<string, PatternDrop>();

    if (seed === null) {
      return null;
    }

    for (const proposal of search.proposals) {
      const heldOut = search.heldOut.find((each) =>
        each.candidateId.equals(proposal.candidateId),
      );
      const runs = await signalledOf(
        heldOut ? heldOut.replay.replayId : proposal.replay.replayId,
      );

      if (runs === null) {
        return null;
      }

      drops.set(proposal.candidateId.value, patternDropOf(aim, seed, runs));
    }

    return drops;
  }
}
