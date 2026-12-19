import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { BuiltInToolUse } from '@work/application/ports/built-in-tool-uses.port';
import type {
  TaskToolContext,
  ToolReconciliation,
} from '@work/application/ports/integration-tools.port';
import { pullRequestHeld } from '@work/application/rendering/pull-request-held';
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

    if ('heldUntil' in opened) {
      return {
        held: pullRequestHeld(opened.heldUntil),
        ...(restTitle && {
          rest: { notProposed: 'The pull request is not open yet.' },
        }),
      };
    }

    if (!restTitle) {
      return { url: opened.url };
    }

    return {
      url: opened.url,
      rest: await this.rest(context, restTitle, opened.url),
    };
  }

  // Only GitHub not answering leaves the outcome unknown.
  async reconcile(
    context: TaskToolContext,
    inputs: ToolInputs,
  ): Promise<ToolReconciliation> {
    const { runId, taskId, stationId } = context;

    try {
      const found = await this.opening.reconcile(
        { runId, taskId, stationId },
        inputs.text('repository')?.trim() ?? null,
      );

      return found
        ? { kind: 'took-effect', output: { url: found.url } }
        : { kind: 'no-effect' };
    } catch (error) {
      if (error instanceof UpstreamError) {
        return { kind: 'unknown' };
      }
      throw error;
    }
  }

  // The pull request is open by now, so a rest that cannot be proposed is said, not thrown.
  private async rest(
    context: TaskToolContext,
    title: TaskTitle,
    pullRequest: string,
  ): Promise<unknown> {
    try {
      const proposal = await this.proposer.proposeRest(context, {
        title,
        pullRequest,
      });

      return {
        proposal,
        next: 'The rest is proposed as a task blocked by this one. A person decides whether to create it. Carry on and hand over as usual.',
      };
    } catch (error) {
      if (error instanceof DomainError && error.isRefusal()) {
        return { notProposed: error.message };
      }
      throw error;
    }
  }
}
