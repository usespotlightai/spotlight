import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TaskProposal } from '@work/domain/entities/task-proposal.entity';
import { InvalidTaskProposalError } from '@work/domain/exceptions/invalid-task-proposal.error';
import type { ProposalPosition } from '@work/domain/value-objects/proposal-position.vo';

export interface NumberedProposal {
  readonly number: number;
  readonly proposal: TaskProposal;
}

const numbered = (
  list: readonly NumberedProposal[],
  number: number,
  purpose: string,
): TaskProposal => {
  const found = list.find((each) => each.number === number);

  if (!found) {
    throw new InvalidTaskProposalError(
      `There is no proposal ${number} to ${purpose}.`,
    );
  }

  return found.proposal;
};

export const ProposalList = {
  numbersOf(
    list: readonly NumberedProposal[],
    positions: readonly ProposalPosition[],
  ): readonly number[] {
    return list
      .filter((each) =>
        positions.some((position) => each.proposal.position.equals(position)),
      )
      .map((each) => each.number);
  },

  answered(
    list: readonly NumberedProposal[],
    replaces: readonly number[],
  ): {
    readonly number: number;
    readonly blockedBy: readonly number[];
    readonly replaced: readonly number[];
  } {
    const latest = list[list.length - 1];

    return {
      number: latest.number,
      blockedBy: ProposalList.numbersOf(list, latest.proposal.blockedBy),
      replaced: list
        .filter((each) => replaces.includes(each.number))
        .map((each) => each.number),
    };
  },

  // Also those that somebody decided on already.
  named(
    list: readonly NumberedProposal[],
    numbers: readonly number[],
  ): readonly TaskProposal[] {
    return [...new Set(numbers)].map((number) =>
      numbered(list, number, 'replace'),
    );
  },

  replacedBy(
    list: readonly NumberedProposal[],
    numbers: readonly number[],
    by: ProposalPosition,
    at: Date,
  ): readonly TaskProposal[] {
    return ProposalList.named(list, numbers)
      .filter((proposal) => proposal.isOpen)
      .map((proposal) => proposal.replace(by, at));
  },

  positionsOf(
    list: readonly NumberedProposal[],
    numbers: readonly number[],
  ): readonly ProposalPosition[] {
    return [...new Set(numbers)].map((number) => {
      const proposal = numbered(list, number, 'wait for');

      if (!proposal.blocks) {
        throw new InvalidTaskProposalError(
          `Proposal ${number} is ${proposal.state}. A proposal cannot wait for it.`,
        );
      }

      return proposal.position;
    });
  },

  blockersOf(
    list: readonly NumberedProposal[],
    proposal: TaskProposal,
  ): readonly TaskId[] {
    const proposed = proposal.blockedBy.flatMap((position) => {
      const earlier = list.find((each) =>
        each.proposal.position.equals(position),
      );

      if (!earlier) {
        throw new InvalidTaskProposalError('A required proposal is missing.');
      }

      if (earlier.proposal.taskId) {
        return [earlier.proposal.taskId];
      }

      if (earlier.proposal.awaitsTask) {
        throw new InvalidTaskProposalError(
          `Spotlight is still creating the task for proposal ${earlier.number}. Try again in a few seconds.`,
        );
      }

      if (earlier.proposal.blocks) {
        throw new InvalidTaskProposalError(
          `Create the task for proposal ${earlier.number} first.`,
        );
      }

      return [];
    });

    return [...proposed, ...proposal.blockedByTasks];
  },
};
