import type { ChatId } from '@work/domain/value-objects/chat-id.vo';

export const CHATS_WITHOUT_AGENT = Symbol('CHATS_WITHOUT_AGENT');

export interface ChatsWithoutAgent {
  readonly ids: readonly ChatId[];
  readonly running: number;
  readonly openProposals: number;
  readonly privateArtifacts: number;
  // The tasks that were proposed or opened in them.
  readonly tasks: number;
  // Those of the tasks that a person holds for one of them.
  readonly heldTasks: number;
}

export interface ChatsWithoutAgentPort {
  // In the order of their ids. After: the last one of the page before.
  page(after: ChatId | null, limit: number): Promise<ChatsWithoutAgent>;
}
