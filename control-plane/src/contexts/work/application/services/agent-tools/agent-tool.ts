import type { JsonValue } from '@shared-kernel/domain/json-value';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type {
  ChatToolDeclaration,
  ChatToolExtension,
  ChatToolExtensionContext,
  ChatToolOffer,
} from '@work/application/ports/chat-tool-extensions.port';
import { InvalidToolInputError } from '@work/domain/exceptions/invalid-tool-input.error';

export type AgentToolInputs = Readonly<Record<string, JsonValue>>;

export interface AgentToolContext extends ChatToolExtensionContext {
  readonly agentId: string;
  readonly runId: string;
}

type DeclaredInput = ChatToolDeclaration['inputs'][number];

export const textInput = (
  name: string,
  description: string,
  over: { readonly required?: boolean; readonly stdin?: boolean } = {},
): DeclaredInput => ({
  name,
  schema: { type: 'string' },
  description,
  required: over.required ?? false,
  stdin: over.stdin ?? false,
});

export const textIn = (
  inputs: AgentToolInputs,
  name: string,
): string | null => {
  const value = inputs[name];

  return typeof value === 'string' && value.trim() ? value.trim() : null;
};

// A tool that only a named agent has, in each of its chats.
export abstract class AgentTool implements ChatToolExtension {
  abstract readonly declaration: ChatToolDeclaration;

  protected abstract use(
    context: AgentToolContext,
    inputs: AgentToolInputs,
  ): Promise<JsonValue>;

  protected refused(because: string): InvalidToolInputError {
    return new InvalidToolInputError(this.declaration.tool, because);
  }

  protected required(inputs: AgentToolInputs, name: string): string {
    const value = textIn(inputs, name);

    if (value === null) {
      throw this.refused(`needs --${name}`);
    }

    return value;
  }

  // What its briefing says of the tool.
  protected briefed(
    _agentId: string,
    _context: ChatToolExtensionContext,
  ): Promise<string | null> {
    return Promise.resolve(null);
  }

  async offerFor(context: ChatToolExtensionContext): Promise<ChatToolOffer> {
    return nonEmpty(context.agentId)
      ? {
          offered: true,
          briefing: await this.briefed(context.agentId, context),
        }
      : { offered: false, briefing: null };
  }

  async call(
    context: ChatToolExtensionContext,
    inputs: AgentToolInputs,
  ): Promise<JsonValue> {
    const { agentId, runId } = context;

    if (!nonEmpty(agentId) || !nonEmpty(runId)) {
      throw this.refused('works only for a named agent, while it works');
    }

    return this.use({ ...context, agentId, runId }, inputs);
  }
}
