import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { BuiltInToolUse } from '@work/application/ports/built-in-tool-uses.port';
import type { TaskToolContext } from '@work/application/ports/integration-tools.port';
import type { OpenPullRequest } from '@work/application/services/open-pull-request.service';
import type { TaskRunProposer } from '@work/application/services/task-run-proposer';
import { PULL_REQUEST } from '@work/domain/value-objects/built-in-tools';
import { PullRequestTitle } from '@work/domain/value-objects/pull-request-title.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import type { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';

export class PullRequestToolUse implements BuiltInToolUse<TaskToolContext> {
  readonly tool = PULL_REQUEST;

  constructor(
    private readonly opening: OpenPullRequest,
    private readonly proposer: Pick<TaskRunProposer, 'proposeRest'>,
  ) {}

  async call(context: TaskToolContext, inputs: ToolInputs): Promise<unknown> {
    const { runId, taskId, stationId } = context;
    const rest = inputs.text('rest')?.trim();
    const restTitle = nonEmpty(rest) ? TaskTitle.of(rest) : null;
    const opened = await this.opening.open(
      { runId, taskId, stationId },
      {
        title: PullRequestTitle.of(inputs.requiredText(this.tool, 'title')),
        body: inputs.text('body') ?? null,
        repository: inputs.text('repository')?.trim() ?? null,
      },
    );

    if (!restTitle) {
      return { url: opened.url };
    }

    const proposal = await this.proposer.proposeRest(context, {
      title: restTitle,
      pullRequest: opened.url,
    });

    return {
      url: opened.url,
      rest: {
        proposal,
        next: 'The rest is proposed as a task blocked by this one. A person decides whether to create it. Carry on and hand over as usual.',
      },
    };
  }
}
