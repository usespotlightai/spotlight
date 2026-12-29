import type { ChangeStackGeneratorPort } from '@change-review/application/ports/change-stack-generator.port';
import type { ChangeStackLocksPort } from '@change-review/application/ports/change-stack-locks.port';
import type {
  DiffReaderPort,
  DiffSources,
  ReadDiff,
} from '@change-review/application/ports/diff-reader.port';
import type { SymbolIndexerPort } from '@change-review/application/ports/symbol-indexer.port';
import { drafted } from '@change-review/application/services/stack-drafting';
import { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { DiffTooLargeError } from '@change-review/domain/exceptions/diff-too-large.error';
import type { ChangeStackRepository } from '@change-review/domain/repositories/change-stack.repository';
import type { CodeReading } from '@change-review/domain/services/code-reading';
import { factsOf } from '@change-review/domain/services/diff-facts';
import {
  awaitsTwin,
  readyTwinOf,
} from '@change-review/domain/services/held-stacks';
import { sessionRunFor } from '@change-review/domain/services/session-run';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import type { CheckRequest } from '@change-review/domain/value-objects/check-request.vo';
import { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import type { RunAttempt } from '@change-review/domain/value-objects/run-attempt.vo';
import { StackFacts } from '@change-review/domain/value-objects/stack-facts.vo';
import { StackOrigin } from '@change-review/domain/value-objects/stack-origin.vo';
import {
  NO_INDEX,
  type SymbolIndex,
} from '@change-review/domain/value-objects/symbol-index.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface StackSource {
  readonly origin: StackOrigin;
  readonly taskId: TaskId | null;
  readonly teamOfRun: TeamId | null;
  readonly trial: boolean;
  readonly checkouts: number;
  readonly workspaceId: WorkspaceId;
}

export interface HandOver extends Omit<StackSource, 'origin'> {
  readonly attempt: RunAttempt;
}

export interface PreparedStack {
  readonly id: ChangeStackId;
  readonly source: StackSource;
  readonly input: StackInput;
  readonly change: ReadChange | null;
}

interface ReadChange {
  readonly diff: ReadDiff['diff'];
  readonly index: SymbolIndex;
}

export interface StackInput {
  /** The output of git diff, or null for a change too large to hand over. */
  readonly diff: string | null;
  /** The stand-ins that took the place of secret values in the diff. */
  readonly redacted?: readonly string[];
  readonly owner: string;
  readonly repository: string | null;
  readonly base: string | null;
  readonly request: CheckRequest | null;
}

export class GenerateChangeStack {
  constructor(
    private readonly stacks: ChangeStackRepository,
    private readonly generator: ChangeStackGeneratorPort,
    private readonly reader: DiffReaderPort,
    private readonly reading: CodeReading,
    private readonly indexer: SymbolIndexerPort,
    private readonly locks: ChangeStackLocksPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  /** Makes the stack of one hand-over once: a runner that lost the answer hands the same change over again. */
  async begin(
    handOver: HandOver,
    input: StackInput & { readonly repository: string },
  ): Promise<ChangeStack> {
    const id = ChangeStackId.ofHandOver(
      handOver.attempt,
      RepositoryName.of(input.repository),
    );
    const made = await this.stacks.find(id);

    if (made) {
      return made;
    }

    const { taskId } = handOver;
    const { runId } = handOver.attempt;
    const prepared = await this.prepare(
      { ...handOver, origin: StackOrigin.run(runId) },
      input,
      id,
    );

    return this.locks.stackingFor(
      taskId ?? runId,
      async () =>
        (await this.stacks.find(id)) ??
        this.start(prepared, taskId ? await this.stacks.ofTask(taskId) : []),
    );
  }

  async prepare(
    source: StackSource,
    input: StackInput,
    id = ChangeStackId.of(this.ids.generate()),
  ): Promise<PreparedStack> {
    const read = this.read(input.diff);

    return {
      id,
      source,
      input,
      change: read && {
        diff: read.diff.redactedWith(input.redacted ?? []),
        index: await this.indexOf(id, read.sources),
      },
    };
  }

  private read(diff: string | null): ReadDiff | null {
    if (diff === null) {
      return null;
    }

    try {
      return this.reader.read(diff);
    } catch (error) {
      if (error instanceof DiffTooLargeError) {
        return null;
      }
      throw error;
    }
  }

  async start(
    prepared: PreparedStack,
    taskStacks: readonly ChangeStack[],
  ): Promise<ChangeStack> {
    const { source, input, change } = prepared;
    const started = {
      id: prepared.id,
      origin: source.origin,
      taskId: source.taskId,
      teamOfRun: source.teamOfRun,
      trial: source.trial,
      checkouts: source.checkouts,
      workspaceId: source.workspaceId,
      owner: input.owner,
      repository: input.repository,
      base: input.base,
      request: input.request,
      now: this.clock.now(),
    };
    const stack = change
      ? ChangeStack.startGeneration({
          ...started,
          diff: change.diff,
          facts: StackFacts.of(
            factsOf(change.diff, this.reading, change.index),
          ),
          taskStacks,
        })
      : ChangeStack.tooLarge(started);

    await this.stacks.add(stack);

    return stack;
  }

  private async indexOf(
    id: ChangeStackId,
    sources: DiffSources,
  ): Promise<SymbolIndex> {
    try {
      return await this.indexer.index(sources);
    } catch (error) {
      this.logger.warn(
        { changeStackId: id.value, error },
        'The changed code could not be indexed; generating from the diff alone',
      );
      return NO_INDEX;
    }
  }

  /**
   * Lets another stack of the same change be drafted first, so that one session drafts both, and tells whether it did.
   * Decided and saved for one stack of the task at a time: of two that start together, the first lets the second go.
   */
  async letTwinGoFirst(stack: ChangeStack): Promise<boolean> {
    const { taskId } = stack;

    if (!taskId || !stack.inLine.asksForDraft || !stack.needsModel) {
      return false;
    }

    return this.locks.stackingFor(taskId, async () => {
      const now = this.clock.now();
      const waits = awaitsTwin(stack, await this.stacks.ofTask(taskId), now);

      if (waits) {
        await this.stacks.save(stack.stepBack(now));
      }

      return waits;
    });
  }

  async generated(stack: ChangeStack): Promise<ChangeStack> {
    const previous = stack.previous
      ? await this.stacks.find(stack.previous)
      : null;

    if (!stack.needsModel) {
      return stack.completeWithoutDraft(this.clock.now(), { previous });
    }

    const reused = previous && stack.reusedFrom(previous, this.clock.now());

    if (reused) {
      return reused;
    }

    const taskStacks = stack.taskId
      ? await this.stacks.ofTask(stack.taskId)
      : [];
    const twin = readyTwinOf(stack, taskStacks);
    const copied =
      twin && stack.copiedFrom(twin, this.clock.now(), { previous });

    if (copied) {
      return copied;
    }

    const basis = sessionRunFor(stack, taskStacks);

    if (!basis) {
      this.logger.warn(
        { changeStackId: stack.id.value, state: stack.state },
        'No run of the task can host the session drafting the change stack, so it is not generated',
      );
      return stack.stopUndrafted(this.clock.now());
    }

    return drafted(
      this.generator,
      stack,
      {
        workspaceId: stack.workspaceId.value,
        round: stack.draftingRound(),
        basedOnRun: basis,
        diff: stack.diff,
        repository: stack.repository,
        facts: stack.facts,
        problems: stack.problems,
        previous: stack.previousStack(previous),
      },
      (drafting, cohorts) =>
        drafting.propose(cohorts, this.clock.now(), { previous }),
      this.clock.now(),
      this.logger,
    );
  }
}
