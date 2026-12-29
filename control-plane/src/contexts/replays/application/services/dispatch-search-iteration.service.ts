import type {
  LinesPort,
  StationView,
} from '@replays/application/ports/lines.port';
import type {
  SearchLesson,
  SearchLessonsPort,
} from '@replays/application/ports/search-lessons.port';
import { reproductionText } from '@replays/application/rendering/pattern-reproduction';
import { ReflectionBriefing } from '@replays/application/rendering/reflection-briefing';
import { SearchBriefing } from '@replays/application/rendering/search-briefing';
import type {
  SearchRunDispatching,
  SearchRunQueued,
} from '@replays/application/services/search-run-dispatch.service';
import type { SetHealths } from '@replays/application/services/set-healths.service';
import type { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { failingSearchedTasksOf } from '@replays/domain/services/reflected-tasks';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { SEED_NAME } from '@replays/domain/value-objects/candidate-name.vo';
import type { ReflectedTask } from '@replays/domain/value-objects/reflected-task.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { SearchIteration } from '@replays/domain/value-objects/search-iteration.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

const UNBRIEFED: SearchRunQueued = { queued: false };

interface ReflectionFocus {
  readonly incumbent: CandidateId;
  readonly tasks: readonly ReflectedTask[];
}

interface IterationContext {
  readonly station: StationView;
  readonly seed: Candidate;
}

export class DispatchSearchIteration {
  constructor(
    private readonly searches: SearchRepository,
    private readonly candidates: CandidateRepository,
    private readonly replays: ReplayRepository,
    private readonly healths: SetHealths,
    private readonly lines: LinesPort,
    private readonly searchRuns: SearchRunDispatching,
    private readonly lessons: SearchLessonsPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async requested(searchId: SearchId): Promise<void> {
    const search = await this.searches.find(searchId);
    const iteration = search?.wantedIteration ?? null;

    if (!search || !iteration) {
      return;
    }
    if (iteration.awaitsRequests) {
      return this.takeRequests(search.id);
    }

    const run = iteration.runId;
    const { agent } = search;

    if (!run || !agent) {
      return;
    }

    const station = await this.stationOf(search);
    const briefing = station
      ? await this.briefingFor(search, iteration, station)
      : null;
    const queued = nonEmpty(briefing)
      ? await this.searchRuns.dispatchSearch({
          run,
          searchId: search.id,
          iteration: iteration.number,
          lineId: search.station.lineId,
          stationId: search.station.stationId,
          agent,
          briefing,
        })
      : UNBRIEFED;
    const stationLeft =
      !queued.queued && (!station || !(await this.stationOf(search)));
    const stillWanted = await this.transaction.inTransaction(async () => {
      const fresh = await this.searches.locked(search.id);

      if (!fresh) {
        return false;
      }

      const changed = queued.queued
        ? fresh.queueRun(run)
        : stationLeft
          ? fresh.stationLeft(this.clock.now())
          : fresh.recordRunEnd(
              run,
              { failed: true, started: false },
              this.clock.now(),
              () => RunId.of(this.ids.generate()),
            );

      if (changed !== fresh) {
        await this.searches.save(changed);
      }

      return changed.isActive && (changed.activeRun?.equals(run) ?? false);
    });

    if (queued.queued && !stillWanted) {
      await this.searchRuns.cancelSearchRun(run);
    }
  }

  private takeRequests(searchId: SearchId): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const search = await this.searches.locked(searchId);

      if (!search?.wantedIteration?.awaitsRequests) {
        return;
      }

      await this.searches.save(
        search.requestsTaken(
          () => ReplayId.of(this.ids.generate()),
          this.clock.now(),
          () => RunId.of(this.ids.generate()),
        ),
      );
    });
  }

  private stationOf(search: Search): Promise<StationView | null> {
    return this.lines.station(search.station.lineId, search.station.stationId);
  }

  private async briefingFor(
    search: Search,
    iteration: SearchIteration,
    station: StationView,
  ): Promise<string | null> {
    const seed = firstOf(
      await this.candidates.findMany([search.seed.candidateId]),
    );

    if (!seed) {
      return null;
    }

    if (iteration.reflects) {
      return this.reflectionBriefing(search, iteration, { station, seed });
    }

    const seedRan =
      (await this.replays.find(search.seed.replay.replayId))?.ranOriginals ??
      null;

    return this.proposalBriefing(
      search,
      iteration,
      { station, seed },
      seedRan,
      await this.lessons.forSearch({
        workspaceId: search.station.workspaceId.value,
        teamId: search.station.teamId.value,
        lineId: search.station.lineId.value,
        stationId: search.station.stationId.value,
        asks: [
          ...search.asks.map((each) => each.name.value),
          ...search.requested.map((each) => each.name.value),
        ],
      }),
    );
  }

  private proposalBriefing(
    search: Search,
    iteration: SearchIteration,
    { station, seed }: IterationContext,
    seedRan: readonly RunId[] | null,
    lessons: readonly SearchLesson[],
  ): string {
    const ceiling = search.budget.ceiling;
    const reflection = [...search.iterations]
      .reverse()
      .find((each) => each.reflects);

    return SearchBriefing.of({
      stationKey: station.key,
      stationName: station.name,
      lineKey: station.lineKey,
      seed: seed.block,
      iteration: iteration.number,
      iterations: search.budget.iterations,
      perIteration: Math.max(1, search.fundedProposals(seedRan)),
      left: search.budgetLeft,
      ceiling,
      searchedTasks: search.split.searchedTasks,
      heldOutTasks: search.split.heldOutTasks,
      objective: search.objective,
      keep: search.keep,
      unwritable: search.unwritable,
      configCauses: (reflection?.causes ?? []).filter(
        (each) => each.configCanFix,
      ),
      asks: search.asks
        .filter((each) => each.from <= iteration.number)
        .map((each) => each.hypothesis.value),
      pattern: search.aim && {
        shows: search.aim.shows,
        reproduction: reproductionText(search.aim),
        provesOnCanary: search.aim.provesOnCanary,
        onlyRemoves: search.aim.replaysUntrusted
          ? search.aim.unused.map((each) => `${each.part} ${each.name}`)
          : null,
        ladder: search.aim.ladder,
        runs: search.aim.runs
          .filter(
            (run) =>
              !search.split.heldOut.some((each) =>
                each.taskId.equals(run.taskId),
              ),
          )
          .map((each) => each.runId.value),
      },
      lessons,
    });
  }

  private async reflectionBriefing(
    search: Search,
    iteration: SearchIteration,
    { station }: IterationContext,
  ): Promise<string | null> {
    const focus = await this.reflectingOn(search, iteration);

    if (!focus) {
      return null;
    }

    const seed = search.seed.candidateId.equals(focus.incumbent);

    return ReflectionBriefing.of({
      stationKey: station.key,
      stationName: station.name,
      lineKey: station.lineKey,
      iteration: iteration.number,
      iterations: search.budget.iterations,
      incumbentName: seed
        ? SEED_NAME
        : (search.proposals.find((each) =>
            each.candidateId.equals(focus.incumbent),
          )?.name.value ?? SEED_NAME),
      seed,
      tasks: focus.tasks,
      keep: search.keep,
    });
  }

  private async reflectingOn(
    seen: Search,
    reflection: SearchIteration,
  ): Promise<ReflectionFocus | null> {
    const { minGain } = await this.healths.standardAt(seen.station);
    const replays = await this.replays.ofSearch(seen.id);

    return this.transaction.inTransaction(async () => {
      const search = await this.searches.locked(seen.id);
      const current = reflection.runId
        ? search?.iterationOf(reflection.runId)
        : null;

      if (!search || !current?.ownsActiveRun || !current.runId) {
        return null;
      }
      if (current.incumbent) {
        return { incumbent: current.incumbent, tasks: current.reflectedOn };
      }

      const failing = failingSearchedTasksOf(
        search,
        replays.map((each) => each.outcome()),
        minGain,
      );
      const reflecting = search.reflectingOn(
        current.runId,
        failing.candidateId,
        failing.tasks,
        this.clock.now(),
        () => RunId.of(this.ids.generate()),
      );
      const after = reflecting.iterationOf(current.runId);

      await this.searches.save(reflecting);

      return after?.ownsActiveRun && after.incumbent
        ? { incumbent: after.incumbent, tasks: after.reflectedOn }
        : null;
    });
  }
}
