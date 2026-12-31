import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { ChatReaderPort } from '@work/application/ports/chat-reader.port';
import type {
  BranchOfMain,
  MainChatsPort,
} from '@work/application/ports/main-chats.port';
import { MainChatStandIns } from '@work/application/services/main-chat-stand-ins.service';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { CommitSha } from '@work/domain/value-objects/commit-sha.vo';

/** What the database says of these chats. */
export const mainsAmong = (
  chats: () => Iterable<Chat>,
): MainChatsPort & Pick<ChatReaderPort, 'questionThreadsOf'> => {
  const pushes = new Set<string>();
  const commits = new Map<string, ReadonlySet<string>>();
  const of = (agent: AgentId): readonly Chat[] =>
    [...chats()].filter((each) => each.scope.agent?.equals(agent));
  const mainOf: MainChatsPort['mainOf'] = async (_team, agent) =>
    of(agent).find((each) => each.scope.isMain)?.id ?? null;
  const keyOf = (
    what: RunId | CommitSha,
    { main, repository, branch }: BranchOfMain,
  ) =>
    [what.value, main.value, repository.value.toLowerCase(), branch.value].join(
      ' ',
    );

  return {
    mainOf,
    heldMainOf: mainOf,
    questionThreadsOf: async (_team, agent) =>
      of(agent).flatMap((each) =>
        each.scope.question &&
        !each.messages.some(({ wakeUp }) => wakeUp?.taskFromOutside)
          ? [each.id]
          : [],
      ),
    runsFor: async (_team, agent) =>
      of(agent).flatMap((each) =>
        each.currentRunId && each.scope.actsAsMain ? [each.currentRunId] : [],
      ),
    pushedBy: async (runs, to) =>
      to.flatMap((each) =>
        runs.some((run) => pushes.has(keyOf(run, each))) ? [each.branch] : [],
      ),
    pushedFrom: async (chat, to, commit) => {
      const by = commits.get(keyOf(commit, to));

      return by ? (by.has(chat.value) ? 'this-chat' : 'another-chat') : null;
    },
    recordPushes: async (chat, runId, made) => {
      for (const { to, commit } of made) {
        const key = keyOf(commit, to);

        pushes.add(keyOf(runId, to));
        commits.set(key, new Set(commits.get(key)).add(chat.value));
      }
    },
  };
};

export const standInsAmong = (
  chats: () => Iterable<Chat> = () => [],
): MainChatStandIns =>
  new MainChatStandIns(mainsAmong(chats), {
    inTransaction: (work) => work(),
  });
