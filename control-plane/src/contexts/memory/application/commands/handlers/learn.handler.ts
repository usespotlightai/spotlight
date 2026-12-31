import type {
  LearnCommand,
  MemoryLesson,
} from '@memory/application/commands/learn.command';
import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import type {
  TaughtAnswer,
  WorkPort,
} from '@memory/application/ports/work.port';
import type { AlikeMemories } from '@memory/application/services/alike-memories.service';
import { onceMore } from '@memory/application/services/once-more';
import type { RunnerMemoryLoader } from '@memory/application/services/runner-memory-loader.service';
import { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import type { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import { AlikeMemoriesError } from '@memory/domain/exceptions/alike-memories.error';
import { MemoryAwaitsDecisionError } from '@memory/domain/exceptions/memory-awaits-decision.error';
import { NothingToLearnError } from '@memory/domain/exceptions/nothing-to-learn.error';
import { UnknownAnswerError } from '@memory/domain/exceptions/unknown-answer.error';
import { UnknownMemoryError } from '@memory/domain/exceptions/unknown-memory.error';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import { Remembering } from '@memory/domain/services/remembering';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import type { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

type NewMemory = Extract<MemoryLesson, { readonly kind: 'remember' }>;

export class LearnHandler implements CommandHandlerPort<LearnCommand, string> {
  constructor(
    private readonly loader: RunnerMemoryLoader,
    private readonly work: WorkPort,
    private readonly sets: MemoryProposalSetRepository,
    private readonly standing: StandingMemoriesPort,
    private readonly alike: AlikeMemories,
    private readonly transaction: TransactionPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: LearnCommand): Promise<string> {
    try {
      const run = await this.loader.leased(
        RunId.of(command.runId),
        RunnerId.of(command.runnerId),
      );

      return await onceMore(async () => {
        const taught = await this.taughtTo(run.id, command.answer);
        const remembering = Remembering.of({
          taskId: taught.taskId,
          runId: run.id,
          asOf: run.asOf,
          isolated: run.isolated,
          trial: run.trial,
        });

        return this.transaction.inTransaction(() =>
          this.learned(remembering, taught, command.lesson),
        );
      });
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async taughtTo(runId: RunId, answer: string): Promise<TaughtAnswer> {
    const taught = await this.work.taughtTo(runId, answer);

    if (!taught) {
      throw new UnknownAnswerError(answer);
    }

    if (taught.kind === 'refused') {
      throw new NothingToLearnError(taught.why);
    }

    return taught;
  }

  private async learned(
    remembering: Remembering,
    taught: TaughtAnswer,
    lesson: MemoryLesson,
  ): Promise<string> {
    const found = await this.sets.forTaskLocked(taught.taskId);
    const set =
      found ??
      MemoryProposalSet.create({
        id: MemoryProposalSetId.of(this.ids.generate()),
        taskId: taught.taskId,
        workspaceId: taught.workspaceId,
      });
    const { main, all } =
      lesson.kind === 'forget'
        ? await this.toForget(remembering, taught, lesson)
        : await this.toRemember(remembering, taught, lesson);
    const next = set.learn(all);

    if (next !== set) {
      if (lesson.kind === 'remember') {
        await this.assertNamesAlike(main, lesson);
      }

      await this.assertNotProposed(all);

      await (found ? this.sets.save(next) : this.sets.add(next));
    }

    const stored = next.findProposal(main);

    if (!stored) {
      throw new UnknownMemoryError(main.id.value);
    }

    return stored.id.value;
  }

  private async toForget(
    remembering: Remembering,
    at: TaughtAnswer,
    { key, because }: { readonly key: string; readonly because: string },
  ): Promise<{ main: MemoryProposal; all: readonly MemoryProposal[] }> {
    const main = remembering.forgettingOf({
      id: this.nextId(),
      memory: await this.standingWith(at.runContext.teamId, key),
      because,
      at,
      now: this.clock.now(),
    });

    return { main, all: [main] };
  }

  private async toRemember(
    remembering: Remembering,
    at: TaughtAnswer,
    lesson: NewMemory,
  ): Promise<{ main: MemoryProposal; all: readonly MemoryProposal[] }> {
    const now = this.clock.now();
    const replaced =
      lesson.replaces === null
        ? null
        : await this.standingWith(at.runContext.teamId, lesson.replaces);
    const main = remembering.proposalOf({
      id: this.nextId(),
      remembered: lesson,
      replaced,
      at,
      now,
    });

    return {
      main,
      all: replaced
        ? [
            main,
            remembering.replacedBy(main, {
              id: this.nextId(),
              memory: replaced,
              at,
              now,
            }),
          ]
        : [main],
    };
  }

  private async assertNamesAlike(
    proposal: MemoryProposal,
    { replaces, beside }: NewMemory,
  ): Promise<void> {
    const { teamId } = proposal.scope;
    const named: StandingMemory[] = [];

    for (const key of [...(replaces === null ? [] : [replaces]), ...beside]) {
      named.push(await this.standingWith(teamId, key));
    }

    const unnamed = (await this.alike.standingLike(proposal)).filter(
      ({ key }) => !named.some((each) => each.key.equals(key)),
    );

    if (unnamed.length > 0) {
      throw new AlikeMemoriesError(unnamed);
    }
  }

  private async assertNotProposed(
    lesson: readonly MemoryProposal[],
  ): Promise<void> {
    for (const each of lesson) {
      if (await this.alike.alreadyProposed(each)) {
        throw new MemoryAwaitsDecisionError();
      }
    }
  }

  private async standingWith(
    teamId: TeamId,
    raw: string,
  ): Promise<StandingMemory> {
    const key = MemoryKey.parse(raw);
    const memory = firstOf(await this.standing.withKeys(teamId, [key], null));

    if (!memory) {
      throw new UnknownMemoryError(key.value);
    }

    return memory;
  }

  private nextId(): MemoryProposalId {
    return MemoryProposalId.of(this.ids.generate());
  }
}
