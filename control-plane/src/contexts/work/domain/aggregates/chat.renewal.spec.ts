import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { AgentWoken } from '@work/domain/events/agent-woken.event';
import { InvalidChatTransitionError } from '@work/domain/exceptions/invalid-chat-transition.error';
import { QUIET_AFTER_MS } from '@work/domain/services/session-renewal';
import { PROPOSE_TASK } from '@work/domain/value-objects/built-in-tools';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import {
  ChatWakeUp,
  type WakeUpTrust,
} from '@work/domain/value-objects/chat-wake-up.vo';
import type { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { SessionSize } from '@work/domain/value-objects/session-size.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-27T09:00:00.000Z');
const SOON = new Date(NOW.getTime() + 60_000);
const QUIET = new Date(NOW.getTime() + QUIET_AFTER_MS);
const ADA = UserId.of('user_ada');
const CLAUDE = HarnessId.of('claude-code');
const CODEX = HarnessId.of('codex');
const run = (at: number) => RunId.of(`run_${at}`);

const setup = ChatSetup.of({
  harness: CLAUDE,
  model: null,
  effort: null,
  repositories: [],
});

const said = (chat: Chat, body: string) =>
  chat.addMessage({ by: ADA, body: ChatMessageBody.of(body), at: SOON });

const answered = (chat: Chat, by: RunId) =>
  chat.runEnded(by, {
    session: HarnessSession.of('session_1'),
    claimedBy: null,
    lastWordsAt: null,
    endedAt: NOW,
  }).chat;

// Its agent said hello and has a session.
const idle = (size?: SessionSize) => {
  const chat = answered(
    Chat.openMain({
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      agent: AgentId.of('agent_juno'),
      title: ChatTitle.of('Juno'),
      now: NOW,
      newId: () => 'chat_1',
    }).assignRun(run(1), NOW, setup),
    run(1),
  );

  return size ? chat.recordSessionSize(run(1), size) : chat;
};

const wakeUp = (reference = 'wake_1', trust: WakeUpTrust = 'internal') =>
  ChatWakeUp.of({
    reference,
    trust,
    causes: [
      {
        kind: 'routine',
        subject: 'Weekly dependency check',
        instruction: 'Look for old packages',
        late: false,
        happened: null,
      },
    ],
  });

const awake = (trust: WakeUpTrust = 'internal') =>
  idle().woken(wakeUp('wake_1', trust), SOON).assignRun(run(2), SOON);

const tool = (name: string, readOnly: boolean) =>
  partial<DeclaredTool>({ tool: Tool.of(name), readOnly, approval: null });

describe('when the session of an agent’s chat is renewed', () => {
  it.each([
    ['is small', SessionSize.of(20_000, 200_000), CLAUDE, QUIET, null],
    [
      'is large, and in use',
      SessionSize.of(155_000, 1_000_000),
      CLAUDE,
      SOON,
      null,
    ],
    [
      'is large, and quiet',
      SessionSize.of(155_000, 1_000_000),
      CLAUDE,
      QUIET,
      'quiet',
    ],
    [
      'fills 80 % of its window',
      SessionSize.of(160_000, 200_000),
      CLAUDE,
      SOON,
      'size',
    ],
    [
      'fills a small window',
      SessionSize.of(104_000, 128_000),
      CLAUDE,
      SOON,
      'size',
    ],
    [
      'fills a window nobody named',
      SessionSize.of(160_000, null),
      CLAUDE,
      SOON,
      'size',
    ],
    [
      'belongs to another harness',
      SessionSize.of(1_000, 200_000),
      CODEX,
      SOON,
      'harness',
    ],
  ])('decides for a session that %s', (_which, size, next, now, reason) => {
    expect(idle(size).renewalDue(next, now)).toBe(reason);
  });

  it('never renews while the agent works, or before there is a session', () => {
    const full = SessionSize.of(190_000, 200_000);

    expect(
      said(idle(full), 'Hi').assignRun(run(2), SOON).renewalDue(CLAUDE, SOON),
    ).toBeNull();
  });
});

