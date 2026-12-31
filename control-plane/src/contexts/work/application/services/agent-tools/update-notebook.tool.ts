import type { NotebooksPort } from '@agents/application/ports/notebooks.port';
import type { JsonValue } from '@shared-kernel/domain/json-value';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { ChatToolDeclaration } from '@work/application/ports/chat-tool-extensions.port';
import {
  AgentTool,
  type AgentToolContext,
  type AgentToolInputs,
  textInput,
} from '@work/application/services/agent-tools/agent-tool';

export class UpdateNotebookTool extends AgentTool {
  readonly declaration: ChatToolDeclaration = {
    tool: 'update-notebook',
    description:
      'Rewrite your notebook. The text replaces all of it, so include what you want to keep. Your team can read it.',
    inputs: [
      textInput(
        'notes',
        'The whole notebook, as Markdown. At most 8,000 characters',
        {
          required: true,
          stdin: true,
        },
      ),
      textInput(
        'revision',
        'The number of the revision that you read. 0 when the notebook was empty',
        { required: true },
      ),
    ],
  };

  constructor(private readonly notebooks: NotebooksPort) {
    super();
  }

  protected override async briefed(agentId: string): Promise<string> {
    const notebook = await this.notebooks.current(AgentId.of(agentId));

    return [
      '## Your notebook',
      nonEmpty(notebook?.body)
        ? `This is revision ${notebook.revision}:\n\n${notebook.body}`
        : 'It is empty. This is revision 0.',
      'You see it in each new session, so keep in it what you need to go on: what is open, what people decided, and what you learned about your work. Keep it short, and remove what is no longer true. Facts and decisions that hold for more than your own work belong in the team’s memory, not here. When the two disagree, the team’s memory is right. Rewrite it with:',
      '```\nspotlight tools call update-notebook --revision <number> < notes.md\n```',
    ].join('\n\n');
  }

  protected async use(
    context: AgentToolContext,
    inputs: AgentToolInputs,
  ): Promise<JsonValue> {
    const base = Number(this.required(inputs, 'revision'));

    if (!Number.isInteger(base) || base < 0) {
      throw this.refused('needs a whole number as --revision');
    }

    const agentId = AgentId.of(context.agentId);
    const current = await this.notebooks.current(agentId);

    if (current && current.revision !== base) {
      throw this.refused(
        `refused: your notebook changed since you read it. Revision ${current.revision} is:\n\n${current.body}\n\nAdd your changes to it and call this again with --revision ${current.revision}.`,
      );
    }

    return {
      revision: await this.notebooks.revise({
        agentId,
        base,
        body: this.required(inputs, 'notes'),
        by: { kind: 'run', runId: RunId.of(context.runId) },
      }),
    };
  }
}
