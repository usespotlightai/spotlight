// The replays, their runs and what was decided for each run as several servers share them, with the real services over
// them that reserve, queue, confirm and cancel those runs.
//
// It answers by argument and hands out copies, and refuses what is saved over a replay that changed since it was read,
// or into a slot that another replay's run is in, as the database does. Something can come between, at a named point of
// a server's turn, and a server can die there: its turn then never goes on.
import type { RunsPort } from '@replays/application/ports/runs.port';
import type { StationTrialsPort } from '@replays/application/ports/station-trials.port';
import { CancelReplayRuns } from '@replays/application/services/cancel-replay-runs.service';
import type { CorrectedAtTheirAsk } from '@replays/application/services/corrected-at-their-ask.service';
import { DispatchReplayRuns } from '@replays/application/services/dispatch-replay-runs.service';
import {
  ReplayRunDispatch,
  type ReplayRunDispatching,
} from '@replays/application/services/replay-run-dispatch.service';
import {
  InMemoryReplayRunDecisions,
  InMemoryReplays,
  QUIET,
} from '@replays/application/services/replays.fake-spec';
import type { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { ReplayCeilingReached } from '@replays/domain/events/replay-ceiling-reached.event';
import { ReplayDeleted } from '@replays/domain/events/replay-deleted.event';
import { ReplayStopped } from '@replays/domain/events/replay-stopped.event';
import { DispatchSlotTakenError } from '@replays/domain/exceptions/dispatch-slot-taken.error';
import { ReplayVersionConflictError } from '@replays/domain/exceptions/replay-version-conflict.error';
import {
  FINGERPRINT,
  NOW,
  ranToEnd,
  STATION,
} from '@replays/domain/replays.fake-spec';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import type { EntryMeasures } from '@replays/domain/value-objects/entry-measures.vo';
import { MovesOnWords } from '@replays/domain/value-objects/moves-on-words.vo';
import { RunOrderConflictError } from '@runs/domain/exceptions/run-order-conflict.error';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

import { replayAt } from './second-judgings-in-memory';

export type Going = 'queued' | 'claimed' | 'cancelled' | 'stopped' | 'ended';

// Each point of a server's turn where something can come between; the last six are of one run.
export const TURN_POINTS = [
  'once the replays are read',
  'once the runs are reserved',
] as const;

export const RUN_POINTS = [
  'before it is decided',
  'before its decision is kept',
  'once it is decided',
  'before it is queued',
  'once it is queued',
  'before it is confirmed',
] as const;

export type TurnPoint =
  | (typeof TURN_POINTS)[number]
  | (typeof RUN_POINTS)[number];

const LIVE: readonly Going[] = ['queued', 'claimed'];

export class SharedReplayRuns {
  readonly decisions = new InMemoryReplayRunDecisions();
  // What each run is now: every one of them was handed to the runners, and is paid for.
  readonly runs = new Map<string, Going>();
  // The past run that each run replays.
  readonly originals = new Map<string, string>();
  readonly events: DomainEvent[] = [];
  // The most runs of one pool that went at once.
  mostAtOnce = 0;
  // Runs that lost their trial while they went.
  readonly lostTheirTrial: string[] = [];
  // Runs that were queued though their cancellation had been heard.
  readonly queuedAfterAll: string[] = [];
  private readonly cancelHeard = new Set<string>();
  // What each run was ordered with.
  private readonly orders = new Map<string, string>();
  // How many runs the workspace's hosts take at once.
  hostCapacity: number | null = null;
  // Called at each point, with the past run where the point is one of a run.
  between: (point: TurnPoint, original: string | null) => Promise<void> =
    async () => {};
  // Whether the runners take a run as soon as it is queued.
  quickRunners = false;
  now = NOW;

  readonly memory = new InMemoryReplays();
  private readonly replays = new Map<string, Replay>();
  private reserved = 0;

  constructor(
    replays: readonly Replay[],
    private readonly candidate: Candidate,
  ) {
    for (const each of replays) {
      this.replays.set(each.id.value, replayAt(each, 1));
    }
  }

  found(id: string): Replay | null {
    const found = this.replays.get(id);

    return found ? replayAt(found, found.version) : null;
  }

  all(): readonly Replay[] {
    return [...this.replays.values()].map((each) =>
      replayAt(each, each.version),
    );
  }

  get live(): readonly string[] {
    return [...this.runs]
      .filter(([, going]) => LIVE.includes(going))
      .map(([run]) => run);
  }

  // The runs that replayed that past run, each of them paid for.
  runsOf(original: string): readonly Going[] {
    return [...this.runs]
      .filter(([run]) => this.originals.get(run) === original)
      .map(([, going]) => going);
  }

  save(saved: Replay): void {
    const { value } = saved.id;

    if (this.replays.get(value)?.version !== saved.version) {
      throw new ReplayVersionConflictError(value);
    }
    if (saved.isDeleted) {
      this.replays.delete(value);
    } else {
      const taken = [...this.replays.values()]
        .filter(
          (each) =>
            each.id.value !== value &&
            each.dispatchPool.equals(saved.dispatchPool),
        )
        .flatMap((each) => each.occupying.map(({ slot }) => slot));
      const mine = saved.occupying.map(({ slot }) => slot);

      if (
        new Set(mine).size < mine.length ||
        mine.some((slot) => taken.includes(slot))
      ) {
        throw new DispatchSlotTakenError(saved.dispatchPool);
      }
      this.replays.set(value, replayAt(saved, saved.version + 1));
    }
    this.events.push(...saved.pullEvents());
  }

  // Another writer changes a replay, in a transaction of its own.
  change(id: string, change: (replay: Replay) => Replay): void {
    const found = this.found(id);

    if (found) {
      const changed = change(found);

      if (changed !== found) {
        this.save(changed);
      }
    }
  }

  // A run ends well, and says what it spent.
  ends(run: string, cost: number | EntryMeasures | null): void {
    this.runs.set(run, 'ended');
    for (const each of this.all()) {
      this.change(each.id.value, (replay) =>
        replay.ran(RunId.of(run))
          ? ranToEnd(replay, RunId.of(run), 'completed', cost)
          : replay,
      );
    }
  }

  readonly repository = partial<ReplayRepository>({
    find: async (id) => this.found(id.value),
    findMany: async (ids) => ids.flatMap((id) => this.found(id.value) ?? []),
    locked: async (id) => this.found(id.value),
    ranAs: async (run) => this.all().find((each) => each.ran(run)) ?? null,
    save: async (saved) => {
      this.save(saved);
    },
    teamsDispatching: async () =>
      [
        ...new Set(
          this.all()
            .filter((each) => each.hasWaiting)
            .map((each) => each.teamId.value),
        ),
      ].map((team) => TeamId.of(team)),
    inProgressOfTeam: async (team) =>
      this.all().filter(
        (each) =>
          each.teamId.equals(team) &&
          (each.isDispatching || each.occupying.length > 0),
      ),
    outsideSearchesInProgressOfOtherTeams: async (workspace, team) =>
      this.all().filter(
        (each) =>
          each.workspaceId.equals(workspace) &&
          !each.teamId.equals(team) &&
          !each.searchId &&
          (each.isDispatching || each.occupying.length > 0),
      ),
    unconfirmed: async () =>
      this.all().filter((each) => each.unconfirmed.length > 0),
  });

  private readonly runsPort = partial<RunsPort>({
    // A run that was queued before is not queued twice, whatever became of it, and another order for it is refused.
    enqueueTrial: async (order) => {
      const { run } = order;
      const known = JSON.stringify(order);

      if (this.cancelHeard.has(run.value)) {
        this.queuedAfterAll.push(run.value);
      }
      await this.at('before it is queued', run);
      if ((this.orders.get(run.value) ?? known) !== known) {
        throw new RunOrderConflictError(run.value);
      }
      this.orders.set(run.value, known);
      if (!this.runs.has(run.value)) {
        this.runs.set(run.value, this.quickRunners ? 'claimed' : 'queued');
        this.mostAtOnce = Math.max(this.mostAtOnce, this.live.length);
      }
      await this.at('once it is queued', run);

      return { outcome: 'enqueued' };
    },
    cancelIfQueued: async (run) => {
      const going = this.runs.get(run.value);

      switch (going) {
        case undefined:
          return { outcome: 'unknown' };
        case 'queued':
          this.runs.set(run.value, 'cancelled');
          return { outcome: 'cancelled', started: false };
        case 'claimed':
          return { outcome: 'claimed' };
        case 'cancelled':
        case 'stopped':
        case 'ended':
          return { outcome: 'ended' };
      }
    },
    cancel: async (run) => {
      const going = this.runs.get(run.value);

      if (going === 'queued') {
        this.runs.set(run.value, 'cancelled');
      }
      if (going === 'claimed') {
        this.runs.set(run.value, 'stopped');
      }

      return { known: going !== undefined };
    },
    statuses: async (runs) =>
      runs.flatMap((run) =>
        this.runs.has(run.value)
          ? [partial<Awaited<ReturnType<RunsPort['statuses']>>[number]>({})]
          : [],
      ),
  });

  private readonly trials = partial<StationTrialsPort>({
    order: async ({ run }) => {
      await this.at('once it is decided', run);

      return {
        ordered: true,
        trial: {
          fingerprint: FINGERPRINT,
          movesOnAfter: MovesOnWords.of([]),
        },
      };
    },
    withdraw: async (run) => {
      if (this.live.includes(run.value)) {
        this.lostTheirTrial.push(run.value);
      }
    },
  });

  private readonly dispatch = new ReplayRunDispatch(
    {
      ...this.decisions,
      add: async (decision) => {
        if (decision.mayQueue) {
          await this.at('before its decision is kept', decision.runId);
        }
        await this.decisions.add(decision);
      },
    },
    this.repository,
    this.trials,
    this.runsPort,
    partial<CorrectedAtTheirAsk>({ is: async () => false }),
  );

  private readonly dispatching = partial<ReplayRunDispatching>({
    dispatch: async (order) => {
      this.originals.set(order.run.value, order.original.value);
      await this.at('before it is decided', order.run);

      const queued = await this.dispatch.dispatch(order);

      await this.at('before it is confirmed', order.run);

      return queued;
    },
    cancel: (run, owner, leave) => this.dispatch.cancel(run, owner, leave),
  });

  // One server's look at what is due.
  readonly turn = async (): Promise<void> => {
    let kept = false;

    await new DispatchReplayRuns(
      partial<ReplayRepository>({
        ...this.repository,
        inProgressOfTeam: async (team) => {
          const found = await this.repository.inProgressOfTeam(team);

          await this.between('once the replays are read', null);

          return found;
        },
        unconfirmed: async () => {
          if (!kept) {
            kept = true;
            await this.between('once the runs are reserved', null);
          }

          return this.repository.unconfirmed();
        },
      }),
      partial<CandidateRepository>({
        find: async (id) =>
          id.equals(this.candidate.id) ? this.candidate : null,
      }),
      partial<SearchRepository>({
        findMany: (ids) => this.memory.searchRepository.findMany(ids),
      }),
      this.dispatching,
      {
        of: async (workspace) =>
          workspace.equals(STATION.workspaceId) ? this.hostCapacity : null,
      },
      { generate: () => `run_${++this.reserved}` },
      { now: () => this.now, sleep: async () => {} },
      { inTransaction: (work) => work() },
      QUIET,
    ).processDue();
  };

  // The news of a replay that stopped, was deleted or reached its ceiling, each heard as often as it is told.
  async heard(events: readonly DomainEvent[]): Promise<void> {
    const cancelling = new CancelReplayRuns(this.dispatch);

    for (const event of events) {
      if (event instanceof ReplayStopped || event instanceof ReplayDeleted) {
        await cancelling.stopped(event);
        for (const run of event.runs) {
          this.cancelHeard.add(run.value);
        }
      }
      if (event instanceof ReplayCeilingReached) {
        await cancelling.ceilingReached(event.runs);
      }
    }
  }

  private at(point: TurnPoint, run: RunId): Promise<void> {
    return this.between(point, this.originals.get(run.value) ?? null);
  }
}
