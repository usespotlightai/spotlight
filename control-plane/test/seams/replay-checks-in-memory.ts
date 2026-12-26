// A station whose replay checks are kept in memory, with the real handlers and services over them. The oracles of
// replay checks share it.
import { StartReplayCheckHandler } from '@replays/application/commands/handlers/start-replay-check.handler';
import { StartReplayCheckCommand } from '@replays/application/commands/start-replay-check.command';
import type { ReplayCheckStartedOutcome } from '@replays/application/dto/replay-outcomes.dto';
import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import { CheckEvaluations } from '@replays/application/services/check-evaluations.service';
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
} from '@replays/application/services/replays.fake-spec';
import { SearchReplaysToReuse } from '@replays/application/services/search-replays-to-reuse.service';
import { StartCheckReplays } from '@replays/application/services/start-check-replays.service';
import { StartWantedBaseline } from '@replays/application/services/start-wanted-baseline.service';
import { StopSupersededChecks } from '@replays/application/services/stop-superseded-checks.service';
import type { ReplayCheck } from '@replays/domain/aggregates/replay-check.aggregate';
import { ReplayBaselineRequested } from '@replays/domain/events/replay-baseline-requested.event';
import { ReplayCheckStarted } from '@replays/domain/events/replay-check-started.event';
import {
  aSet,
  later,
  LIVE_FINGERPRINT,
  LIVE_HASHES,
  replayedAs,
  sha256,
} from '@replays/domain/replays.fake-spec';
import { CandidateScoring } from '@replays/domain/value-objects/candidate-scoring.vo';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationChanges } from '@replays/domain/value-objects/station-changes.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { StationHashes } from '@replays/domain/value-objects/station-hashes.vo';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export type Change = 'A' | 'B';

export interface CheckRequest {
  readonly change: Change;
  readonly pullRequest: number | null;
  readonly key: string;
}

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

export class CheckedStation {
  readonly memory = new InMemoryReplays();
  readonly suppliers = new FakeSuppliers();
  readonly checks = new InMemoryChecks(this.memory.events);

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

  constructor() {
    const set = withAcceptedChanges(this.suppliers.insights, aSet(3));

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
      const change: Change = JSON.stringify(block).includes(PROMPTS.A)
        ? 'A'
        : 'B';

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

  // Every replay runs to its end, and each task passes.
  finishes(): void {
    for (const replay of this.memory.replays.values()) {
      if (replay.isDispatching) {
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

  async resultOf(check: ReplayCheck): Promise<string> {
    return (await this.evaluations().of(check)).evaluation.result;
  }

  private evaluations(): CheckEvaluations {
    return new CheckEvaluations(
      this.memory.replayRepository,
      this.memory.setRepository,
      { scored: async () => new Map() },
      QUIET,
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
      judgesReading(),
    );
  }

  private start(
    { change, pullRequest, key }: CheckRequest,
    transaction: TransactionPort,
  ): Promise<ReplayCheckStartedOutcome> {
    return new StartReplayCheckHandler(
      accessFor(this.memory, this.suppliers),
      peopleWho(true),
      this.suppliers.configs,
      snapshotsFor(this.memory, this.suppliers),
      this.startingReplays(),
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
      judgesReading(),
    ).execute(
      new StartReplayCheckCommand(
        'team_1',
        {
          lineId: 'line_1',
          stationKey: 'build',
          station: blockOf(PROMPTS[change]),
          line: undefined,
          changed: {},
          reference: { commit: null, pullRequest },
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
      await this.startingReplays().started(event);
      await new StopSupersededChecks(
        this.checks,
        this.memory.replayRepository,
        this.clock,
        TRANSACTION,
      ).started(event);
    }
    if (event instanceof ReplayBaselineRequested) {
      await new StartWantedBaseline(
        this.checks,
        this.memory.setRepository,
        this.memory.replayRepository,
        this.memory.candidateRepository,
        this.clock,
        TRANSACTION,
        judgesReading(),
      ).requested(event);
    }
  }
}
