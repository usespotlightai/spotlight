import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type {
  StationTheme,
  StationThemesPort,
} from '@replays/application/ports/station-themes.port';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export class StationThemes implements StationThemesPort {
  constructor(private readonly patterns: PatternRepository) {}

  async at(
    lineId: LineId,
    stationId: StationId,
  ): Promise<readonly StationTheme[]> {
    return (await this.patterns.ofLine(lineId, 'skip')).flatMap((pattern) => {
      const { evidence } = pattern;

      if (evidence.source !== 'corrections' || pattern.state === 'dismissed') {
        return [];
      }

      const corrections = evidence.members
        .filter((each) => each.stationId.equals(stationId))
        .map((each) => ({ taskId: each.taskId.value, at: each.at }));

      return corrections.length > 0
        ? [
            {
              key: pattern.key,
              summary: pattern.summary,
              surfaced: pattern.state !== 'watching',
              corrections,
            },
          ]
        : [];
    });
  }
}
