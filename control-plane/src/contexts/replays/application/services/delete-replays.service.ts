import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { StationCalibrationRepository } from '@replays/domain/repositories/station-calibration.repository';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export class DeleteReplays {
  constructor(
    private readonly sets: ReplaySetRepository,
    private readonly replays: ReplayRepository,
    private readonly candidates: CandidateRepository,
    private readonly calibrations: StationCalibrationRepository,
    private readonly transaction: TransactionPort,
  ) {}

  async setsOfTeam(teamId: TeamId): Promise<void> {
    for (const set of await this.sets.ofTeam(teamId)) {
      await this.transaction.inTransaction(() => this.sets.save(set.delete()));
    }
  }

  async candidatesOfTeam(teamId: TeamId): Promise<void> {
    for (const candidate of await this.candidates.ofTeam(teamId)) {
      await this.transaction.inTransaction(() =>
        this.candidates.save(candidate.delete()),
      );
    }
  }

  async calibrationsOfSet(setId: ReplaySetId): Promise<void> {
    for (const calibration of await this.calibrations.ofSet(setId)) {
      await this.transaction.inTransaction(() =>
        this.calibrations.save(calibration.delete()),
      );
    }
  }

  async replaysOfSet(setId: ReplaySetId): Promise<void> {
    for (const { id } of await this.replays.ofSet(setId)) {
      await this.transaction.inTransaction(async () => {
        // Its runs may be starting: a delete that only read it would be too late, and the runs would go on.
        const replay = await this.replays.locked(id);

        if (replay) {
          await this.replays.save(replay.delete());
        }
      });
    }
  }
}
