import type { CalibrationFigures } from '@replays/domain/services/replay-calibration';
import type { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';

const REJUDGED_SIDES = ['accepted', 'sent-back', 'discordance'] as const;

type RejudgedSide = (typeof REJUDGED_SIDES)[number];

/** One reading of the judge's re-judging, with the station's claims and with the proposed ones, against its bar. */
export interface RejudgedReading {
  readonly side: RejudgedSide;
  readonly before: number | null;
  readonly after: number | null;
  readonly bar: number;
  /** Whether the bar is a most rather than a least. */
  readonly atMost: boolean;
  /** Whether the proposed claims meet the bar; null where the re-judging read nothing on the side. */
  readonly meets: boolean | null;
}

const reading = (
  side: RejudgedSide,
  before: number | null,
  after: number | null,
  bar: number,
  atMost: boolean,
): RejudgedReading => ({
  side,
  before,
  after,
  bar,
  atMost,
  meets: after === null ? null : atMost ? after <= bar : after >= bar,
});

/**
 * A judge-only change's result: a judge scores replays, not live runs, so no live verdict follows its merge, and the
 * re-judging that proved it up front is its result.
 */
export const judgeChangeResultOf = (
  before: CalibrationFigures,
  after: CalibrationFigures,
  standard: CalibrationStandard,
): readonly RejudgedReading[] => [
  reading(
    'accepted',
    before.success,
    after.success,
    standard.minSuccess,
    false,
  ),
  reading(
    'sent-back',
    before.sentBackSuccess,
    after.sentBackSuccess,
    standard.maxSentBackSuccess,
    true,
  ),
  reading(
    'discordance',
    before.discordance,
    after.discordance,
    standard.maxDiscordance,
    true,
  ),
];
