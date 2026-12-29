// A station whose replay checks are kept in memory, with the real handlers and services over them. The oracles of
// replay checks share it.
import { StartReplayCheckHandler } from '@replays/application/commands/handlers/start-replay-check.handler';
import { StopReplayCheckHandler } from '@replays/application/commands/handlers/stop-replay-check.handler';
import { StartReplayCheckCommand } from '@replays/application/commands/start-replay-check.command';
import { StopReplayCheckCommand } from '@replays/application/commands/stop-replay-check.command';
import type { ReplayCheckStartedOutcome } from '@replays/application/dto/replay-outcomes.dto';
import {
  A_JUDGE,
  A_JUDGE_PROFILE,
  judgesReading,
} from '@replays/application/ports/judges.fake-spec';
import type { PullRequestHeadsPort } from '@replays/application/ports/pull-request-heads.port';
import { AskedPushes } from '@replays/application/services/asked-pushes.service';
import { CheckEvaluations } from '@replays/application/services/check-evaluations.service';
import { EnsureCheckBaselines } from '@replays/application/services/ensure-check-baselines.service';
import {
  ACTOR,
  accessFor,
  calibrationsFor,
  FakePulledChanges,
  FakeSuppliers,
  InMemoryChecks,
  InMemoryReplays,
  peopleWho,
  QUIET,
  refreshingFor,
  snapshotsFor,
  TRANSACTION,
  withAcceptedChanges,
  STATION_VIEW,
} from '@replays/application/services/replays.fake-spec';
import { SearchReplaysToReuse } from '@replays/application/services/search-replays-to-reuse.service';
import { StartCheckReplays } from '@replays/application/services/start-check-replays.service';
import { StartWantedBaseline } from '@replays/application/services/start-wanted-baseline.service';
import { StopSupersededChecks } from '@replays/application/services/stop-superseded-checks.service';
import type { ReplayCheck } from '@replays/domain/aggregates/replay-check.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { ReplayBaselineRequested } from '@replays/domain/events/replay-baseline-requested.event';
import { ReplayCheckStarted } from '@replays/domain/events/replay-check-started.event';
import {
  aSet,
  later,
  LIVE_FINGERPRINT,
  LIVE_HASHES,
  replayedAs,
  sha256,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { CandidateScoring } from '@replays/domain/value-objects/candidate-scoring.vo';
import { CheckedChange } from '@replays/domain/value-objects/checked-change.vo';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationChanges } from '@replays/domain/value-objects/station-changes.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { StationHashes } from '@replays/domain/value-objects/station-hashes.vo';
import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export type Change = 'A' | 'B' | 'C' | 'D';

export interface CheckRequest {
  readonly change: Change;
  readonly pullRequest: number | null;
  readonly key: string;
  // An old CI job that runs again: nobody pushed.
  readonly isOldJob?: boolean;
  // The commit it asks for, where several requests ask for one: else each has its own.
  readonly commit?: string;
}

// The last commit of the base branch, which nobody pushed for a pull request.
export const OF_THE_BASE = 'the last commit of the base branch';

export const pushOf = ({ commit, key }: CheckRequest): string => commit ?? key;

interface Pending {
  readonly answer: Promise<ReplayCheckStartedOutcome>;
  readonly goOn: () => void;
}

const SCORING = CandidateScoring.of({
  checksChanges: true,
  judge: JudgeCriteria.of({ claims: [] }),
  rubricVersion: null,
});

const PROMPTS: Record<Change, string> = {
  A: 'Build it carefully.',
  B: 'Build it twice.',
  C: 'Build it at last.',
  D: 'Build it once more.',
};

const blockOf = (prompt: string) => ({
  key: 'build',
  name: 'Build',
  kind: 'work',
  prompt,
  check: 'npm test',
});

const hashesOf = (change: Change): StationHashes =>
  StationHashes.of({
    behaviour: sha256(PROMPTS[change]),
    scoring: sha256(`${PROMPTS[change]} scored`),
  });

