import type { JudgingWaitsPort } from '@replays/application/ports/judging-waits.port';
import type { RunsPort } from '@replays/application/ports/runs.port';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { ReplayEntry } from '@replays/domain/entities/replay-entry.entity';
import type { OwnWorkJudgmentRepository } from '@replays/domain/repositories/own-work-judgment.repository';
import type { RunWaitFact } from '@runs/application/ports/run-facts.port';
import { firstOf } from '@shared-kernel/domain/item-at';

export const CALIBRATION_WORK = ['judging', 'replay'] as const;

export type CalibrationWork = (typeof CALIBRATION_WORK)[number];

// Why a calibration's queued runs cannot start, and which of its work they do.
export interface CalibrationWait {
  readonly work: CalibrationWork;
  readonly wait: RunWaitFact;
}

// A run that waits for a host to pull it, or for room in a full pool, waits its turn and starts without anyone's help. Any other reason, a new one too, keeps it from starting.
const TAKES_ITS_TURN: readonly RunWaitFact['reason'][] = [
  'hosts-pull',
  'no-pool-has-room',
];

const awaitsJudge = (entry: ReplayEntry): boolean =>
  entry.judging?.pending === true ||
  entry.secondJudging?.pending === true ||
  entry.claimMarking;

export class CalibrationWaits {
  constructor(
    private readonly runs: Pick<RunsPort, 'waitsOf'>,
    private readonly judging: JudgingWaitsPort,
    private readonly ownWork: Pick<OwnWorkJudgmentRepository, 'ofReplays'>,
  ) {}

  // The oldest wait that keeps a run of the calibration from starting; null while its work goes on, waits its turn, or is paused at its ceiling.
  async of(replay: Replay): Promise<CalibrationWait | null> {
    if (replay.isPaused) {
      return null;
    }

    const ownWork = await this.ownWork.ofReplays([replay.id]);
    const judged = [
      ...replay.entries.flatMap((each) =>
        each.run && awaitsJudge(each) ? [each.run] : [],
      ),
      ...ownWork.flatMap((each) => (each.isPending ? [each.original] : [])),
    ];
    const [judging, replaying] = await Promise.all([
      this.judging.of(replay.workspaceId, judged),
      this.runs.waitsOf(replay.runsInFlight),
    ]);
    const stuck: CalibrationWait[] = [
      ...judging.map((wait) => ({ work: 'judging', wait }) as const),
      ...replaying.map((wait) => ({ work: 'replay', wait }) as const),
    ].filter(({ wait }) => !TAKES_ITS_TURN.includes(wait.reason));

    return (
      firstOf(
        stuck.sort(
          (one, other) => one.wait.since.getTime() - other.wait.since.getTime(),
        ),
      ) ?? null
    );
  }
}
