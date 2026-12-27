import type {
  AgentsPort,
  TeamAgent,
} from '@agents/application/ports/agents.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import { distinct } from '@shared-kernel/domain/distinct';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type {
  ChatRepliesPort,
  SaidWords,
} from '@work/application/ports/chat-replies.port';
import { TaggedWords } from '@work/application/rendering/tagged-words';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import {
  lastWrittenAt,
  threadOfAgent,
  toldTo,
} from '@work/domain/services/chat-threads';

const LATEST = 20;

// Each chat keeps the message at its own moment.
const SAME_MESSAGE_MS = 60_000;

const isSameMessage = (
  one: Omit<SaidWords, 'chatId'>,
  other: Omit<SaidWords, 'chatId'>,
): boolean =>
  one.authorId === other.authorId &&
  one.body === other.body &&
  Math.abs(one.at.getTime() - other.at.getTime()) < SAME_MESSAGE_MS;

/** What other agents of its team, and the people who asked them, said in a thread where somebody tags an agent. */
export class ThreadWords {
  constructor(
    private readonly replies: Pick<ChatRepliesPort, 'latest'>,
    private readonly agents: Pick<AgentsPort, 'ofTeam'>,
    private readonly people: Pick<PersonReaderPort, 'findMany'>,
  ) {}

  // Oldest first. Null when it missed nothing.
  async missedBy(
    agent: TeamAgent,
    there: readonly Chat[],
    said: string,
  ): Promise<string | null> {
    const others = toldTo(agent, there);

    if (others.length === 0) {
      return null;
    }

    const own = threadOfAgent(agent, there);
    const words = await this.replies.latest(
      others.map((each) => each.id),
      own && lastWrittenAt(own),
      LATEST,
    );
    // A message that tags several agents is in the chat of each.
    const known: Omit<SaidWords, 'chatId'>[] = (own?.messages ?? []).map(
      (each) => ({
        at: each.at,
        authorId: each.author?.value ?? null,
        body: TaggedWords.spokenIn(each.body.value),
      }),
    );
    const missed: SaidWords[] = [];

    for (const word of words) {
      const heard = { ...word, body: TaggedWords.spokenIn(word.body) };

      if (nonEmpty(heard.authorId)) {
        if (
          heard.body === said ||
          known.some((each) => isSameMessage(each, heard))
        ) {
          continue;
        }

        known.push(heard);
      }

      missed.push(heard);
    }

    return missed.length === 0 ? null : this.named(missed, agent, others);
  }

  private async named(
    words: readonly SaidWords[],
    agent: TeamAgent,
    others: readonly Chat[],
  ): Promise<string> {
    const [people, agents] = await Promise.all([
      this.people.findMany(
        distinct(
          words.flatMap((each) =>
            nonEmpty(each.authorId) ? [UserId.of(each.authorId)] : [],
          ),
        ),
      ),
      this.agents.ofTeam(agent.teamId),
    ]);
    const speakerOf = (word: SaidWords): string => {
      if (nonEmpty(word.authorId)) {
        return people.get(word.authorId)?.name ?? 'Somebody who left';
      }

      const chat = others.find((each) => each.id.value === word.chatId);

      return (
        agents.find((each) => chat?.scope.agent?.equals(each.id))?.name ??
        'Another agent'
      );
    };

    return [...words]
      .reverse()
      .map((each) => `${speakerOf(each)}: ${each.body}`)
      .join('\n\n');
  }
}