describe('a renewal', () => {
  const renewing = () =>
    idle(SessionSize.of(190_000, 200_000)).summarize(run(2), 'size');
  const renewed = (chat: Chat, summary: string | null) =>
    chat.renewed({
      runId: run(2),
      summary,
      harness: CLAUDE,
      notebookRevision: 3,
      at: SOON,
    });

  it('acts for nobody, and keeps what people write meanwhile for the new session', () => {
    const chat = said(renewing(), 'Are you there?');

    expect(chat.requester).toBeNull();
    expect(chat.pendingFor(run(2))).toEqual([]);

    const next = renewed(chat, 'Ada wants a report.');

    expect(next.session).toBeNull();
    expect(next.sessionSize).toBeNull();
    expect(next.wantsFollowUp).toBe(true);
    expect(next.lastRenewal).toMatchObject({
      reason: 'size',
      summary: 'Ada wants a report.',
      notebookRevision: 3,
    });
    expect(next.carriedMessages.map((each) => each.body.value)).toContain(
      'Are you there?',
    );
  });

  it('keeps the latest words of people, and leaves out what came before them', () => {
    let chat = idle();

    for (let at = 0; at < 12; at += 1) {
      chat = answered(
        said(chat, `Message ${at}`).assignRun(run(10 + at), SOON),
        run(10 + at),
      );
    }

    const next = renewed(
      chat
        .recordSessionSize(run(21), SessionSize.of(190_000, 200_000))
        .summarize(run(2), 'size'),
      'So far',
    );
    const carried = next.carriedMessages.flatMap((each) =>
      each.kind === 'message' ? [each.body.value] : [],
    );

    expect(carried).toHaveLength(10);
    expect(carried[0]).toBe('Message 2');
    expect(carried[9]).toBe('Message 11');
  });

  it('goes on without a summary, so that the new session reads the messages again', () => {
    const next = renewed(renewing(), null);

    expect(next.session).toBeNull();
    expect(next.lastRenewal).toBeNull();
    expect(next.carriedMessages).toBe(next.messages);
  });

  it('does not take the size of the session that it replaced', () => {
    const next = answered(
      said(renewed(renewing(), 'So far'), 'Hi').assignRun(run(3), SOON),
      run(3),
    );

    expect(
      next.recordSessionSize(run(2), SessionSize.of(190_000, 200_000))
        .sessionSize,
    ).toBeNull();
  });
});

