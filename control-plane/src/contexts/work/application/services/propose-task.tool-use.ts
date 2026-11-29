import type { BuiltInToolUse } from '@work/application/ports/built-in-tool-uses.port';
import type { ToolContext } from '@work/application/ports/integration-tools.port';
import type { ChatTaskProposer } from '@work/application/services/chat-task-proposer';
import { ProposalRequests } from '@work/application/services/proposal-request';
import type { TaskRunProposer } from '@work/application/services/task-run-proposer';
import { PROPOSE_TASK } from '@work/domain/value-objects/built-in-tools';
import type { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';

export class ProposeTaskToolUse implements BuiltInToolUse {
  readonly tool = PROPOSE_TASK;

  constructor(
    private readonly inChats: ChatTaskProposer,
    private readonly onTasks: TaskRunProposer,
  ) {}

  async call(context: ToolContext, inputs: ToolInputs): Promise<unknown> {
    const request = ProposalRequests.of(this.tool, inputs);
    const answered =
      context.kind === 'chat'
        ? await this.inChats.propose(context, request)
        : await this.onTasks.propose(context, request);

    return ProposalRequests.answer(request, answered);
  }
}
