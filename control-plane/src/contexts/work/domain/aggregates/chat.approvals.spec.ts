import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { InputSchema } from '@shared-kernel/domain/value-objects/input-schema.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { InvalidApprovalAnswerError } from '@work/domain/exceptions/invalid-approval-answer.error';
import { InvalidChatTransitionError } from '@work/domain/exceptions/invalid-chat-transition.error';
import { NotTheChatStarterError } from '@work/domain/exceptions/not-the-chat-starter.error';
import { UnknownChatApprovalError } from '@work/domain/exceptions/unknown-chat-approval.error';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import { ApprovalSubject } from '@work/domain/value-objects/approval-subject.vo';
import type { ApprovalDecision } from '@work/domain/value-objects/approval.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ToolCall } from '@work/domain/value-objects/tool-call.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-27T09:00:00.000Z');
const at = (minute: number) => new Date(NOW.getTime() + minute * 60_000);
const ADA = UserId.of('user_ada');
const BEA = UserId.of('user_bea');
const FIRST = RunId.of('run_1');
const SECOND = RunId.of('run_2');
const THIRD = RunId.of('run_3');
const COMMENT = Tool.of('linear.comment');

const callOn = (issue: string) =>
  ApprovalSubject.toolCall(
    ToolCall.of(COMMENT, ToolInputs.of({ issue }), {
      issue: InputSchema.of({ type: 'string' }),
    }),
  );

const NEEDED = ApprovalNeeded.of(COMMENT.value, 'It posts publicly.');

// Nobody asked for its first run: it says hello.
const main = () =>
  Chat.openMain({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    agent: AgentId.of('agent_juno'),
    title: ChatTitle.of('Juno'),
    now: NOW,
    newId: () => 'chat_1',
  }).assignRun(FIRST, NOW);

const clearing = (chat: Chat, by: RunId, issue = 'ENG-1', needed = NEEDED) =>
  chat.clearFor({
    subject: callOn(issue),
    needed,
    body: ChatMessageBody.of('I need your approval.'),
    intent: null,
    by,
    at: at(1),
  });

const asked = (issue = 'ENG-1') => clearing(main(), FIRST, issue).chat;

const ended = (chat: Chat, run: RunId) =>
  chat.runEnded(run, {
    session: HarnessSession.of('session_1'),
    claimedBy: null,
    lastWordsAt: at(2),
    endedAt: at(2),
  }).chat;

const decided = (
  chat: Chat,
  over: {
    position?: number;
    decision?: ApprovalDecision;
    by?: UserId;
    edits?: Record<string, string>;
    minute?: number;
  } = {},
) =>
  chat.decideApproval({
    position: MessagePosition.of(over.position ?? 1),
    decision: over.decision ?? 'approved',
    by: over.by ?? ADA,
    reason: 'Not this week.',
    edits: over.edits ?? null,
    told: ChatMessageBody.of('Ada decided.'),
    at: at(over.minute ?? 3),
  });

