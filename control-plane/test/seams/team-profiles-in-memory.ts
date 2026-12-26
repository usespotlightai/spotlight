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
import type {
  IdempotentCreatesPort,
  IdempotentReservation,
} from '@shared-kernel/application/ports/idempotent-creates.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

type Tell = (events: readonly DomainEvent[], id: string) => void;

// Saves as the database does: a row only over the version it was read at, and one row for each key of a team.
export class ProfileTable implements HarnessProfileRepository {
  #rows: readonly HarnessProfile[] = [];

  constructor(private readonly tell: Tell) {}

  async withId(id: HarnessProfileId): Promise<HarnessProfile | null> {
    return this.#rows.find((each) => each.id.equals(id)) ?? null;
  }

  async ofTeam(teamId: TeamId): Promise<readonly HarnessProfile[]> {
    return this.#rows.filter((each) => each.teamId.equals(teamId));
  }

  async save(profile: HarnessProfile): Promise<void> {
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
    this.tell(profile.pullEvents(), profile.id.value);
  }
}

export class JudgeTable implements TeamJudgeRepository {
  #row: TeamJudge | null = null;

  constructor(private readonly tell: Tell) {}

  async withId(id: TeamJudgeId): Promise<TeamJudge | null> {
    return this.#row?.id.equals(id) ? this.#row : null;
  }

  async ofTeam(teamId: TeamId): Promise<TeamJudge | null> {
    return this.#row?.teamId.equals(teamId) ? this.#row : null;
  }

  async save(judge: TeamJudge): Promise<void> {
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
    this.tell(judge.pullEvents(), judge.id.value);
  }
}

interface Meanwhile {
  readonly at: 'lock' | 'transaction';
  readonly goesFirst: () => Promise<void>;
}

// One team's tables with its lock, its transactions and its ids.
export class TeamTables
  implements TransactionPort, IdempotentCreatesPort, IdGeneratorPort
{
  told: readonly string[] = [];
  // Comes where the next request waits, and is done before that one goes on.
  meanwhile: Meanwhile | null = null;
  readonly profiles = new ProfileTable((events, id) => this.tell(events, id));
  readonly judges = new JudgeTable((events, id) => this.tell(events, id));
  #made = 0;

  // An id is given out for good only once its row is stored, so that the ids of a history can be counted.
  generate(): string {
    return `id_${this.#made + 1}`;
  }

  async lock(): Promise<void> {
    await this.meets('lock');
  }

  async inTransaction<T>(work: () => Promise<T>): Promise<T> {
    await this.meets('transaction');

    return work();
  }

  async reserve(): Promise<IdempotentReservation> {
    return { kind: 'new' };
  }

  async recordCreated(): Promise<void> {
    this.#made += 1;
  }

  // A request for something that is not there meets nobody, and the other one still comes.
  async meetsNobody(): Promise<void> {
    if (this.meanwhile) {
      await this.meets(this.meanwhile.at);
    }
  }

  private tell(events: readonly DomainEvent[], id: string): void {
    this.told = [
      ...this.told,
      ...events.map((each) => `${each.constructor.name} ${id}`),
    ];
  }

  private async meets(at: Meanwhile['at']): Promise<void> {
    if (this.meanwhile?.at === at) {
      const { goesFirst } = this.meanwhile;

      this.meanwhile = null;
      await goesFirst();
    }
  }
}
