import type { InsightsPort } from '@replays/application/ports/insights.port';
import type { PatternSignalsPort } from '@replays/application/ports/pattern-signals.port';
import type { TrialableRunsPort } from '@replays/application/ports/trialable-runs.port';
import type { AcceptedChanges } from '@replays/application/services/accepted-changes.service';
import type { RefreshReplaySets } from '@replays/application/services/refresh-replay-sets.service';
import type { SignalledReplays } from '@replays/application/services/signalled-replays.service';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { showsOnEveryRepeat } from '@replays/domain/services/every-repeat-bar';
import { firstRunsOf } from '@replays/domain/services/first-runs';
import { newGateTasksOf } from '@replays/domain/services/gate-tasks';
import { spentGateTasksOf } from '@replays/domain/services/pattern-gate';
import { PATTERN_TASKS_PICKED_FROM } from '@replays/domain/services/pattern-set-refresh';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import {
  GATE_REPEATS,
  type GateTask,
  type SearchGate,
} from '@replays/domain/value-objects/search-gate.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';

// The tasks the replay set holds, with its run of each.
const inSetOf = (
  tasks: readonly GateTask[],
  set: ReplaySet,
): readonly GateTask[] =>
  tasks.flatMap((task) => {
    const entry = set.entries.find((each) => each.taskId.equals(task.taskId));

    return entry ? [{ ...task, runId: entry.runId }] : [];
  });

// What the replay set could still take in for a gate, and of which search and set that was asked.
interface TasksToCome {
  readonly searchVersion: number;
  readonly setVersion: number;
  readonly tasks: readonly GateTask[];
}

// New live runs come in over hours, so a look every few minutes is enough.
const LOOK_EVERY_MS = 5 * 60 * 1000;

/**
 * Gate (a) of a pattern search on prospective tasks: while a search waits,
 * records the new live tasks at its station that the pattern shows on, and
 * once it has enough, replays the seed and its candidates on them. Before
 * then it replays the seed on the first few: when they show the pattern on
 * every repeat, those few are enough. A search whose wait runs out ends
 * without them.
 */
export class CollectGateTasks implements PendingJobsPort {
  readonly name = 'CollectGateTasks';

  #lookedAt: Date | null = null;

  // Runs a look already scored clear, by search: a run's signal does not change, so it is not read again.
  readonly #clear = new Map<string, Set<string>>();

  constructor(
    private readonly searches: SearchRepository,
    private readonly sets: ReplaySetRepository,
    private readonly replays: ReplayRepository,
    private readonly signalled: SignalledReplays,
    private readonly trialableRuns: TrialableRunsPort,
    private readonly accepted: AcceptedChanges,
    private readonly insights: InsightsPort,
    private readonly signals: PatternSignalsPort,
    private readonly refreshing: RefreshReplaySets,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
  ) {}

  async processDue(): Promise<void> {
    const now = this.clock.now();

    if (
      this.#lookedAt &&
      now.getTime() - this.#lookedAt.getTime() < LOOK_EVERY_MS
    ) {
      return;
    }

    this.#lookedAt = now;
    await this.lookNow();
  }

  async lookNow(): Promise<void> {
    for (const search of await this.searches.waiting()) {
      try {
        await this.look(search);
      } catch (error) {
        this.logger.warn(
          { err: error, searchId: search.id.value },
          'A pattern search could not look for its gate tasks. Spotlight tries again later.',
        );
      }
    }
  }

  private async look(seen: Search): Promise<void> {
    const now = this.clock.now();

    // A probe that ended by the deadline is read first: it may need no more tasks.
    if (seen.gate?.probeUnread) {
      await this.probeRead(seen.id);
    }
    if ((await this.searches.find(seen.id))?.gate?.timedOut(now)) {
      await this.changed(seen.id, (search) => search.gateTimedOut(now));
      return;
    }

    const found = await this.newTasksOf(seen);

    if (found.length > 0) {
      await this.changed(seen.id, (search) =>
        search.waitsForGateTasks ? search.gateTasksFound(found) : search,
      );
    }

    const fresh = await this.searches.find(seen.id);
    const probe = fresh?.gateProbeTasks;

    if (fresh && probe) {
      await this.probed(fresh, probe);
    } else if (fresh?.waitsForGateTasks && fresh.gate?.hasEnough) {
      await this.gated(fresh);
    }
  }

  // Whether the seed showed the pattern on every repeat of the probed tasks; scored outside the lock, as it reads journals.
  private async probeRead(searchId: SearchId): Promise<void> {
    const search = await this.searches.find(searchId);
    const probe = search?.gate?.probe;

    if (!search || !probe) {
      return;
    }

    const replay = await this.replays.find(probe.replay.replayId);
    const runs = await this.signalled.of(search, replay?.outcome() ?? null);

    if (runs === null) {
      return;
    }

    const everyRepeat = showsOnEveryRepeat(
      runs,
      probe.tasks.map((each) => each.taskId),
      GATE_REPEATS,
    );

    await this.changed(searchId, (locked) =>
      locked.gate?.probeUnread ? locked.gateProbeRead(everyRepeat) : locked,
    );
  }

