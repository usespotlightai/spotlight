import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { Attached } from '@work/application/rendering/attached';
import { blockersOf } from '@work/application/services/blockers';
import { InvalidToolInputError } from '@work/domain/exceptions/invalid-tool-input.error';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { Blocking } from '@work/domain/services/blocking';
import type { AttachmentId } from '@work/domain/value-objects/attachment-id.vo';
import { Branch } from '@work/domain/value-objects/branch.vo';
import { TaskDescription } from '@work/domain/value-objects/task-description.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import type { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';

const PROPOSAL_NUMBER = /^#?\d+$/;

export interface ProposalRequest {
  readonly named: { readonly line: string; readonly station: string };
  readonly title: TaskTitle;
  readonly description: TaskDescription | null;
  readonly base: Branch | null;
  readonly attach: readonly AttachmentId[];
  readonly replaces: readonly number[];
  readonly blockedBy: readonly number[];
  readonly blockedByTasks: readonly TaskId[];
}

export interface ProposalAnswer {
  readonly number: number;
  readonly blockedByTasks: readonly TaskId[];
  readonly next: string;
}

const proposalNumber = (tool: Tool, name: string, each: string): number => {
  const number = Number(each.replace(/^#/, ''));

  if (!Number.isInteger(number) || number < 1) {
    throw new InvalidToolInputError(
      tool.value,
      `${name} takes proposal numbers, not "${each}". Write --${name} 2 for one, and --${name} 2,3 or --${name} 2 --${name} 3 for more`,
    );
  }

  return number;
};

// Each value of a list on the command line, where one may hold several apart by commas, as in 2,3.
const listed = (inputs: ToolInputs, name: string): readonly string[] => [
  ...new Set(
    inputs
      .texts(name)
      .flatMap((each) => each.split(','))
      .map((each) => each.trim())
      .filter((each) => each !== ''),
  ),
];

export const ProposalRequests = {
  of(tool: Tool, inputs: ToolInputs): ProposalRequest {
    const description = inputs.text('description')?.trim();
    const base = inputs.text('base')?.trim();
    const blockers = listed(inputs, 'blocked-by');

    return {
      named: {
        line: inputs.requiredText(tool, 'line').trim(),
        station: inputs.requiredText(tool, 'station').trim(),
      },
      title: TaskTitle.of(inputs.requiredText(tool, 'title')),
      description: nonEmpty(description)
        ? TaskDescription.of(description)
        : null,
      base: nonEmpty(base) ? Branch.of(base) : null,
      attach: inputs.texts('attach').map((each) => Attached.idIn(each)),
      replaces: [
        ...new Set(
          listed(inputs, 'replaces').map((each) =>
            proposalNumber(tool, 'replaces', each),
          ),
        ),
      ],
      blockedBy: [
        ...new Set(
          blockers
            .filter((each) => PROPOSAL_NUMBER.test(each))
            .map((each) => proposalNumber(tool, 'blocked-by', each)),
        ),
      ],
      blockedByTasks: blockers
        .filter((each) => !PROPOSAL_NUMBER.test(each))
        .map((each) => TaskId.of(each)),
    };
  },

  async openTasksAmong(
    tool: Tool,
    deps: {
      readonly tasks: Pick<TaskRepository, 'blockersAmong'>;
      readonly lines: Pick<LineMapsPort, 'findByStation'>;
    },
    within: { readonly workspaceId: WorkspaceId; readonly teamId: TeamId },
    named: readonly TaskId[],
  ): Promise<readonly TaskId[]> {
    if (named.length === 0) {
      return [];
    }

    const found = await deps.tasks.blockersAmong(named);
    const missing = named.find(
      (each) => !found.some((task) => task.id.equals(each)),
    );

    if (missing) {
      throw new InvalidToolInputError(
        tool.value,
        `blocked-by names no task ${missing.value}. Name an earlier proposal by its number, as in --blocked-by 2, or an open task by the id open-tasks gives it`,
      );
    }

    return Blocking.forProposal(
      within.workspaceId,
      within.teamId,
      await blockersOf(deps.lines, found),
    );
  },

  answer(request: ProposalRequest, answered: ProposalAnswer): unknown {
    return {
      proposed: request.title.value,
      number: answered.number,
      ...(request.replaces.length > 0 && { replaced: request.replaces }),
      ...(request.blockedBy.length + answered.blockedByTasks.length > 0 && {
        blockedBy: [
          ...request.blockedBy,
          ...answered.blockedByTasks.map((each) => each.value),
        ],
      }),
      line: request.named.line,
      station: request.named.station,
      next: `This is proposal ${answered.number}. Name it by that number wherever you refer to it, as in --blocked-by ${answered.number}, and not by a numbering of your own. ${answered.next}`,
    };
  },
};
