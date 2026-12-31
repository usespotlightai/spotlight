import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import type { TaskQuestion } from '@work/domain/value-objects/task-question.vo';

export const CHAT_SCOPES = ['private', 'main', 'thread'] as const;

export type ChatScopeKind = (typeof CHAT_SCOPES)[number];

// Whose chat it is. A private chat is one person's. An agent's main chat and its threads are its team's.
export class ChatScope {
  private constructor(
    readonly kind: ChatScopeKind,
    // The agent in the chat. Null only for a private chat from before every chat had one.
    readonly agent: AgentId | null,
    // The message of the main chat that a person started the thread from.
    readonly startedFrom: MessagePosition | null = null,
    // The question of a task that the agent weighs in the thread.
    readonly question: TaskQuestion | null = null,
    // Whether a person started the thread in the team, from no message. A thread with none of these is about something outside.
    readonly startedInTeam: boolean = false,
  ) {}

  static private(agent: AgentId): ChatScope {
    return new ChatScope('private', agent);
  }

  static main(agent: AgentId): ChatScope {
    return new ChatScope('main', agent);
  }

  static thread(
    agent: AgentId,
    startedFrom: MessagePosition | null = null,
  ): ChatScope {
    return new ChatScope('thread', agent, startedFrom);
  }

  static threadInTeam(agent: AgentId): ChatScope {
    return new ChatScope('thread', agent, null, null, true);
  }

  static threadFor(agent: AgentId, question: TaskQuestion): ChatScope {
    return new ChatScope('thread', agent, null, question);
  }

  static rehydrate(
    kind: ChatScopeKind,
    agent: AgentId | null,
    startedFrom: MessagePosition | null = null,
    question: TaskQuestion | null = null,
    startedInTeam = false,
  ): ChatScope {
    if (kind !== 'private' && agent === null) {
      throw new InconsistentStateError('chat scope', 'is shared by no agent');
    }

    if (kind !== 'thread' && startedFrom !== null) {
      throw new InconsistentStateError(
        'chat scope',
        'starts from a message but is no thread',
      );
    }

    if (question !== null && (kind !== 'thread' || startedFrom !== null)) {
      throw new InconsistentStateError(
        'chat scope',
        'is for a question but is no thread of its own',
      );
    }

    if (
      startedInTeam &&
      (kind !== 'thread' || startedFrom !== null || question !== null)
    ) {
      throw new InconsistentStateError(
        'chat scope',
        'was started in the team but is about something else',
      );
    }

    return new ChatScope(kind, agent, startedFrom, question, startedInTeam);
  }

  get isShared(): boolean {
    return this.kind !== 'private';
  }

  get isMain(): boolean {
    return this.kind === 'main';
  }

  // A person started the thread from a message of the main chat, and goes on there with the agent.
  get continuesMain(): boolean {
    return this.startedFrom !== null;
  }

  // A person of the team started the thread, from a message of the main chat or from none, and goes on there with the agent.
  get isOfPeople(): boolean {
    return this.continuesMain || this.startedInTeam;
  }

  // The agent weighs a question there that it would weigh in the main chat, only on the side. So it may do there what it
  // may do in the main chat, with the same branches and pull requests. Nobody goes on there, so its agent hears in the main
  // chat what becomes of its tasks.
  get standsInForMain(): boolean {
    return this.question !== null;
  }

  // The main chat, or a thread that stands in for it. They search each other, and take turns on their branches.
  get actsAsMain(): boolean {
    return this.isMain || this.standsInForMain;
  }

  // Its artifacts and the words of the main chat are for the same people. A thread of another service can have people from
  // outside the team in it.
  get sharesWithMain(): boolean {
    return this.isOfPeople || this.standsInForMain;
  }

  get isPrivate(): boolean {
    return this.kind === 'private';
  }

  // Only people of the team are in it.
  get staysInTeam(): boolean {
    return this.kind !== 'thread' || this.sharesWithMain;
  }

  // Whether its agent hears here of the tasks that came from it. It hears of all others in the main chat.
  get hearsOfItsTasks(): boolean {
    return this.isPrivate || this.isOfPeople;
  }

  equals(other: ChatScope): boolean {
    return (
      this.kind === other.kind &&
      (this.agent === null
        ? other.agent === null
        : other.agent !== null && this.agent.equals(other.agent)) &&
      (this.startedFrom === null
        ? other.startedFrom === null
        : other.startedFrom !== null &&
          this.startedFrom.equals(other.startedFrom)) &&
      this.startedInTeam === other.startedInTeam &&
      (this.question === null
        ? other.question === null
        : other.question !== null && this.question.equals(other.question))
    );
  }
}
