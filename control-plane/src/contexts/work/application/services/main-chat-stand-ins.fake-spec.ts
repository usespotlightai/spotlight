import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { ChatReaderPort } from '@work/application/ports/chat-reader.port';
import type {
  BranchOfMain,
  MainChatsPort,
} from '@work/application/ports/main-chats.port';
import { MainChatStandIns } from '@work/application/services/main-chat-stand-ins.service';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';

/** What the database says of these chats. */
export const mainsAmong = (
  chats: () => Iterable<Chat>,
): MainChatsPort & Pick<ChatReaderPort, 'questionThreadsOf'> => {
  const pushes = new Set<string>();
  const of = (agent: AgentId): readonly Chat[] =>
    [...chats()].filter((each) => each.scope.agent?.equals(agent));
  const mainOf: MainChatsPort['mainOf'] = async (_team, agent) =>
    of(agent).find((each) => each.scope.isMain)?.id ?? null;
  const keyOf = (runId: RunId, { main, repository, branch }: BranchOfMain) =>
    [
      runId.value,
      main.value,
      repository.value.toLowerCase(),
      branch.value,
    ].join(' ');

  return {
    mainOf,
    heldMainOf: mainOf,
    questionThreadsOf: async (_team, agent) =>
      of(agent).flatMap((each) => (each.scope.question ? [each.id] : [])),
    runsFor: async (_team, agent) =>
      of(agent).flatMap((each) =>
        each.currentRunId && each.scope.actsAsMain ? [each.currentRunId] : [],
      ),
    hasPushed: async (runId, to) => pushes.has(keyOf(runId, to)),
    recordPush: async (runId, to) => {
      pushes.add(keyOf(runId, to));
    },
  };
};

export const standInsAmong = (
  chats: () => Iterable<Chat> = () => [],
): MainChatStandIns =>
  new MainChatStandIns(mainsAmong(chats), {
    inTransaction: (work) => work(),
  });