const commitOf = (key: string): string => sha256(key).slice(0, 40);

export class CheckedStation {
  readonly memory = new InMemoryReplays();
  readonly suppliers = new FakeSuppliers();
  readonly checks = new InMemoryChecks(this.memory.events);
  hasJudge = true;
  // What GitHub has at the head of each pull request, and whether it says so.
  readonly heads = new Map<number, string>();
  headsAreKnown = true;

  private readonly judges = judgesReading(() =>
    this.hasJudge
      ? { status: 'set', judge: A_JUDGE, profile: A_JUDGE_PROFILE }
      : { status: 'unset' },
  );

  private readonly answered = new Map<string, string>();
  private readonly pending = new Map<number, Pending>();
  private minutes = 0;
  private generated = 0;
  private heard = 0;

  private readonly ids = {
    generate: (): string => {
      this.generated += 1;
      return `made_${this.generated}`;
    },
  };

  private readonly clock = {
    now: () => later(this.minutes * 60_000),
    sleep: async () => {},
  };

  // Without its replays started at once, a check waits until its start is heard, as after a restart right after it was written.
  constructor(
    private readonly startsAtOnce = true,
    tasks = 3,
  ) {
    const set = withAcceptedChanges(this.suppliers.insights, aSet(tasks));

    set.pullEvents();
    this.memory.sets.set(set.id.value, set);
    this.writes(30);
    this.suppliers.configs.live = async () => ({
      lineKey: 'delivery',
      block: StationBlock.of(blockOf('Build it.')),
      fingerprint: LIVE_FINGERPRINT,
      agentFingerprint: LIVE_FINGERPRINT,
      scoring: SCORING,
      hashes: LIVE_HASHES,
      threshold: this.suppliers.lines.threshold,
      search: null,
      agent: null,
    });
    this.suppliers.configs.validate = async (_line, _station, block) => {
      const written = JSON.stringify(block);
      const change = (['A', 'B', 'C', 'D'] as const).find((each) =>
        written.includes(PROMPTS[each]),
      );

      if (change === undefined) {
        throw new Error(`no change writes ${written}`);
      }

      return {
        ok: true,
        fingerprint: StationFingerprint.of(sha256(`${change} as written`)),
        hashes: hashesOf(change),
        liveHashes: LIVE_HASHES,
        scoring: SCORING,
        changedFrom: StationChanges.none(LIVE_FINGERPRINT),
        dependsOn: { harnessProfile: null, skills: [], tools: [] },
        liveDependsOn: { harnessProfile: null, skills: [], tools: [] },
        block: StationBlock.of(block),
      };
    };
  }

  // The replay_check ceiling that the line writes.
  writes(ceiling: number): void {
    this.suppliers.lines.threshold = ReplayThreshold.of({
      maxRegressions: 1,
      ceiling,
      currency: 'USD',
      minGain: 0.05,
    });
  }

  minutePasses(): void {
    this.minutes += 1;
  }

  // As told by a server whose clock is behind the one that wrote last.
  clockFallsBack(): void {
    this.minutes -= 1;
  }

  // A commit comes to the head of the pull request: a new one, or one from before.
  comesToHead(request: CheckRequest): void {
    if (request.pullRequest !== null) {
      this.heads.set(request.pullRequest, commitOf(pushOf(request)));
    }
  }

  // A request that has read all it decides by, and is about to write.
  async asks(request: number, asked: CheckRequest): Promise<void> {
    let goOn = (): void => {};
    let reached = (): void => {};
    const writing = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const released = new Promise<void>((resolve) => {
      goOn = resolve;
    });
    const answer = this.start(asked, {
      inTransaction: async (work) => {
        reached();
        await released;

        return work();
      },
    });

    this.pending.set(request, { answer, goOn });
    await Promise.race([writing, answer]);
  }