  private async probed(
    search: Search,
    tasks: readonly GateTask[],
  ): Promise<void> {
    if (await this.searches.activeAtStation(search.station.stationId)) {
      return;
    }

    await this.refreshing.refreshBefore(
      search.setId,
      tasks.map((each) => each.taskId),
    );

    await this.transaction.inTransaction(async () => {
      const locked = await this.searches.locked(search.id);
      const set = await this.sets.locked(search.setId);
      const wanted = locked?.gateProbeTasks;

      if (
        !locked ||
        !wanted ||
        !set ||
        (await this.searches.activeAtStation(search.station.stationId))
      ) {
        return;
      }

      const inSet = inSetOf(wanted, set);

      if (inSet.length < wanted.length) {
        return;
      }

      await this.searches.save(
        locked.gateProbed(inSet, ReplayId.of(this.ids.generate())),
      );
    });
  }

  // Runs at the station since the evidence pack was frozen, of tasks no proposer saw and no earlier gate for the pattern used, that a replay could start from and that show the pattern.
  private async newTasksOf(search: Search): Promise<readonly GateTask[]> {
    const { aim, gate } = search;

    if (!aim || !gate?.collects) {
      return [];
    }

    const recent = await this.trialableRuns.recentAt(
      search.workspaceId,
      search.station.stationId,
      PATTERN_TASKS_PICKED_FROM,
    );
    const others = (
      await this.searches.ofStation(search.station.stationId)
    ).filter((each) => !each.id.equals(search.id));
    const candidates = newGateTasksOf({
      search,
      runs: recent,
      firstRuns:
        recent.length === 0
          ? new Set()
          : firstRunsOf(
              await this.insights.runNumbersOf(
                recent.map((each) => each.runId),
              ),
            ),
      spent: spentGateTasksOf(others, aim),
    });

    if (candidates.length === 0) {
      return [];
    }

    const clear = this.#clear.get(search.id.value) ?? new Set<string>();
    const unscored = candidates.filter((each) => !clear.has(each.runId.value));

    if (unscored.length === 0) {
      return [];
    }

    const references = await this.accepted.referencesOf(
      unscored.map((each) => each.runId),
    );
    const replayable = unscored.filter((each) =>
      references.has(each.runId.value),
    );

    if (replayable.length === 0) {
      return [];
    }

    const scored = await this.signals.scored({
      workspaceId: search.workspaceId.value,
      teamId: search.teamId.value,
      code: aim.code,
      runs: replayable.map((each) => ({
        runId: each.runId.value,
        taskId: each.taskId.value,
      })),
    });

    for (const each of replayable) {
      if (scored.get(each.runId.value) === 'clear') {
        clear.add(each.runId.value);
      }
    }
    this.#clear.set(search.id.value, clear);

    return replayable.filter(
      (each) => scored.get(each.runId.value) === 'shown',
    );
  }

  // The station's own search goes first; the gate's tasks join the set before the replays start.
  private async gated(search: Search): Promise<void> {
    const { gate } = search;

    if (
      !gate ||
      (await this.searches.activeAtStation(search.station.stationId))
    ) {
      return;
    }

    const refreshed = await this.refreshing.refreshBefore(
      search.setId,
      gate.tasks.map((each) => each.taskId),
    );

    const toCome = refreshed ? await this.toComeOf(search, gate) : null;

    await this.transaction.inTransaction(async () => {
      const locked = await this.searches.locked(search.id);
      const set = await this.sets.locked(search.setId);
      const waiting = locked?.waitsForGateTasks ? locked.gate : null;

      if (
        !locked ||
        !waiting ||
        !set ||
        (await this.searches.activeAtStation(search.station.stationId))
      ) {
        return;
      }

      const inSet = inSetOf(waiting.tasks, set);

      const now = this.clock.now();

      if (waiting.isEnough(inSet)) {
        await this.searches.save(
          locked.gatedOn(inSet, () => ReplayId.of(this.ids.generate()), now),
        );
        return;
      }

      // The set may hold too few only because it was not refreshed, or had no room for them yet: those could still be replayed. Without an answer for this very set and gate, the next look decides.
      const next =
        toCome !== null &&
        toCome.setVersion === set.version &&
        toCome.searchVersion === locked.version
          ? locked.gateTimedOut(now, [...inSet, ...toCome.tasks])
          : locked;

      if (next !== locked) {
        await this.searches.save(next);
      }
    });
  }

  // The gate's tasks the replay set lacks but would take in with the refreshes to come; null while its wait has not run out, as only then they tell whether it ends.
  private async toComeOf(
    search: Search,
    gate: SearchGate,
  ): Promise<TasksToCome | null> {
    const set = await this.sets.find(search.setId);

    if (!set || !gate.timedOut(this.clock.now(), inSetOf(gate.tasks, set))) {
      return null;
    }

    const takeable = await this.refreshing.takeableTasks(
      search.setId,
      gate.tasks.map((each) => each.taskId),
    );

    return {
      searchVersion: search.version,
      setVersion: set.version,
      tasks: gate.tasks.filter((task) =>
        takeable.some((each) => each.equals(task.taskId)),
      ),
    };
  }

  private changed(
    searchId: SearchId,
    change: (search: Search) => Search,
  ): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const locked = await this.searches.locked(searchId);
      const next = locked && change(locked);

      if (next && next !== locked) {
        await this.searches.save(next);
      }
    });
  }
}
