import type { RejectMemoryCommand } from '@memory/application/commands/reject-memory.command';
import type { MemoryPullRequestsPort } from '@memory/application/ports/memory-pull-requests.port';
import { memoryProposalsMark } from '@memory/application/rendering/memory-commit-marks';
import type { MemoryAccess } from '@memory/application/services/memory-access.service';
import { UnknownMemoryError } from '@memory/domain/exceptions/unknown-memory.error';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export class RejectMemoryHandler implements CommandHandlerPort<
  RejectMemoryCommand,
  void
> {
  constructor(
    private readonly access: MemoryAccess,
    private readonly sets: MemoryProposalSetRepository,
    private readonly pullRequests: MemoryPullRequestsPort,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: RejectMemoryCommand): Promise<void> {
    try {
      const reviewing = await this.access.toDecide(
        TeamId.of(command.teamId),
        TaskId.of(command.taskId),
        UserId.of(command.viewerId),
      );

      if (!reviewing) {
        throw new UnknownMemoryError(command.proposalId);
      }

      const runId = RunId.of(command.runId);
      const id = MemoryProposalId.of(command.proposalId);

      await this.lookedUp(reviewing.task.id, runId, id);
      await this.transaction.inTransaction(async () => {
        const set = await this.sets.forTaskLocked(reviewing.task.id);

        if (!set) {
          throw new UnknownMemoryError(command.proposalId);
        }

        await this.sets.save(
          set.reject({
            runId,
            id,
            by: reviewing.access.by,
            at: this.clock.now(),
          }),
        );
      });
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  /**
   * Asks the code host whether a person merged or closed the open pull request that holds the proposal, or pushed to
   * it, which Spotlight may not have heard of yet. Notes it so the reject is refused: the team decided already, or
   * Spotlight could not take the memory out.
   */
  private async lookedUp(
    taskId: TaskId,
    runId: RunId,
    id: MemoryProposalId,
  ): Promise<void> {
    const set = await this.sets.forTask(taskId);
    const proposal = set?.proposals.find(
      (each) => each.id.equals(id) && each.provenance.runId.equals(runId),
    );
    const written = proposal?.state === 'opened' ? proposal.written : null;
    const pullRequest =
      written &&
      set?.pullRequests.all.find(
        (each) => each.url.equals(written.pullRequest) && each.state === 'open',
      );

    if (!set || !pullRequest) {
      return;
    }

    const { url, repository, branch, number } = pullRequest;
    const state = await this.pullRequests.stateOf(
      set.workspaceId,
      repository,
      number,
    );

    if (
      state === 'open' &&
      !(await this.pullRequests.heldByAPerson(
        set.workspaceId,
        repository,
        branch,
        memoryProposalsMark(set.id),
      ))
    ) {
      return;
    }

    await this.transaction.inTransaction(async () => {
      const locked = await this.sets.forTaskLocked(taskId);

      if (locked) {
        await this.sets.save(
          state === 'open'
            ? locked.pullRequestHeld(url)
            : locked.pullRequestSettled({
                url,
                merged: state === 'merged',
                at: this.clock.now(),
              }),
        );
      }
    });
  }
}