  writesDown(request: number): Promise<ReplayCheckStartedOutcome> {
    const pending = this.pending.get(request);

    if (!pending) {
      throw new Error(`request ${request} was not made`);
    }

    pending.goOn();

    return pending.answer;
  }

  // Everyone hears of what was written since.
  async hears(): Promise<void> {
    while (this.heard < this.memory.events.length) {
      const event = this.memory.events[this.heard];

      this.heard += 1;
      await this.hear(event);
    }
  }

  // Every one of these replays runs to its end, and each task passes.
  finishes(which: (replay: Replay) => boolean = () => true): void {
    for (const replay of this.memory.replays.values()) {
      if (replay.isDispatching && which(replay)) {
        this.memory.replays.set(
          replay.id.value,
          replayedAs(
            replay,
            () => 'completed',
            1,
            'USD',
            undefined,
            () => RunId.of(this.ids.generate()),
          ),
        );
      }
    }
  }

  protected stopped(replay: Replay): Replay {
    return replay.stop(
      this.clock.now(),
      ChangeActor.spotlight(replay.workspaceId),
      'requested',
    );
  }

  isCheckOf(check: ReplayCheck, change: Change): boolean {
    return check.checks(CheckedChange.of(hashesOf(change), LIVE_HASHES));
  }

  async resultOf(check: ReplayCheck): Promise<string> {
    return (await this.evaluations().of(check)).evaluation.result;
  }

  // False when the check has ended, and nothing stops.
  async stops(check: ReplayCheck): Promise<boolean> {
    try {
      await new StopReplayCheckHandler(
        accessFor(this.memory, this.suppliers),
        this.checks,
        this.memory.whileRunsStart(),
        this.evaluations(),
        this.clock,
        TRANSACTION,
      ).execute(new StopReplayCheckCommand('team_1', check.id.value, ACTOR));

      return true;
    } catch (error) {
      if (error instanceof ApplicationError && error.kind === 'conflict') {
        return false;
      }
      throw error;
    }
  }

  // The team sets its judge or removes it, and the checks that waited for one hear of it.
  async judgeIs(set: boolean): Promise<void> {
    this.hasJudge = set;
    await this.startingReplays().judgeChanged(STATION.teamId);
  }

  startHeard(event: ReplayCheckStarted): Promise<void> {
    return this.startingReplays().started(event);
  }

  replacementHeard(event: ReplayCheckStarted): Promise<void> {
    return this.superseding().started(event);
  }

  baselineRequestHeard(event: ReplayBaselineRequested): Promise<void> {
    return new StartWantedBaseline(
      this.checks,
      this.memory.setRepository,
      this.memory.replayRepository,
      this.memory.candidateRepository,
      this.clock,
      TRANSACTION,
      this.judges,
    ).requested(event);
  }

  // The job that looks after checks still waiting for a baseline.
  looksForBaselines(): Promise<void> {
    return new EnsureCheckBaselines(
      this.checks,
      this.evaluations(),
      this.memory.setRepository,
      this.memory.replayRepository,
      this.suppliers.configs,
      snapshotsFor(this.memory, this.suppliers),
      calibrationsFor(this.memory, this.suppliers),
      this.ids,
      this.clock,
      TRANSACTION,
      partial<LoggerPort>({
        warn: (context: unknown) => {
          throw new Error(JSON.stringify(context));
        },
      }),
      this.judges,
    ).processDue();
  }

  private readonly headsSaid: PullRequestHeadsPort = {
    headOf: async (_workspace, { repository, number }) => {
      const commit = this.heads.get(number);

      if (
        repository.value !== STATION_VIEW.source?.repository.value ||
        commit === undefined
      ) {
        throw new Error(`no pull request ${repository.value}#${number}`);
      }

      return this.headsAreKnown ? { commit, merged: null } : null;
    },
    // Each commit was forced onto the branch from the same base.
    lastSharedBy: async (_workspace, _repository, one, other) =>
      one === other ? one : '0'.repeat(40),
    isOnBaseOrDefault: async (_workspace, { repository, number }, commit) => {
      if (
        repository.value !== STATION_VIEW.source?.repository.value ||
        !this.heads.has(number)
      ) {
        throw new Error(`no pull request ${repository.value}#${number}`);
      }

      return commit === commitOf(OF_THE_BASE);
    },
  };

