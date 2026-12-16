import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { aSurfacedPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import type { CorrectionSource } from '@maintenance/domain/value-objects/correction-source';
import { StationThemes } from '@maintenance/infrastructure/acl/station-themes.adapter';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { describe, expect, it } from 'vitest';

const DAY_MS = 24 * 60 * 60 * 1_000;
// GitHub stamped the review then; a run that ended then on the dev stack's clock ended 29 days later by Spotlight's.
const ON_GITHUB = new Date('2026-12-10T19:42:44.000Z');
const WALL_NOW = new Date('2026-12-16T00:00:00.000Z');

const clockAt = (now: Date): ClockPort => ({
  now: () => now,
  sleep: async () => undefined,
});

const themesWith = (
  sources: ReadonlyMap<string, CorrectionSource>,
  leadMs: number,
) =>
  new StationThemes(
    partial<PatternRepository>({
      ofLine: async () => [aSurfacedPattern('pat', ON_GITHUB)],
    }),
    {
      find: async (ids) =>
        ids.flatMap((each) => {
          const source = sources.get(each.value);

          return source
            ? [partial<Correction>({ id: CorrectionId.of(each.value), source })]
            : [];
        }),
    },
    clockAt(new Date(WALL_NOW.getTime() + leadMs)),
    clockAt(WALL_NOW),
  );

const timesOf = async (themes: StationThemes): Promise<readonly Date[]> => {
  const found = await themes.at(
    LineId.of('line_1'),
    StationId.of('station_build'),
  );

  return found.flatMap((theme) => theme.corrections.map((each) => each.at));
};

describe('the corrections a station theme reads (R11-P1-69)', () => {
  it("moves a review GitHub stamped onto Spotlight's clock, 29 days ahead, and leaves Spotlight's own times", async () => {
    expect(
      await timesOf(
        themesWith(
          new Map([
            ['pat_1', 'review-comment'],
            ['pat_2', 'sent-back'],
            ['pat_3', 'message'],
          ]),
          29 * DAY_MS,
        ),
      ),
    ).toEqual([new Date('2027-01-08T19:42:44.000Z'), ON_GITHUB, ON_GITHUB]);
  });

  it('keeps every time where both clocks agree', async () => {
    expect(
      await timesOf(
        themesWith(
          new Map([
            ['pat_1', 'review-comment'],
            ['pat_2', 'message'],
          ]),
          0,
        ),
      ),
    ).toEqual([ON_GITHUB, ON_GITHUB, ON_GITHUB]);
  });
});
