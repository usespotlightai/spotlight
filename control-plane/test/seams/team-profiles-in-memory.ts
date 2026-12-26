// The harness profiles and the judge of a team, in memory: what the oracle of the team's judge writes to.
import { HarnessProfile } from '@configuration/domain/aggregates/harness-profile.aggregate';
import { TeamJudge } from '@configuration/domain/aggregates/team-judge.aggregate';
import { HarnessProfileAlreadyExistsError } from '@configuration/domain/exceptions/harness-profile-already-exists.error';
import { HarnessProfileVersionConflictError } from '@configuration/domain/exceptions/harness-profile-version-conflict.error';
import { TeamJudgeAlreadyExistsError } from '@configuration/domain/exceptions/team-judge-already-exists.error';
import { TeamJudgeVersionConflictError } from '@configuration/domain/exceptions/team-judge-version-conflict.error';
import type { HarnessProfileRepository } from '@configuration/domain/repositories/harness-profile.repository';
import type { TeamJudgeRepository } from '@configuration/domain/repositories/team-judge.repository';
import type { HarnessProfileId } from '@configuration/domain/value-objects/harness-profile-id.vo';
import type { TeamJudgeId } from '@configuration/domain/value-objects/team-judge-id.vo';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { IdempotentCreatesPort } from '@shared-kernel/application/ports/idempotent-creates.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

interface Saves {
  saving(): Promise<void>;
  tell(events: readonly DomainEvent[], id: string): void;
}

// Saves as the database does: a row only over the version it was read at, and one row for each key of a team.
export class ProfileTable implements HarnessProfileRepository {
  #rows: readonly HarnessProfile[] = [];

  constructor(private readonly saves: Saves) {}

  async withId(id: HarnessProfileId): Promise<HarnessProfile | null> {
    return this.#rows.find((each) => each.id.equals(id)) ?? null;
  }

  async ofTeam(teamId: TeamId): Promise<readonly HarnessProfile[]> {
    return this.#rows.filter((each) => each.teamId.equals(teamId));
  }

  async save(profile: HarnessProfile): Promise<void> {
    await this.saves.saving();

    const stored = await this.withId(profile.id);

    if (profile.isNew) {
      if (this.#rows.some((each) => each.key.equals(profile.key))) {
        throw new HarnessProfileAlreadyExistsError(profile.key.value);
      }
    } else if (stored?.version !== profile.version) {
      throw new HarnessProfileVersionConflictError(profile.key.value);
    }

    this.#rows = [
      ...this.#rows.filter((each) => each !== stored),
      ...(profile.isDeleted
        ? []
        : [
            HarnessProfile.rehydrate({
              id: profile.id,
              teamId: profile.teamId,
              key: profile.key,
              settings: profile.settings,
              version: profile.version + 1,
            }),
          ]),
    ];
    this.saves.tell(profile.pullEvents(), profile.id.value);
  }
}

export class JudgeTable implements TeamJudgeRepository {
  #row: TeamJudge | null = null;

  constructor(private readonly saves: Saves) {}

  async withId(id: TeamJudgeId): Promise<TeamJudge | null> {
    return this.#row?.id.equals(id) ? this.#row : null;
  }

  async ofTeam(teamId: TeamId): Promise<TeamJudge | null> {
    return this.#row?.teamId.equals(teamId) ? this.#row : null;
  }

  async save(judge: TeamJudge): Promise<void> {
    await this.saves.saving();

    const stored = await this.withId(judge.id);

    if (judge.isNew) {
      if (this.#row) {
        throw new TeamJudgeAlreadyExistsError();
      }
    } else if (stored?.version !== judge.version) {
      throw new TeamJudgeVersionConflictError();
    }

    this.#row = judge.isDeleted
      ? null
      : TeamJudge.rehydrate({
          id: judge.id,
          teamId: judge.teamId,
          choice: judge.choice,
          version: judge.version + 1,
        });
    this.saves.tell(judge.pullEvents(), judge.id.value);
  }
}

interface Meanwhile {
  // Where the next request is met: as it waits for its lock, as its transaction starts, or once it has read all it goes by.
  readonly at: 'lock' | 'transaction' | 'save';
  readonly comes: () => Promise<void>;
}

interface Transaction {
  readonly outer: Transaction | null;
}

// A lock is kept until its transaction ends. A request that would wait for one that waits for it fails here.
class LockTable {
  #heldBy: Transaction | null = null;

  constructor(
    private readonly current: () => Transaction | null,
    private readonly meets: () => Promise<void>,
  ) {}

  async lock(): Promise<void> {
    await this.meets();

    if (this.#heldBy !== null && this.#heldBy !== this.current()) {
      throw new Error('It waits for a request that waits for it');
    }

    this.#heldBy = this.current();
  }

  endOf(transaction: Transaction): void {
    if (this.#heldBy === transaction) {
      this.#heldBy = null;
    }
  }
}

// One team's tables with its two locks, its transactions and its ids.
export class TeamTables implements TransactionPort, IdGeneratorPort {
  told: readonly string[] = [];
  // Comes where the next request is met, and is done before that one goes on.
  meanwhile: Meanwhile | null = null;
  readonly secretUses = new LockTable(
    () => this.#current,
    () => this.meets('lock'),
  );
  readonly stationReferences = new LockTable(
    () => this.#current,
    () => this.meets('lock'),
  );
  readonly profiles = new ProfileTable(this);
  readonly judges = new JudgeTable(this);
  readonly creates: IdempotentCreatesPort = {
    reserve: async () => ({ kind: 'new' }),
    recordCreated: async () => {},
  };
  #current: Transaction | null = null;
  #made = 0;

  generate(): string {
    this.#made += 1;

    return `made_${this.#made}`;
  }

  async inTransaction<T>(work: () => Promise<T>): Promise<T> {
    await this.meets('transaction');

    const transaction: Transaction = { outer: this.#current };

    this.#current = transaction;

    try {
      return await work();
    } finally {
      this.#current = transaction.outer;
      this.secretUses.endOf(transaction);
      this.stationReferences.endOf(transaction);
    }
  }

  async saving(): Promise<void> {
    await this.meets('save');
  }

  tell(events: readonly DomainEvent[], id: string): void {
    this.told = [
      ...this.told,
      ...events.map((each) => `${each.constructor.name} ${id}`),
    ];
  }

  // A request that is refused before that place, or finds nothing, meets nobody, and the other one still comes.
  async meetsNobody(): Promise<void> {
    if (this.meanwhile) {
      await this.meets(this.meanwhile.at);
    }
  }

  private async meets(at: Meanwhile['at']): Promise<void> {
    if (this.meanwhile?.at === at) {
      const { comes } = this.meanwhile;

      this.meanwhile = null;
      await comes();
    }
  }
}
