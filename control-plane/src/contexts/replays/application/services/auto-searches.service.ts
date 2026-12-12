import type { CheckSearchReadiness } from '@replays/application/services/check-search-readiness.service';
import type { RefreshReplaySets } from '@replays/application/services/refresh-replay-sets.service';
import { resultPendingAt } from '@replays/application/services/result-pending';
import type { SearchMonths } from '@replays/application/services/search-months.service';
import type { StationSourceDrifts } from '@replays/application/services/source-drifts.service';
import type { StartSearch } from '@replays/application/services/start-search.service';
import type { StationConfigs } from '@replays/application/services/station-configs.service';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import type { StationSearchSchedule } from '@replays/domain/aggregates/station-search-schedule.aggregate';
import type { SkipDetail } from '@replays/domain/events/station-search-skipped.event';
import { MonthlyCeilingReachedError } from '@replays/domain/exceptions/monthly-ceiling-reached.error';
import { SearchInCooldownError } from '@replays/domain/exceptions/search-in-cooldown.error';
import { SearchInProgressError } from '@replays/domain/exceptions/search-in-progress.error';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import type { StationSearchScheduleRepository } from '@replays/domain/repositories/station-search-schedule.repository';
import { roomForSearch } from '@replays/domain/services/search-month';
import {
  BUSY_RECHECK_MS,
  dueVerdict,
  isHealthSkip,
  monthRecheckAfter,
  refusedRecheckAfter,
  schedulesCrowded,
  SET_RECHECK_MS,
} from '@replays/domain/services/search-schedule';
import type { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { FEWEST_SEARCH_TASKS } from '@replays/domain/value-objects/held-out-split.vo';
import type { SearchAgent } from '@replays/domain/value-objects/search-agent.vo';
import type { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import type { SearchSkipReason } from '@replays/domain/value-objects/search-skip-reason';
import type { SearchTrigger } from '@replays/domain/value-objects/search-trigger';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

const DUE_PER_TICK = 20;

const after = (at: Date, ms: number): Date => new Date(at.getTime() + ms);

export class AutoSearches implements PendingJobsPort {
  readonly name = 'AutoSearches';

  constructor(
    private readonly schedules: StationSearchScheduleRepository,
    private readonly sets: ReplaySetRepository,
    private readonly searches: SearchRepository,
    private readonly pullRequests: ConfigPullRequestRepository,
    private readonly refreshing: RefreshReplaySets,
    private readonly readiness: CheckSearchReadiness,
    private readonly starting: StartSearch,
    private readonly configs: StationConfigs,
    private readonly months: SearchMonths,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
    private readonly drifts: StationSourceDrifts,
  ) {}

  async processDue(): Promise<void> {
    for (const stationId of await this.schedules.dueStations(
      this.clock.now(),
      DUE_PER_TICK,
    )) {
      try {
        const due = await this.schedules.ofStation(stationId);

        if (due) {
          await this.looked(due);
        }
      } catch (error) {
        this.logger.warn(
          { stationId: stationId.value, error },
          'An automatic search could not be started. Spotlight tries again later.',
        );
      }
    }
  }

  private async looked(due: StationSearchSchedule): Promise<void> {
    try {
      await this.look(due);
    } catch (error) {
      await this.changed(due, (schedule) =>
        schedule.postponed(after(this.clock.now(), BUSY_RECHECK_MS)),
      );
      throw error;
    }
  }

  private async look(due: StationSearchSchedule): Promise<void> {
    const now = this.clock.now();
    const set = await this.sets.find(due.setId);

    if (!set || set.isAtGoneStation) {
      await this.changed(due, (schedule) =>
        schedule.postponed(after(now, SET_RECHECK_MS)),
      );
      return;
    }

    const { lineId, stationId } = set.station;
    const live = await this.configs.live(lineId, stationId);
    const policy = live?.search ?? null;
    const verdict = dueVerdict({
      policy,
      lastStartedAt: due.lastStartedAt,
      cooldownFrom: due.cooldownFrom,
      alertPendingSince: due.alertPendingSince,
      now,
      busy: await this.busy(stationId),
      crowded: schedulesCrowded(await this.searches.activeOfTeam(set.teamId)),
      pullRequestOpen: await this.pullRequests.openAtStation(stationId),
      fitsMonth:
        policy?.enabled === true && (await this.fitsMonth(lineId, policy, now)),
    });

    if (verdict.kind === 'wait') {
      await this.changed(due, (schedule) =>
        schedule.postponed(verdict.checkAfter),
      );
      return;
    }
    if (verdict.kind === 'skip') {
      await this.skipped(due, verdict.reason, verdict.checkAfter);
      return;
    }

    await this.attempt(
      due,
      set,
      verdict.policy,
      live?.agent ?? null,
      verdict.trigger,
    );
  }

  private async busy(stationId: StationId): Promise<boolean> {
    return (
      (await this.searches.activeAtStation(stationId)) !== null ||
      (await resultPendingAt(stationId, this.searches, this.pullRequests))
    );
  }

  private async attempt(
    due: StationSearchSchedule,
    found: ReplaySet,
    policy: SearchPolicy,
    stationAgent: SearchAgent | null,
    trigger: SearchTrigger,
  ): Promise<void> {
    if (await this.stillRefused(due, found, policy)) {
      return;
    }

    const drift = await this.drifts.of(
      found.station.lineId,
      found.station.stationId,
    );

    // Its pick could not land on the declared source as tested; a line change asks again sooner.
    if (drift.kind === 'drifted' || drift.kind === 'unwritable') {
      await this.skipped(
        due,
        'source-drifted',
        after(this.clock.now(), SET_RECHECK_MS),
      );
      return;
    }

    await this.refreshing.refreshBefore(found.id);

    const readiness = await this.readiness.check({
      set: found,
      schedule: due,
      policy,
      stationAgent,
      iterations: policy.iterations,
      agentless: false,
    });

    if (readiness.kind === 'skip') {
      await this.skipped(
        due,
        readiness.reason,
        readiness.checkAfter,
        readiness.warning && {
          warning: readiness.warning,
          claimFlips: readiness.claimFlips,
        },
        readiness.shortfall && policy.raiseTo(readiness.shortfall.needed),
      );
      return;
    }
    if (readiness.calibrationWarning) {
      this.logger.warn(
        {
          stationId: due.stationId.value,
          calibration: readiness.calibrationWarning,
        },
        readiness.calibrationWarning.kind === 'replay-off-live' ||
          readiness.calibrationWarning.kind === 'replay-uncalibrated'
          ? 'Replays at the station do not track live acceptance. The search starts because replay calibration only warns.'
          : 'The station is calibrated with a caveat. The search starts.',
      );
    }

    try {
      await this.starting.begin({
        id: readiness.id,
        set: readiness.set,
        agent: readiness.agent,
        budget: readiness.budget,
        calibrates: readiness.calibrates,
        objective: readiness.objective,
        trigger,
        policy,
        requested: null,
        control: readiness.control,
      });
    } catch (error) {
      if (error instanceof MonthlyCeilingReachedError) {
        await this.skipped(
          due,
          'monthly-ceiling',
          monthRecheckAfter(this.clock.now(), policy),
        );
        return;
      }
      if (
        !(error instanceof SearchInProgressError) &&
        !(error instanceof SearchInCooldownError)
      ) {
        throw error;
      }

      await this.changed(due, (schedule) =>
        schedule.postponed(after(this.clock.now(), BUSY_RECHECK_MS)),
      );
    }
  }

  // A station its set's gates refused is looked at again on those gates alone, before its source and set are fetched, while they still refuse it.
  private async stillRefused(
    due: StationSearchSchedule,
    set: ReplaySet,
    policy: SearchPolicy,
  ): Promise<boolean> {
    if (!due.lastSkip || !isHealthSkip(due.lastSkip.reason)) {
      return false;
    }

    const gates = await this.readiness.gatesAt(set, policy.objective);
    const refusal = firstOf(gates.refusals);

    // A set too small to split, or a calibration measuring again, goes first, as in the full look.
    if (
      !refusal ||
      set.entries.length < FEWEST_SEARCH_TASKS ||
      gates.gate?.kind === 'calibrating'
    ) {
      return false;
    }

    await this.skipped(
      due,
      refusal.reason,
      refusedRecheckAfter(this.clock.now(), policy.periodMilliseconds),
      {
        warning: refusal.warning,
        claimFlips: refusal.reason === 'judge-unstable' ? gates.claimFlips : [],
      },
    );
    return true;
  }

  private async fitsMonth(
    lineId: LineId,
    policy: SearchPolicy,
    now: Date,
  ): Promise<boolean> {
    const { ceilings, tally } = await this.months.of(lineId, policy, now);

    return roomForSearch(ceilings, tally, 'search', policy);
  }

  private skipped(
    due: StationSearchSchedule,
    reason: SearchSkipReason,
    checkAfter: Date,
    detail: SkipDetail | null = null,
    raise: CeilingRaise | null = null,
  ): Promise<void> {
    return this.changed(due, (schedule) =>
      schedule.skipped(reason, this.clock.now(), checkAfter, detail, raise),
    );
  }

  private changed(
    evaluated: StationSearchSchedule,
    change: (schedule: StationSearchSchedule) => StationSearchSchedule,
  ): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const schedule = await this.schedules.locked(evaluated.stationId);

      if (schedule && schedule.version === evaluated.version) {
        await this.schedules.save(change(schedule));
      }
    });
  }
}
