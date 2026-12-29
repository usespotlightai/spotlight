import type { HashPort } from '@replays/application/ports/hash.port';
import type { JudgesPort } from '@replays/application/ports/judges.port';
import type { LiveCandidates } from '@replays/application/services/live-candidates.service';
import type { PendingSearchSteps } from '@replays/application/services/pending-search-steps.service';
import type { SearchMonths } from '@replays/application/services/search-months.service';
import type { SetUsage } from '@replays/application/services/set-usage.service';
import type { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import { Search } from '@replays/domain/aggregates/search.aggregate';
import { SearchInProgressError } from '@replays/domain/exceptions/search-in-progress.error';
import { StationMovedOnError } from '@replays/domain/exceptions/station-moved-on.error';
import { UnknownReplaySetError } from '@replays/domain/exceptions/unknown-replay-set.error';
import { UnknownSearchScheduleError } from '@replays/domain/exceptions/unknown-search-schedule.error';
import { UnsearchableRequestError } from '@replays/domain/exceptions/unsearchable-request.error';
import type { LineSearchBudgetRepository } from '@replays/domain/repositories/line-search-budget.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import type { StationSearchScheduleRepository } from '@replays/domain/repositories/station-search-schedule.repository';
import {
  classingTasksOf,
  gatedTasksOf,
  gatesOnNewTasks,
  spentGateTasksOf,
} from '@replays/domain/services/pattern-gate';
import { poolOf } from '@replays/domain/services/search-month';
import { unsearchableChanges } from '@replays/domain/services/searchable-changes';
import {
  type ControlDraw,
  HeldOutSplit,
} from '@replays/domain/value-objects/held-out-split.vo';
import type { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { SearchAgent } from '@replays/domain/value-objects/search-agent.vo';
import type { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import type { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';
import type { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import type { SearchRequest } from '@replays/domain/value-objects/search-request.vo';
import type { SearchTrigger } from '@replays/domain/value-objects/search-trigger';
import { judgeToStart } from '@replays/domain/value-objects/team-judge.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

export interface SearchBeginning {
  readonly id: SearchId;
  readonly set: ReplaySet;
  readonly agent: SearchAgent | null;
  readonly budget: SearchBudget;
  readonly calibrates: boolean;
  readonly objective: SearchObjective;
  readonly trigger: SearchTrigger;
  readonly policy: SearchPolicy;
  readonly requested: RequestedCandidate | null;
  readonly asked?: SearchAsk | null;
  readonly aim?: PatternAim | null;
  // The held-out control tasks gate (b) needs, as readiness sized them.
  readonly control?: ControlDraw | null;
  // The scheduled search that gives the station to this one.
  readonly replaces?: ReplacedSearch | null;
}

export interface ReplacedSearch {
  readonly id: SearchId;
  // The set takes in what the new search's tasks need only as the scheduled one stops; null when it stays as it is.
  readonly refreshed: ReplaySet | null;
}

interface RequestedCandidate {
  readonly candidate: Candidate;
  readonly request: SearchRequest;
}

export class StartSearch {
  constructor(
    private readonly snapshots: LiveCandidates,
    private readonly steps: PendingSearchSteps,
    private readonly sets: ReplaySetRepository,
    private readonly searches: SearchRepository,
    private readonly schedules: StationSearchScheduleRepository,
    private readonly budgets: LineSearchBudgetRepository,
    private readonly months: SearchMonths,
    private readonly hash: HashPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly judges: JudgesPort,
    private readonly usage: Pick<SetUsage, 'of'>,
  ) {}

  async begin(beginning: SearchBeginning): Promise<HeldOutSplit> {
    // Refused before it is admitted or anything runs: a search nothing can judge would spend for nothing.
    judgeToStart(await this.judges.of(beginning.set.station.teamId));

    const { requested } = beginning;
    const { lineId, stationId } = beginning.set.station;
    const live = await this.snapshots.snapshotOf(beginning.set);
    const candidates = requested ? [live, requested.candidate] : [live];
    const step = {
      kind: 'start' as const,
      searchId: beginning.id,
      request: null,
    };
    const at = this.clock.now();
    const problems = requested
      ? unsearchableChanges(
          live.block,
          requested.candidate.block,
          beginning.policy.keep,
        )
      : [];

    if (problems.length > 0) {
      throw new UnsearchableRequestError(problems);
    }

    await this.admitted(beginning, at);

    try {
      const active = await this.searches.activeAtStation(stationId);

      if (active && beginning.replaces?.id.equals(active.id) !== true) {
        throw new SearchInProgressError(stationId);
      }

      const split = await this.scheduled(beginning, candidates, at);

      try {
        for (const each of candidates) {
          await this.snapshots.kept(each);
        }
        await this.started(beginning, live, split, at);
      } catch (error) {
        await this.steps.abandoned(
          stationId,
          step,
          candidates.map((each) => each.id),
        );
        throw error;
      }

      await this.steps.confirmed(stationId, step);

      return split;
    } catch (error) {
      await this.steps.admissionWithdrawn(lineId, beginning.id, at);
      throw error;
    }
  }

  private async admitted(beginning: SearchBeginning, at: Date): Promise<void> {
    const { lineId, stationId } = beginning.set.station;
    const ceilings = await this.months.ceilingsOf(lineId, beginning.policy, at);

    await this.transaction.inTransaction(async () => {
      const { budget, spending } = await this.months.opened(
        {
          lineId,
          workspaceId: beginning.set.workspaceId,
          teamId: beginning.set.teamId,
        },
        beginning.policy.currency,
        at,
      );
      const admitted = budget.admit(
        {
          searchId: beginning.id,
          ceiling: beginning.budget.ceiling,
          pool: poolOf(beginning.aim),
          admittedAt: at,
        },
        stationId,
        ceilings,
        spending,
      );

      await this.budgets.save(admitted);
    });
  }

  private scheduled(
    beginning: SearchBeginning,
    candidates: readonly Candidate[],
    at: Date,
  ): Promise<HeldOutSplit> {
    const { set } = beginning;

    return this.transaction.inTransaction(async () => {
      const schedule = await this.schedules.locked(set.station.stationId);

      if (!schedule) {
        throw new UnknownSearchScheduleError(set.station.stationId);
      }

      const split = HeldOutSplit.drawn({
        searchId: beginning.id,
        entries: beginning.aim
          ? beginning.aim.splitOf(set.entries)
          : set.entries,
        hash: (text) => this.hash.sha256(text),
        searchedBefore: schedule.searchedTasks,
        excluding: [
          ...gatedTasksOf(beginning.aim, set.entries),
          ...(beginning.aim
            ? spentGateTasksOf(
                await this.searches.ofStation(set.station.stationId),
                beginning.aim,
              )
            : []),
        ],
        keptIfRoom: classingTasksOf(beginning.aim, set.entries),
        control: beginning.control ?? null,
      });

      await this.schedules.save(
        schedule.started({
          searchId: beginning.id,
          request:
            beginning.requested?.candidate.id ?? beginning.asked?.id ?? null,
          candidates: candidates.map((each) => each.id),
          searched: split.searched.map((each) => each.taskId),
          inSet: set.entries.map((each) => each.taskId),
          at,
          cooldownMilliseconds: beginning.policy.cooldownMilliseconds,
          requestsPerDay: beginning.policy.requestsPerDay,
          countsRequest: !beginning.aim?.provesOnCanary,
        }),
      );

      return split;
    });
  }

  private started(
    beginning: SearchBeginning,
    live: Candidate,
    split: HeldOutSplit,
    at: Date,
  ): Promise<void> {
    const { id, budget, calibrates, requested } = beginning;

    return this.transaction.inTransaction(async () => {
      if (beginning.replaces) {
        await this.givesWay(beginning.replaces, beginning.set, at);
      }

      const set = await this.sets.locked(beginning.set.id);

      if (!set) {
        throw new UnknownReplaySetError(beginning.set.id.value);
      }
      if (await this.searches.activeAtStation(set.station.stationId)) {
        throw new SearchInProgressError(set.station.stationId);
      }

      await this.searches.add(
        Search.start({
          id,
          set: set.snapshot,
          agent: beginning.agent,
          budget,
          objective: beginning.objective,
          keep: beginning.policy.keep,
          split,
          calibrates,
          seed: {
            candidate: live.asSeed,
            replayId: ReplayId.of(this.ids.generate()),
          },
          trigger: beginning.trigger,
          requests: requested ? [requested.request] : [],
          asks: beginning.asked ? [beginning.asked] : [],
          aim: beginning.aim ?? null,
          gate: gatesOnNewTasks(beginning.aim)
            ? {
                needed: beginning.policy.gateTasks,
                waitDays: beginning.policy.gateWaitDays,
              }
            : null,
          at,
          by: ChangeActor.spotlight(set.workspaceId),
        }),
      );
    });
  }

  // It stops in the transaction in which the new search starts, so that it never stops for one that does not. The search is locked before the set, as wherever both are.
  private async givesWay(
    { id, refreshed }: ReplacedSearch,
    { id: setId, station: { stationId } }: ReplaySet,
    at: Date,
  ): Promise<void> {
    const search = await this.searches.locked(id);

    if (search?.givesWayToPattern !== 'now') {
      // Somebody asked something of it meanwhile, or it ended.
      throw search?.holdsStation === true
        ? new SearchInProgressError(stationId)
        : new StationMovedOnError(stationId);
    }

    if (refreshed) {
      const set = await this.sets.locked(setId);

      if (
        set?.version !== refreshed.version ||
        (await this.usage.of(setId, id)).inUse
      ) {
        throw new StationMovedOnError(stationId);
      }

      await this.sets.save(refreshed);
    }

    await this.searches.save(search.supersededByPattern(at));
  }
}
