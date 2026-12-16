import type { LinesPort } from '@replays/application/ports/lines.port';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ControlSizing } from '@replays/domain/value-objects/candidate-proof';
import type { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { DEFAULT_CATASTROPHE_MARGIN } from '@replays/domain/value-objects/search-policy.vo';

// What a search's candidates are held to: the A/A sizing of the live config, and the regression limit sized on it.
export class SearchThresholds {
  constructor(
    private readonly sets: ReplaySetRepository,
    private readonly lines: LinesPort,
    private readonly calibrations: ReplayCalibrations,
  ) {}

  // Sized when the search picks: the A/A reading of the live config, the line's margin and the search's repeats.
  async sizingOf(search: Search): Promise<ControlSizing> {
    const { lineId, stationId } = search.station;
    const set = await this.sets.find(search.setId);
    const margin =
      (await this.lines.stationSettings(lineId, stationId))?.search
        ?.catastropheMargin ?? DEFAULT_CATASTROPHE_MARGIN;

    return this.calibrations.controlSizingOf(
      set ? await this.calibrations.statusOf(set) : null,
      margin,
      { candidate: search.budget.repeats, seed: search.budget.seedRepeats },
    );
  }

  // The threshold the pick holds candidates to: a written limit, else what the measured A/A noise allows on the split's tasks, else none.
  thresholdOf(
    search: Search,
    threshold: ReplayThreshold | null,
    sizing: ControlSizing,
  ): ReplayThreshold | null {
    const discordance = sizing.assumed ? null : sizing.discordance;

    return (
      threshold?.sizedOn(
        search.split.searchedTasks + search.split.heldOutTasks,
        discordance === null
          ? null
          : {
              discordance,
              repeats: {
                candidate: search.budget.repeats,
                seed: search.budget.seedRepeats,
              },
            },
      ) ?? null
    );
  }
}