describe('an approval in a chat', () => {
  it('is asked once, however often the agent tries the call', () => {
    const { chat, check } = clearing(main(), FIRST);
    const again = clearing(chat, FIRST);

    expect(check).toEqual({ kind: 'pending' });
    expect(again.check).toEqual({ kind: 'pending' });
    expect(again.chat).toBe(chat);
  });

  it('starts a run once a person decided, which makes the call once', () => {
    const waiting = ended(asked(), FIRST);

    expect(waiting.wantsFollowUp).toBe(false);

    const told = decided(waiting);

    expect(told.wantsFollowUp).toBe(true);

    const cleared = clearing(told.assignRun(SECOND, at(4)), SECOND);

    expect(cleared.check).toEqual({
      kind: 'approved',
      claimed: MessagePosition.of(1),
      edited: null,
    });
    expect(clearing(cleared.chat, SECOND).check).toEqual({ kind: 'pending' });
  });

  it('can be used again when the call took no effect', () => {
    const running = decided(ended(asked(), FIRST)).assignRun(SECOND, at(4));
    const { chat } = clearing(running, SECOND);
    const returned = chat.returnApproval(MessagePosition.of(1));

    expect(clearing(returned, SECOND).check.kind).toBe('approved');
  });

  it('covers the call it was given for, and no other', () => {
    const running = decided(ended(asked(), FIRST)).assignRun(SECOND, at(4));

    expect(clearing(running, SECOND, 'ENG-2').check).toEqual({
      kind: 'pending',
    });
  });

  it('runs with what the person changed', () => {
    const running = decided(ended(asked(), FIRST), {
      edits: { issue: 'ENG-9' },
    }).assignRun(SECOND, at(4));

    expect(clearing(running, SECOND).check).toMatchObject({
      kind: 'approved',
      edited: ToolInputs.of({ issue: 'ENG-9' }),
    });
  });

  it('is not asked again in the run that heard it was dismissed, but can be later', () => {
    const told = decided(ended(asked(), FIRST), { decision: 'dismissed' });
    const running = told.assignRun(SECOND, at(4));

    expect(clearing(running, SECOND).check).toEqual({
      kind: 'dismissed',
      reason: 'Not this week.',
    });

    const later = ended(running, SECOND)
      .addMessage({ by: BEA, body: ChatMessageBody.of('Try now'), at: at(5) })
      .assignRun(THIRD, at(6));

    expect(clearing(later, THIRD).check).toEqual({ kind: 'pending' });
  });

  it('is given only by the person whose access it lends, when it names one', () => {
    const chat = ended(
      clearing(
        main(),
        FIRST,
        'ENG-1',
        ApprovalNeeded.of(COMMENT.value, 'Ada wants to be asked.', ADA),
      ).chat,
      FIRST,
    );

    expect(() => decided(chat, { by: BEA })).toThrow(
      InvalidApprovalAnswerError,
    );
    expect(decided(chat, { by: ADA }).wantsFollowUp).toBe(true);
  });

  it('lends a run that acts for nobody the access of who approved, for that call', () => {
    const running = decided(ended(asked(), FIRST), { by: BEA }).assignRun(
      SECOND,
      at(4),
    );

    expect(running.requester).toBeNull();
    expect(running.approverOf(COMMENT)).toEqual(BEA);
    expect(running.approverOf(Tool.of('linear.close'))).toBeNull();
    expect(clearing(running, SECOND).chat.approverOf(COMMENT)).toBeNull();
  });

  it('never makes the call one person approved with the access of another', () => {
    const both = clearing(asked('ENG-1'), FIRST, 'ENG-2').chat;
    const running = decided(decided(ended(both, FIRST), { by: ADA }), {
      position: 2,
      by: BEA,
      minute: 4,
    }).assignRun(SECOND, at(5));

    expect(running.approverOf(COMMENT)).toEqual(ADA);
    expect(clearing(running, SECOND, 'ENG-2').check).toEqual({
      kind: 'another-first',
    });

    const first = clearing(running, SECOND, 'ENG-1').chat;

    expect(first.approverOf(COMMENT)).toEqual(BEA);
    expect(clearing(first, SECOND, 'ENG-2').check.kind).toBe('approved');
  });

  it('keeps acting for the person who asked, whoever approved an earlier call', () => {
    const running = ended(
      decided(ended(asked(), FIRST), { by: BEA }).assignRun(SECOND, at(4)),
      SECOND,
    )
      .addMessage({ by: ADA, body: ChatMessageBody.of('Go on'), at: at(5) })
      .assignRun(THIRD, at(6));

    expect(running.requester).toEqual(ADA);
    expect(running.approverOf(COMMENT)).toBeNull();
  });

  it('is decided once, and only where the agent asked', () => {
    const told = decided(ended(asked(), FIRST));

    expect(() => decided(told)).toThrow(/already|cannot|not pending/i);
    expect(() => decided(told, { position: 0 })).toThrow(
      UnknownChatApprovalError,
    );
  });

  it('is asked only by the run in progress', () => {
    expect(() => clearing(main(), SECOND)).toThrow(InvalidChatTransitionError);
  });

  it('is decided in a private chat only by its person', () => {
    const chat = Chat.start({
      agent: AgentId.of('agent_juno'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      startedBy: ADA,
      harness: HarnessId.of('claude-code'),
      body: ChatMessageBody.of('Comment on ENG-1'),
      lines: [],
      now: NOW,
      newId: () => 'chat_2',
    }).assignRun(FIRST, NOW);
    const waiting = ended(clearing(chat, FIRST).chat, FIRST);

    expect(() => decided(waiting, { by: BEA })).toThrow(NotTheChatStarterError);
  });
});
