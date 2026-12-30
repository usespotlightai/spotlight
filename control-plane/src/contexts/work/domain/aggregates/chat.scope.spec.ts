import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { AgentChatOpened } from '@work/domain/events/agent-chat-opened.event';
import { InvalidChatTransitionError } from '@work/domain/exceptions/invalid-chat-transition.error';
import { NotTheChatStarterError } from '@work/domain/exceptions/not-the-chat-starter.error';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-27T09:00:00.000Z');
const LATER = new Date('2026-12-27T09:05:00.000Z');
const ADA = UserId.of('user_ada');
const BEA = UserId.of('user_bea');
const JUNO = AgentId.of('agent_juno');
const RUN = RunId.of('run_1');
const NEXT_RUN = RunId.of('run_2');
const CLAUDE = HarnessId.of('claude-code');
const CODEX = HarnessId.of('codex');

const main = () =>
  Chat.openMain({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    agent: JUNO,
    title: ChatTitle.of('Juno'),
    now: NOW,
    newId: () => 'chat_1',
  });

const setup = (harness: HarnessId) =>
  ChatSetup.of({
    harness,
    model: HarnessModel.of('some-model'),
    effort: null,
    repositories: [Repository.of('acme/api')],
  });

const said = (chat: Chat, by: UserId, body: string) =>
  chat.addMessage({ by, body: ChatMessageBody.of(body), at: LATER });

const answered = (chat: Chat, run: RunId) =>
  chat.runEnded(run, {
    session: HarnessSession.of('session_1'),
    claimedBy: null,
    lastWordsAt: LATER,
    endedAt: LATER,
  }).chat;

// The agent has said hello, so nothing waits.
const greeted = () => answered(main().assignRun(RUN, NOW, setup(CLAUDE)), RUN);

const privateWith = (agent: AgentId | null) =>
  Chat.start({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    startedBy: ADA,
    agent,
    harness: CLAUDE,
    model: HarnessModel.of('first-model'),
    body: ChatMessageBody.of('Hello'),
    lines: [],
    now: NOW,
    newId: () => 'chat_2',
  });

describe('the main chat of an agent', () => {
  it('opens with nobody as its starter, and waits for a run that says hello', () => {
    const opened = main();

    expect(opened.startedBy).toBeNull();
    expect(opened.harness).toBeNull();
    expect(opened.wantsFollowUp).toBe(true);
    expect(opened.pullEvents()).toEqual([
      new AgentChatOpened(
        opened.id,
        opened.workspaceId,
        opened.teamId,
        JUNO,
        NOW,
      ),
    ]);
  });

  it('takes messages from everybody the application lets in', () => {
    const both = said(said(greeted(), ADA, 'Hello'), BEA, 'Hello too');

    expect(both.unacknowledged.map((each) => each.author)).toEqual([ADA, BEA]);
  });

  it('never ends', () => {
    expect(() => main().resolve(ADA, NOW)).toThrow(InvalidChatTransitionError);
  });

  it('works with what its agent has when the run starts', () => {
    const working = main().assignRun(RUN, NOW, setup(CLAUDE));

    expect(working.harness).toEqual(CLAUDE);
    expect(working.model?.value).toBe('some-model');
    expect(working.repositories).toEqual([Repository.of('acme/api')]);
  });

  it('keeps its session on the same harness, and drops it on another', () => {
    const waiting = said(greeted(), ADA, 'Go on');

    expect(
      waiting.assignRun(NEXT_RUN, LATER, setup(CLAUDE)).session,
    ).not.toBeNull();
    expect(waiting.assignRun(NEXT_RUN, LATER, setup(CODEX)).session).toBeNull();
  });

  it('acts for the one person it answers', () => {
    const working = said(greeted(), ADA, 'One').assignRun(NEXT_RUN, LATER);

    expect(working.requester).toEqual(ADA);
  });

  it('acts for nobody when it answers several people, or none', () => {
    const several = said(said(greeted(), ADA, 'One'), BEA, 'Two').assignRun(
      NEXT_RUN,
      LATER,
    );

    expect(several.requester).toBeNull();
    expect(main().assignRun(RUN, NOW).requester).toBeNull();
    expect(greeted().requester).toBeNull();
  });

  it('acts for nobody once a second person joins the run', () => {
    const working = said(greeted(), ADA, 'One').assignRun(NEXT_RUN, LATER);
    const joined = said(working, BEA, 'Two');
    const last = joined.messages[joined.messages.length - 1];

    expect(joined.requester).toEqual(ADA);
    expect(
      joined.acknowledgeUpTo(NEXT_RUN, last.position, LATER).requester,
    ).toBeNull();
  });
});

describe('a private chat with an agent', () => {
  it('stays closed to everybody but its starter', () => {
    expect(() => said(privateWith(JUNO), BEA, 'Hi')).toThrow(
      NotTheChatStarterError,
    );
  });

  it('takes no model of its own, unlike a chat with the unnamed agent', () => {
    const pick = {
      by: ADA,
      body: ChatMessageBody.of('Think harder'),
      model: HarnessModel.of('another-model'),
      at: LATER,
    };

    expect(privateWith(JUNO).addMessage(pick).model?.value).toBe('first-model');
    expect(privateWith(null).addMessage(pick).model?.value).toBe(
      'another-model',
    );
  });

  it('stays with its person when the agent is deleted', () => {
    const kept = privateWith(JUNO).withoutAgent();

    expect(kept.scope.agent).toBeNull();
    expect(kept.isStartedBy(ADA)).toBe(true);
  });
});

describe('a title that a chat awaits', () => {
  it('is refused where no person started the chat in the team', () => {
    expect(() =>
      Chat.rehydrate({ ...privateWith(JUNO), awaitsTitle: true }),
    ).toThrow('awaits a title that it has');
  });
});