  private evaluations(): CheckEvaluations {
    return new CheckEvaluations(
      this.memory.replayRepository,
      this.memory.setRepository,
      { scored: async () => new Map() },
      QUIET,
    );
  }

  private superseding(
    transaction: TransactionPort = TRANSACTION,
  ): StopSupersededChecks {
    return new StopSupersededChecks(
      this.checks,
      this.memory.setRepository,
      this.memory.whileRunsStart(),
      this.evaluations(),
      this.clock,
      transaction,
    );
  }

  private startingReplays(): StartCheckReplays {
    return new StartCheckReplays(
      this.checks,
      this.memory.replayRepository,
      this.memory.candidateRepository,
      this.memory.setRepository,
      snapshotsFor(this.memory, this.suppliers),
      calibrationsFor(this.memory, this.suppliers),
      this.ids,
      this.clock,
      TRANSACTION,
      this.judges,
    );
  }

  private start(
    request: CheckRequest,
    transaction: TransactionPort,
  ): Promise<ReplayCheckStartedOutcome> {
    const { change, pullRequest, key } = request;

    return new StartReplayCheckHandler(
      accessFor(this.memory, this.suppliers),
      peopleWho(true),
      this.suppliers.configs,
      snapshotsFor(this.memory, this.suppliers),
      this.startsAtOnce
        ? this.startingReplays()
        : partial<StartCheckReplays>({ replayOf: async () => {} }),
      this.superseding(transaction),
      new AskedPushes(
        this.checks,
        this.headsSaid,
        { sleep: () => new Promise<void>(() => {}) },
        QUIET,
      ),
      this.evaluations(),
      new SearchReplaysToReuse(
        this.memory.replayRepository,
        this.memory.candidateRepository,
      ),
      this.memory.setRepository,
      this.checks,
      {
        reserve: async (create) => this.answerTo(create.key.value),
        recordCreated: async (create, id) => {
          this.answered.set(create.key.value, id);
        },
      },
      { lookup: async (create) => this.answerTo(create.key.value) },
      { sha256 },
      this.ids,
      this.clock,
      transaction,
      QUIET,
      { of: async () => ({ hooks: [], onMarksAsPlanned: [], secrets: [] }) },
      { startingAt: async () => [], read: async () => [] },
      refreshingFor(
        this.memory,
        this.suppliers,
        this.suppliers.insights,
        new FakePulledChanges(),
      ),
      calibrationsFor(this.memory, this.suppliers),
      {
        ofPattern: async () => ({ kind: 'unknown' }),
        ofPullRequest: async () => null,
      },
      this.judges,
    ).execute(
      new StartReplayCheckCommand(
        'team_1',
        {
          lineId: 'line_1',
          stationKey: 'build',
          station: blockOf(PROMPTS[change]),
          line: undefined,
          changed: {},
          reference: { commit: commitOf(pushOf(request)), pullRequest },
        },
        1,
        ACTOR,
        key,
      ),
    );
  }

  private answerTo(
    key: string,
  ):
    | { readonly kind: 'new' }
    | { readonly kind: 'already-created'; readonly createdId: string } {
    const createdId = this.answered.get(key);

    return createdId === undefined
      ? { kind: 'new' }
      : { kind: 'already-created', createdId };
  }

  private async hear(event: DomainEvent): Promise<void> {
    if (event instanceof ReplayCheckStarted) {
      await this.startHeard(event);
      await this.replacementHeard(event);
    }
    if (event instanceof ReplayBaselineRequested) {
      await this.baselineRequestHeard(event);
    }
  }
}
