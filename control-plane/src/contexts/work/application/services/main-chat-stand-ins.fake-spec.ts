import { InMemoryEffects } from '@shared-kernel/application/ports/effects.fake-spec';
import type { ChatReaderPort } from '@work/application/ports/chat-reader.port';
import { MainChatStandIns } from '@work/application/services/main-chat-stand-ins.service';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';

type MainsOf = Pick<
  ChatReaderPort,
  'mainOf' | 'questionThreadsOf' | 'runsForMain'
>;

/** What the database says of these chats. */
export const mainsAmong = (chats: () => Iterable<Chat>): MainsOf => {
  const of = (agent: { readonly value: string }): readonly Chat[] =>
    [...chats()].filter((each) => each.scope.agent?.value === agent.value);

  return {
    mainOf: async (_team, agent) =>
      of(agent).find((each) => each.scope.isMain)?.id ?? null,
    questionThreadsOf: async (_team, agent) =>
      of(agent).flatMap((each) => (each.scope.question ? [each.id] : [])),
    runsForMain: async (_team, agent) =>
      of(agent).flatMap((each) =>
        each.currentRunId && (each.scope.isMain || each.scope.question)
          ? [each.currentRunId]
          : [],
      ),
  };
};

export const standInsAmong = (
  chats: () => Iterable<Chat> = () => [],
  effects = new InMemoryEffects(),
): MainChatStandIns =>
  new MainChatStandIns(
    {
      mainOf: async (agent) =>
        [...chats()].find(
          (each) => each.scope.isMain && each.scope.agent?.equals(agent),
        ) ?? null,
    },
    mainsAmong(chats),
    effects,
    { inTransaction: (work) => work() },
  );
