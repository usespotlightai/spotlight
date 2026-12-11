import type { StationConfigs } from '@replays/application/services/station-configs.service';
import type { ConfigPullRequestClosed } from '@replays/domain/events/config-pull-request-closed.event';
import type { ConfigPullRequestMerged } from '@replays/domain/events/config-pull-request-merged.event';
import type { ConfigPullRequestReopened } from '@replays/domain/events/config-pull-request-reopened.event';
import type { ConfigPullRequestReverted } from '@replays/domain/events/config-pull-request-reverted.event';
import type { SearchEnded } from '@replays/domain/events/search-ended.event';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import type { StationSearchScheduleRepository } from '@replays/domain/repositories/station-search-schedule.repository';
import { refundedRequestsOf } from '@replays/domain/services/refunded-requests';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export class SearchSchedules {
  constructor(
    private readonly schedules: StationSearchScheduleRepository,
    private readonly searches: SearchRepository,
    private readonly configs: StationConfigs,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  alerted(stationId: StationId): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const schedule = await this.schedules.locked(stationId);

      if (schedule) {
        await this.schedules.save(schedule.alerted(this.clock.now()));
      }
    });
  }

  async improved(event: ConfigPullRequestMerged): Promise<void> {
    if (!event.changesStation) {
      return;
    }

    await this.transaction.inTransaction(async () => {
      const schedule = await this.schedules.locked(event.stationId);

      if (schedule) {
        await this.schedules.save(schedule.improved(event.at));
      }
    });
  }

  // A person closed it, or its canary failed: the station does not take that config again against this live config.
  async rejected(event: ConfigPullRequestClosed): Promise<void> {
    if (event.because === 'stale') {
      return;
    }

    await this.transaction.inTransaction(async () => {
      const schedule = await this.schedules.locked(event.stationId);

      if (schedule) {
        await this.schedules.save(
          schedule.configRejected(event.proposing, event.basedOn, event.at),
        );
      }
    });
  }

  // A merged change someone undid: the station does not take that config again against the config it went back to.
  reverted(event: ConfigPullRequestReverted): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const schedule = await this.schedules.locked(event.stationId);
      const live = schedule
        ? await this.configs.live(schedule.station.lineId, event.stationId)
        : null;

      // The station still runs the reverted config until the revert applies, or already went back to the config it was based on; a revert after the live config moved on elsewhere rejects nothing against it.
      const current =
        live?.fingerprint.equals(event.basedOn) === true ||
        live?.fingerprint.equals(event.proposing) === true;

      if (schedule && current) {
        await this.schedules.save(
          schedule.configRejected(event.proposing, event.basedOn, event.at),
        );
      } else if (schedule) {
        this.logger.info(
          { stationId: event.stationId.value },
          'A reverted config is not rejected: the station’s live config moved on from it and from its base',
        );
      }
    });
  }

  async reopened(event: ConfigPullRequestReopened): Promise<void> {
    if (event.closedBecause !== 'by-person') {
      return;
    }

    await this.transaction.inTransaction(async () => {
      const schedule = await this.schedules.locked(event.stationId);

      if (schedule) {
        await this.schedules.save(schedule.configReopened(event.proposing));
      }
    });
  }

  async lineChanged(lineId: LineId): Promise<void> {
    const now = this.clock.now();

    for (const each of await this.schedules.ofLine(lineId)) {
      const live = await this.configs.live(lineId, each.stationId);

      await this.transaction.inTransaction(async () => {
        const locked = await this.schedules.locked(each.stationId);

        if (!locked) {
          return;
        }

        const pruned = locked.liveChanged(live?.fingerprint ?? null);
        const looked = pruned.isDue(now) ? pruned : pruned.postponed(now);

        if (looked !== locked) {
          await this.schedules.save(looked);
        }
      });
    }
  }

  async searchEnded(event: SearchEnded): Promise<void> {
    const search = await this.searches.find(event.searchId);

    if (!search) {
      return;
    }

    await this.transaction.inTransaction(async () => {
      const locked = await this.schedules.locked(search.station.stationId);
      const refunded = locked?.refunded(refundedRequestsOf(search));

      if (refunded && refunded !== locked) {
        await this.schedules.save(refunded);
      }
    });
  }

  async setChanged(setId: ReplaySetId): Promise<void> {
    const schedule = await this.schedules.ofSet(setId);

    if (!schedule) {
      return;
    }

    await this.transaction.inTransaction(async () => {
      const locked = await this.schedules.locked(schedule.stationId);
      const woken = locked?.setChanged(this.clock.now());

      if (woken && woken !== locked) {
        await this.schedules.save(woken);
      }
    });
  }

  async setGone(setId: ReplaySetId): Promise<void> {
    const schedule = await this.schedules.ofSet(setId);

    if (schedule) {
      await this.deleted(schedule.stationId);
    }
  }

  async ofTeam(teamId: TeamId): Promise<void> {
    for (const schedule of await this.schedules.ofTeam(teamId)) {
      await this.transaction.inTransaction(() =>
        this.schedules.save(schedule.delete()),
      );
    }
  }

  private deleted(stationId: StationId): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const locked = await this.schedules.locked(stationId);

      if (locked) {
        await this.schedules.save(locked.delete());
      }
    });
  }
}
