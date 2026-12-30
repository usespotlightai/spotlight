// The chats of one agent that the oracles use side by side, each with a run going on.
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { ChatMessage } from '@work/domain/entities/chat-message.entity';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { ChatWakeUp } from '@work/domain/value-objects/chat-wake-up.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';

export const CHATS = [
  'main',
  'question',
  'other question',
  'talk',
  'outside',
  'private',
] as const;

export type ChatName = (typeof CHATS)[number];

export const NOW = new Date('2027-01-04T12:00:00.000Z');
export const ANN = UserId.of('ann');
export const WEB = Repository.of('acme/web');
export const WORKSPACE = WorkspaceId.of('ws_1');
export const TEAM = TeamId.of('team_1');

const JUNO = AgentId.of('juno');

const questionAt = (ask: number): TaskQuestion =>
  TaskQuestion.of(TaskId.of('task_asking'), NotePosition.of(ask));

const SCOPES: Record<ChatName, ChatScope> = {
  main: ChatScope.main(JUNO),
  question: ChatScope.threadFor(JUNO, questionAt(1)),
  'other question': ChatScope.threadFor(JUNO, questionAt(2)),
  talk: ChatScope.thread(JUNO, MessagePosition.of(0)),
  outside: ChatScope.thread(JUNO),
  private: ChatScope.private(JUNO),
};

const FROM_OUTSIDE = ChatMessage.wokenBy({
  position: MessagePosition.of(0),
  wakeUp: ChatWakeUp.of({
    reference: 'wake_1',
    trust: 'external',
    causes: [
      {
        kind: 'routine',
        subject: 'New issues',
        instruction: null,
        late: false,
        happened: null,
      },
    ],
  }),
  at: NOW,
});

export const chatNamed = (name: ChatName, run: string | null): Chat =>
  Chat.rehydrate({
    id: ChatId.of(name),
    workspaceId: WORKSPACE,
    teamId: TEAM,
    startedBy: name === 'private' ? ANN : null,
    scope: SCOPES[name],
    title: ChatTitle.of(name),
    harness: HarnessId.of('claude-code'),
    model: null,
    effort: null,
    repositories: [WEB],
    messages: name === 'outside' ? [FROM_OUTSIDE] : [],
    currentRunId: run === null ? null : RunId.of(run),
    session: null,
    claimedBy: null,
    createdAt: NOW,
    resolvedAt: null,
    readAt: null,
    reopenedAt: null,
    version: 0,
  });
