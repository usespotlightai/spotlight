import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { clockLeadMsOf } from '@maintenance/domain/value-objects/clock-lead';
import { spotlightTimeOf } from '@maintenance/domain/value-objects/correction-source';
import type {
  StationTheme,
  StationThemesPort,
} from '@replays/application/ports/station-themes.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

// Each correction's time is on Spotlight's clock, as the runs it is read against are (R11-P1-69).
export class StationThemes implements StationThemesPort {
  constructor(
    private readonly patterns: PatternRepository,
    private readonly corrections: Pick<CorrectionRepository, 'find'>,
    private readonly clock: ClockPort,
    private readonly wall: ClockPort,
  ) {}

  async at(
    lineId: LineId,
    stationId: StationId,
  ): Promise<readonly StationTheme[]> {
    const themed = (await this.patterns.ofLine(lineId, 'skip')).flatMap(
      (pattern) => {
        const { evidence } = pattern;

        if (
          evidence.source !== 'corrections' ||
          pattern.state === 'dismissed'
        ) {
          return [];
        }

        const members = evidence.members.filter((each) =>
          each.stationId.equals(stationId),
        );

        return members.length > 0 ? [{ pattern, members }] : [];
      },
    );
    const sources = new Map(
      (
        await this.corrections.find(
          themed.flatMap(({ members }) =>
            members.map((each) => each.correctionId),
          ),
        )
      ).map((each) => [each.id.value, each.source]),
    );
    const leadMs = clockLeadMsOf(this.clock.now(), this.wall.now());

    return themed.map(({ pattern, members }) => ({
      id: pattern.id.value,
      key: pattern.key,
      summary: pattern.summary,
      surfaced: pattern.state !== 'watching',
      corrections: members.map((each) => {
        const source = sources.get(each.correctionId.value);

        return {
          taskId: each.taskId.value,
          at: source
            ? spotlightTimeOf({ at: each.at, source }, leadMs)
            : each.at,
        };
      }),
    }));
  }
}