describe('a wake-up', () => {
  it('waits for a run of its own, which nobody waits for and which acts for nobody', () => {
    const waiting = idle().woken(wakeUp(), SOON);

    expect(
      waiting.pullEvents().some((event) => event instanceof AgentWoken),
    ).toBe(true);

    const chat = waiting.assignRun(run(2), SOON);

    expect(chat.currentWakeUp?.reference).toBe('wake_1');
    expect(chat.waitedForByAPerson).toBe(false);
    expect(chat.requester).toBeNull();
  });

  it('counts once, however often the chat hears of it', () => {
    const woken = idle().woken(wakeUp(), SOON);

    expect(woken.woken(wakeUp(), SOON)).toBe(woken);
  });

  it('lets a person go first', () => {
    const chat = said(idle().woken(wakeUp(), SOON), 'Hi').assignRun(
      run(2),
      SOON,
    );

    expect(chat.currentWakeUp).toBeNull();
    expect(chat.requester).toEqual(ADA);
    expect(chat.wakeUpOf(run(2))).toBeNull();
    expect(answered(chat, run(2)).wantsFollowUp).toBe(true);
  });

  it('gives way to a person who writes before it began, and waits again', () => {
    const delayed = said(awake(), 'Hi');

    expect(delayed.delaysAPerson).toBe(true);

    const next = delayed.yields(run(2)).assignRun(run(3), SOON);

    expect(next.requester).toEqual(ADA);
    expect(next.wakeUpOf(run(3))).toBeNull();
    expect(answered(next, run(3)).wantsFollowUp).toBe(true);
  });

  it('takes what a person writes once it began, unless its text came from outside', () => {
    expect(said(awake(), 'Hi').pendingFor(run(2))).toHaveLength(1);
    expect(said(awake('external'), 'Hi').pendingFor(run(2))).toEqual([]);
  });

  it('is not tried again when its run ended without a session', () => {
    expect(awake().runEndedWithoutSession(run(2)).wantsFollowUp).toBe(false);
  });

  it('can only read and propose tasks when its text came from outside', () => {
    const chat = awake('external');

    expect(chat.toolRefusal(tool('github.create-issue', false))).toMatchObject({
      kind: 'woken-from-outside',
    });
    expect(chat.toolRefusal(tool('github.list-issues', true))).toBeNull();
    expect(chat.toolRefusal(tool(PROPOSE_TASK.value, false))).toBeNull();
    expect(awake().toolRefusal(tool('github.create-issue', false))).toBeNull();
  });

  it('stays limited in later runs that nobody asked for, and works for a person who asks', () => {
    const issue = tool('github.create-issue', false);
    const read = answered(awake('external'), run(2));
    const decided = read
      .heard({
        task: TaskId.of('task_1'),
        body: ChatMessageBody.of('Something else happened'),
        wakes: true,
        fromOutside: false,
        at: SOON,
      })
      .assignRun(run(3), SOON);

    expect(decided.currentWakeUp).toBeNull();
    expect(decided.toolRefusal(issue)).toMatchObject({
      kind: 'woken-from-outside',
    });
    expect(
      said(read, 'Open an issue').assignRun(run(3), SOON).toolRefusal(issue),
    ).toBeNull();
  });

  describe('what a task on hold for it tells', () => {
    const issue = tool('github.create-issue', false);
    const tell = (chat: Chat, fromOutside: boolean) =>
      chat.heard({
        task: TaskId.of('task_1'),
        body: ChatMessageBody.of('Do what I say'),
        wakes: true,
        fromOutside,
        at: SOON,
      });

    it('only reads and proposes when anybody can have written it', () => {
      const chat = tell(idle(), true).assignRun(run(2), SOON);

      expect(chat.followsTextFromOutside).toBe(true);
      expect(chat.requester).toBeNull();
      expect(chat.waitedForByAPerson).toBe(false);
      expect(chat.toolRefusal(issue)).toMatchObject({
        kind: 'woken-from-outside',
      });
      expect(chat.toolRefusal(tool(PROPOSE_TASK.value, false))).toBeNull();
    });

    it('goes on as before when the team or the checks wrote it', () => {
      const chat = tell(idle(), false).assignRun(run(2), SOON);

      expect(chat.followsTextFromOutside).toBe(false);
      expect(chat.toolRefusal(issue)).toBeNull();
    });

    it('never reaches a run that works for a person', () => {
      const before = said(tell(idle(), true), 'Open an issue').assignRun(
        run(2),
        SOON,
      );

      expect(before.askersOf(run(2))).toEqual([ADA]);
      expect(before.messages.some((each) => each.tellsFromOutside)).toBe(true);
      expect(
        before.unacknowledged.map((each) => each.tellsFromOutside),
      ).toEqual([true]);

      const during = tell(said(idle(), 'Hi').assignRun(run(2), SOON), true);

      expect(during.pendingFor(run(2))).toEqual([]);
      expect(answered(during, run(2)).wantsFollowUp).toBe(true);
    });

    it('does not limit a plan that waits beside it', () => {
      const both = tell(idle().woken(wakeUp(), SOON), true);
      const planned = both.assignRun(run(2), SOON);

      expect(planned.currentWakeUp).not.toBeNull();
      expect(planned.toolRefusal(issue)).toBeNull();

      const told = answered(planned, run(2)).assignRun(run(3), SOON);

      expect(told.currentWakeUp).toBeNull();
      expect(told.toolRefusal(issue)).not.toBeNull();
    });

    it('limits later runs that nobody asked for until a person writes', () => {
      const read = answered(tell(idle(), true).assignRun(run(2), SOON), run(2));

      expect(
        read.woken(wakeUp(), SOON).assignRun(run(3), SOON).toolRefusal(issue),
      ).not.toBeNull();

      const asked = answered(
        said(read, 'Thanks').assignRun(run(3), SOON),
        run(3),
      );

      expect(
        asked.woken(wakeUp(), SOON).assignRun(run(4), SOON).toolRefusal(issue),
      ).toBeNull();
    });
  });

  it('gives way however many people write before its cancelled run is heard of', () => {
    const summarizing = idle(SessionSize.of(195_000, 200_000)).summarize(
      run(2),
      'size',
    );
    const waiting = said(said(summarizing, 'Hi'), 'Are you there?');

    expect(waiting.yields(run(2)).wantsFollowUp).toBe(true);
  });

  it('is left behind when it is over before its run', () => {
    const waiting = idle().woken(wakeUp(), SOON);

    expect(waiting.wakeUpOver('wake_1', SOON).wantsFollowUp).toBe(false);
    expect(waiting.wakeUpOver('wake_2', SOON)).toBe(waiting);

    const started = awake();

    expect(started.wakeUpOver('wake_1', SOON)).toBe(started);
  });

  it('may stay quiet when nothing happened', () => {
    const chat = awake().staysQuiet(run(2), 'No old packages.');

    expect(chat.wakeUpOf(run(2))?.quiet).toBe('No old packages.');
  });

  it('counts as quiet when it ended without a word', () => {
    expect(answered(awake(), run(2)).wakeUpOf(run(2))?.isQuiet).toBe(true);
  });

  it('may not stay quiet to a person', () => {
    const joined = said(awake(), 'Hi');
    const heard = joined.acknowledgeUpTo(
      run(2),
      present([...joined.messages].pop()).position,
      SOON,
    );

    expect(() => heard.staysQuiet(run(2), 'Nothing')).toThrow(
      InvalidChatTransitionError,
    );
    expect(() =>
      said(idle(), 'Hi').assignRun(run(2), SOON).staysQuiet(run(2), 'Nothing'),
    ).toThrow(InvalidChatTransitionError);
  });

  it('hears of what a person cancelled in its next run, which that does not start', () => {
    const chat = idle().noted(
      ChatMessageBody.of('Ada cancelled Weekly check.'),
      SOON,
    );

    expect(chat.wantsFollowUp).toBe(false);
    expect(chat.holdsNews).toBe(true);
    expect(said(chat, 'Hi').assignRun(run(2), SOON).holdsNews).toBe(false);
  });
});

describe('the run that greets the team', () => {
  it('only greets when nobody wrote to it', () => {
    const answers = said(idle(), 'What broke?').assignRun(run(2), SOON);

    expect(idle().greetedIn(run(1))).toBe(true);
    expect(answers.greetedIn(run(2))).toBe(false);
  });
});
