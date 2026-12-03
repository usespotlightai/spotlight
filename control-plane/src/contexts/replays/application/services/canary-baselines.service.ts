import type { CanaryPatternsPort } from '@replays/application/ports/canary-patterns.port';
import type { CanaryRunsPort } from '@replays/application/ports/canary-runs.port';
import type { RunSettlementsPort } from '@replays/application/ports/run-settlements.port';
import type { ReplayedStation } from '@replays/domain/aggregates/replay-set.aggregate';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import type { StationBaseline } from '@replays/domain/services/canary-horizon';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';

// How far back a station's live runs say how a canary there would go.
const BASELINE_DAYS = 14;

const DAY_MS = 24 * 60 * 60_000;

// How the station's live runs went over the last days: its volume, and its guards' rates on settled runs.
export class CanaryBaselines {
  constructor(
    private readonly runs: CanaryRunsPort,
    private readonly settlements: RunSettlementsPort,
    private readonly searches: SearchRepository,
    private readonly patterns: CanaryPatternsPort,
    private readonly clock: ClockPort,
  ) {}

  async of(
    station: ReplayedStation,
    searchId: SearchId,
  ): Promise<StationBaseline> {
    const since = new Date(this.clock.now().getTime() - BASELINE_DAYS * DAY_MS);
    const live = await this.runs.liveAt(station.stationId, since);
    const settled = [
      ...(await this.settlements.of(live.map((each) => each.runId))).values(),
    ].filter((each) => each.settled);
    const search = await this.searches.find(searchId);
    const askNames = search?.asks.map((each) => each.name.value) ?? [];
    const pattern =
      askNames.length === 0 || live.length === 0
        ? null
        : await this.patterns.read({
            workspaceId: station.workspaceId.value,
            teamId: station.teamId.value,
            askNames,
            runs: live,
          });
    const shown =
      pattern?.from === 'signal'
        ? [...pattern.shown.values()].filter((each) => each !== null)
        : null;

    return {
      runsPerDay: live.length / BASELINE_DAYS,
      runs: live.length,
      sentBackOrHeld: {
        count: settled.filter((each) => each.sentBackOrHeld).length,
        of: settled.length,
      },
      checkFailed: {
        count: settled.filter((each) => each.checkFailed).length,
        of: settled.length,
      },
      pattern:
        shown && shown.length > 0
          ? { count: shown.filter(Boolean).length, of: shown.length }
          : null,
    };
  }
}
