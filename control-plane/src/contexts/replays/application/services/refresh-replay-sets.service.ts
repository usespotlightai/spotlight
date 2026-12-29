import type { InsightsPort } from '@replays/application/ports/insights.port';
import type { TrialableRunsPort } from '@replays/application/ports/trialable-runs.port';
import type {
  AcceptedChanges,
  PinnedFreshness,
  ReferenceFreshness,
} from '@replays/application/services/accepted-changes.service';
import type { CorrectedAtTheirAsk } from '@replays/application/services/corrected-at-their-ask.service';
import type { SetUsage } from '@replays/application/services/set-usage.service';
import type { UncorrectedRuns } from '@replays/application/services/uncorrected-runs.service';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import { ReplaySetInUseError } from '@replays/domain/exceptions/replay-set-in-use.error';
import { UnknownReplaySetError } from '@replays/domain/exceptions/unknown-replay-set.error';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { firstRunsOf } from '@replays/domain/services/first-runs';
import {
  PATTERN_TASKS_PICKED_FROM,
  replayablePatternTasks,
  takeablePatternTasks,
  withPatternTasks,
} from '@replays/domain/services/pattern-set-refresh';
import { tasksWithTaskCause } from '@replays/domain/services/reflected-tasks';
import { calibrationOutcomesOf } from '@replays/domain/services/replay-calibration';
import {
  isDueForRefresh,
  REPLAY_SET_PICKED_FROM,
  type RefreshCutoff,
  refreshCutoff,
  refreshOf,
  replayableUpToTheirAsk,
} from '@replays/domain/services/replay-set-refresh';
import type { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

const DUE_PER_TICK = 20;

// How often a refresh reads the station's runs again because the set changed while it read them.
const MOST_READINGS = 3;

type RefreshAttempt = 'refreshed' | 'not-refreshed' | 'changed-meanwhile';

export class RefreshReplaySets implements PendingJobsPort {
  readonly name = 'RefreshReplaySets';

  constructor(
    private readonly sets: ReplaySetRepository,
    private readonly searches: SearchRepository,
    private readonly usage: SetUsage,
    private readonly trialableRuns: TrialableRunsPort,
    private readonly insights: InsightsPort,
    private readonly accepted: AcceptedChanges,
    private readonly uncorrected: UncorrectedRuns,
    private readonly askedRuns: CorrectedAtTheirAsk,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
  ) {}

  async processDue(): Promise<void> {
    const cutoff = refreshCutoff(this.clock.now());

    for (const set of await this.dueSets(cutoff)) {
      try {
        await this.refresh(set.id, cutoff);
      } catch (error) {
        const retryAt = await this.refreshFailed(set.id, cutoff);

        this.logger.warn(
          { setId: set.id.value, retryAt, error },
          'A replay set could not be refreshed. Spotlight tries again later.',
        );
      }
    }
  }

  // Records the failure so the set waits longer before each retry; null when the set is gone or could not be saved.
  // A set no longer due was refreshed, or its failure noted, by another tick that ran alongside: one failed try counts once.
  private async refreshFailed(
    setId: ReplaySetId,
    cutoff: RefreshCutoff,
  ): Promise<Date | null> {
    try {
      return await this.transaction.inTransaction(async () => {
        const set = await this.sets.locked(setId);

        if (!set) {
          return null;
        }
        if (!isDueForRefresh(set, cutoff)) {
          return set.failedRefreshes?.retryAt ?? null;
        }

        const failed = set.refreshFailed(cutoff.at);
        await this.sets.save(failed);

        return failed.failedRefreshes?.retryAt ?? null;
      });
    } catch (error) {
      this.logger.warn(
        { setId: setId.value, error },
        'A replay set could not note its failed refresh. Spotlight tries again at once.',
      );

      return null;
    }
  }

  private async dueSets(cutoff: RefreshCutoff): Promise<readonly ReplaySet[]> {
    const due: ReplaySet[] = [];

    for (const set of await this.sets.dueForRefresh(cutoff)) {
      if (due.length === DUE_PER_TICK) {
        break;
      }
      if (
        isDueForRefresh(set, cutoff) &&
        !(await this.usage.of(set.id)).inUse
      ) {
        due.push(set);
      }
    }

    return due;
  }

  async drop(setId: ReplaySetId, run: RunId): Promise<void> {
    await this.transaction.inTransaction(async () => {
      const set = await this.sets.locked(setId);

      if (!set) {
        throw new UnknownReplaySetError(setId.value);
      }

      await this.sets.save(
        set.drop(run, this.clock.now(), await this.usage.of(set.id)),
      );
    });

    try {
      await this.refreshBefore(setId);
    } catch (error) {
      this.logger.warn(
        { setId: setId.value, error },
        'A replay set could not be refilled after a run was dropped. Spotlight refills it at its next refresh.',
      );
    }
  }

  // Before a search; one for a pattern also brings in runs of the pattern's tasks.
  refreshBefore(
    setId: ReplaySetId,
    patternTasks: readonly TaskId[] = [],
    freshness: PinnedFreshness = 'now',
  ): Promise<boolean> {
    return this.refresh(setId, null, patternTasks, freshness);
  }

  // The set as `refreshBefore` would leave it, not saved; null while something uses the set. With a search that gives way: as it would be once that one and its replays stopped, for whoever stops it to save.
  async asRefreshed(
    setId: ReplaySetId,
    patternTasks: readonly TaskId[],
    givingWay: SearchId | null,
    freshness: ReferenceFreshness,
  ): Promise<ReplaySet | null> {
    const set = await this.sets.find(setId);

    if (!set || set.isAtGoneStation) {
      return null;
    }

    const users = await this.usage.of(setId, givingWay);

    return users.inUse
      ? null
      : this.refreshedAs(
          set,
          await this.readFor(set, patternTasks, freshness),
          patternTasks,
          users,
        );
  }

  // Whether a refresh of the set, once free, could bring in a run of one of the pattern's tasks.
  async ranPatternTasks(
    setId: ReplaySetId,
    patternTasks: readonly TaskId[],
  ): Promise<boolean> {
    const set = await this.sets.find(setId);

    if (!set) {
      return false;
    }

    const ran = (await this.patternRunsOf(set, patternTasks)).filter((each) =>
      patternTasks.some((task) => each.taskId?.equals(task) === true),
    );
    const firstRuns = await this.firstRunsAmong(ran.map((each) => each.runId));

    return ran.some((each) => firstRuns.has(each.runId.value));
  }

  // Those of the pattern's tasks the set lacks and a refresh could still bring in, once the set is free and no run it took in lately holds its room.
  async takeableTasks(
    setId: ReplaySetId,
    patternTasks: readonly TaskId[],
  ): Promise<readonly TaskId[]> {
    const set = await this.sets.find(setId);

    if (!set) {
      return [];
    }

    const { station } = await this.readFor(set, patternTasks);

    return takeablePatternTasks({
      set,
      ...station,
      tasks: patternTasks,
      at: this.clock.now(),
    });
  }

  // Those of the pattern's tasks with a run the set may take in, whether or not it has room for one.
  async replayableTasks(
    setId: ReplaySetId,
    patternTasks: readonly TaskId[],
  ): Promise<readonly TaskId[]> {
    const set = await this.sets.find(setId);

    if (!set) {
      return [];
    }

    const { station } = await this.readFor(set, patternTasks);

    return replayablePatternTasks({
      set,
      ...station,
      tasks: patternTasks,
      at: this.clock.now(),
    });
  }

  private async firstRunsAmong(
    runs: readonly RunId[],
  ): Promise<ReadonlySet<string>> {
    return runs.length === 0
      ? new Set()
      : firstRunsOf(await this.insights.runNumbersOf(runs));
  }

  private async patternRunsOf(set: ReplaySet, patternTasks: readonly TaskId[]) {
    return patternTasks.length === 0
      ? []
      : this.trialableRuns.recentAt(
          set.workspaceId,
          set.station.stationId,
          PATTERN_TASKS_PICKED_FROM,
        );
  }

  /**
   * Each entry's pinned reference resolved again, with the question the judge
   * asks of its replays, or null where it no longer gives the judge a change.
   * One pinned as a reference `referencesOf` gave takes its question, which is
   * as fresh as the caller asked for; only the rest are read now.
   */
  private async pinnedOf(
    set: ReplaySet,
    resolved: ReadonlyMap<string, AcceptedReference>,
  ): Promise<ReadonlyMap<string, AcceptedReference | null>> {
    const pinned = new Map<string, AcceptedReference | null>();

    for (const entry of set.entries) {
      const known = resolved.get(entry.runId.value);

      pinned.set(
        entry.runId.value,
        known?.equals(entry.reference)
          ? known
          : await this.accepted.reasked(entry.reference),
      );
    }

    return pinned;
  }

  // Whether it refreshed the set. One that changes each time it reads waits for its next refresh.
  private async refresh(
    setId: ReplaySetId,
    due: RefreshCutoff | null,
    patternTasks: readonly TaskId[] = [],
    freshness: PinnedFreshness = 'now',
  ): Promise<boolean> {
    for (let reading = 1; reading <= MOST_READINGS; reading += 1) {
      const attempt = await this.attemptRefresh(
        setId,
        due,
        patternTasks,
        freshness,
      );

      if (attempt !== 'changed-meanwhile') {
        return attempt === 'refreshed';
      }
    }

    return false;
  }

  // What a refresh of the set, for these tasks of a pattern, goes by.
  private async readFor(
    seen: ReplaySet,
    patternTasks: readonly TaskId[],
    freshness: ReferenceFreshness = 'now',
  ) {
    const seenRecent = await this.trialableRuns.recentAt(
      seen.workspaceId,
      seen.station.stationId,
      REPLAY_SET_PICKED_FROM,
    );
    const seenHeld = await this.trialableRuns.runSummaries(
      seen.workspaceId,
      seen.runs,
    );
    const seenPatternRuns = await this.patternRunsOf(seen, patternTasks);
    const runs = [
      ...seen.runs,
      ...seenRecent.map((each) => each.runId),
      ...seenPatternRuns
        .filter((each) =>
          patternTasks.some((task) => each.taskId?.equals(task) === true),
        )
        .map((each) => each.runId),
    ];
    const references = await this.accepted.referencesOf(runs, freshness);
    const pinned = await this.pinnedOf(seen, references);
    const firstRuns = await this.firstRunsAmong(runs);
    const originals = {
      outcomes: calibrationOutcomesOf(
        await this.insights.originalOutcomes(runs),
        await this.uncorrected.among(runs),
      ),
      references,
      firstRuns,
      unresolved: new Set(
        [...pinned].flatMap(([run, reference]) => (reference ? [] : [run])),
      ),
    };
    const correctedAtTheirAsk = await this.askedRuns.among([
      ...seenRecent,
      ...seenHeld,
      ...seenPatternRuns,
    ]);
    const runsOfStation = {
      recent: replayableUpToTheirAsk(
        seenRecent,
        correctedAtTheirAsk,
        originals.outcomes,
      ),
      held: replayableUpToTheirAsk(
        seenHeld,
        correctedAtTheirAsk,
        originals.outcomes,
      ),
    };
    const newestFirst = replayableUpToTheirAsk(
      seenPatternRuns,
      correctedAtTheirAsk,
      originals.outcomes,
    );
    const taskCaused = tasksWithTaskCause(
      await this.searches.ofStation(seen.station.stationId),
    );

    return {
      pinned,
      station: { runs: runsOfStation, newestFirst, taskCaused, originals },
    };
  }

  private refreshedAs(
    set: ReplaySet,
    { pinned, station }: Awaited<ReturnType<RefreshReplaySets['readFor']>>,
    patternTasks: readonly TaskId[],
    users: SetUsers,
  ): ReplaySet {
    const at = this.clock.now();
    const changes = refreshOf(
      set,
      station.runs,
      station.originals,
      at,
      station.taskCaused,
    );

    return set
      .refresh(
        patternTasks.length === 0
          ? changes
          : withPatternTasks({
              set,
              changes,
              ...station,
              tasks: patternTasks,
              at,
            }),
        at,
        users,
      )
      .askedAs(pinned);
  }

  private async attemptRefresh(
    setId: ReplaySetId,
    due: RefreshCutoff | null,
    patternTasks: readonly TaskId[],
    freshness: PinnedFreshness,
  ): Promise<RefreshAttempt> {
    const seen = await this.sets.find(setId);

    if (!seen || seen.isAtGoneStation || (await this.usage.of(seen.id)).inUse) {
      return 'not-refreshed';
    }

    const read = await this.readFor(seen, patternTasks, freshness);

    try {
      return await this.transaction.inTransaction(async () => {
        const set = await this.sets.locked(setId);

        if (
          !set ||
          set.isAtGoneStation ||
          (due !== null && !isDueForRefresh(set, due))
        ) {
          return 'not-refreshed';
        }
        // Another refresh or a drop changed the set after this one read it, so what it read may be out of date.
        if (set.version !== seen.version) {
          return 'changed-meanwhile';
        }

        await this.sets.save(
          this.refreshedAs(
            set,
            read,
            patternTasks,
            await this.usage.of(set.id),
          ),
        );

        return 'refreshed';
      });
    } catch (error) {
      if (error instanceof ReplaySetInUseError) {
        return 'not-refreshed';
      }
      throw error;
    }
  }
}
