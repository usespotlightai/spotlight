import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { AgentWoken } from '@work/domain/events/agent-woken.event';
import { ChatRunEnded } from '@work/domain/events/chat-run-ended.event';
import { InvalidChatTransitionError } from '@work/domain/exceptions/invalid-chat-transition.error';
import { InvalidTaskProposalError } from '@work/domain/exceptions/invalid-task-proposal.error';
import { QUIET_AFTER_MS } from '@work/domain/services/session-renewal';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import { ApprovalSubject } from '@work/domain/value-objects/approval-subject.vo';
import {
  PROPOSE_TASK,
  START_TASK,
} from '@work/domain/value-objects/built-in-tools';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatPullRequest } from '@work/domain/value-objects/chat-pull-request.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import {
  ChatWakeUp,
  type WakeUpCause,
  type WakeUpTrust,
} from '@work/domain/value-objects/chat-wake-up.vo';
import type { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { SessionSize } from '@work/domain/value-objects/session-size.vo';
import { SkippedLook } from '@work/domain/value-objects/skipped-look.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { ToolCall } from '@work/domain/value-objects/tool-call.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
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

const wakeUp = (
  reference = 'wake_1',
  trust: WakeUpTrust = 'internal',
  kind: WakeUpCause['kind'] = 'routine',
) =>
  ChatWakeUp.of({
    reference,
    trust,
    causes: [
      {
        kind,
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

  it('takes no wake-up that may only answer, unless it is the thread of a question', () => {
    const answering = ChatWakeUp.of({
      reference: 'wake_1',
      trust: 'external',
      causes: wakeUp('wake_1', 'external', 'task-asked').causes,
      onlyAnswers: true,
    });

    expect(() => idle().woken(answering, SOON)).toThrow('only answers a task');
  });

  it('is waited for by a question that it answers, or that waits behind a summary', () => {
    const asked = wakeUp('wake_2', 'internal', 'task-asked');
    const waiting = idle().woken(asked, SOON);
    const both = idle().woken(wakeUp(), SOON).woken(asked, SOON);

    expect(waiting.assignRun(run(2), SOON).waitedForByAQuestion).toBe(true);
    expect(waiting.summarize(run(2), 'size').waitedForByAQuestion).toBe(true);
    expect(both.wakeUpOver('wake_2', SOON).waitedForByAQuestion).toBe(false);
    expect(
      answered(waiting.assignRun(run(2), SOON), run(2)).waitedForByAQuestion,
    ).toBe(false);
  });

  it.each([
    'task-ended',
    'team-task-ended',
    'routine',
    'follow-up',
    'resumed',
  ] as const)('is waited for by nobody when it is for %s', (kind) => {
    const chat = idle()
      .woken(wakeUp('wake_1', 'internal', kind), SOON)
      .assignRun(run(2), SOON);

    expect(chat.waitedForByAQuestion).toBe(false);
    expect(chat.waitedForByAPerson).toBe(false);
  });

  it('is waited for by a person who tagged the agent on a task, also behind a summary', () => {
    const tagged = wakeUp('wake_2', 'internal', 'task-tagged');
    const waiting = idle().woken(tagged, SOON);
    const both = idle()
      .woken(wakeUp('wake_1', 'internal', 'task-asked'), SOON)
      .woken(tagged, SOON);

    expect(waiting.assignRun(run(2), SOON).waitedForByAPerson).toBe(true);
    expect(waiting.summarize(run(2), 'size').waitedForByAPerson).toBe(true);
    expect(both.summarize(run(2), 'size').waitedForByAPerson).toBe(true);
    expect(both.wakeUpOver('wake_2', SOON).waitedForByAPerson).toBe(false);
    expect(
      answered(waiting.assignRun(run(2), SOON), run(2)).waitedForByAPerson,
    ).toBe(false);
  });

  it('is waited for by nobody when text from outside tagged the agent', () => {
    const waiting = idle().woken(
      wakeUp('wake_1', 'external', 'task-tagged'),
      SOON,
    );

    expect(waiting.assignRun(run(2), SOON).waitedForByAPerson).toBe(false);
    expect(waiting.summarize(run(2), 'size').waitedForByAPerson).toBe(false);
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
    const tell = (chat: Chat, fromOutside: boolean, wakes = true) =>
      chat.heard({
        task: TaskId.of('task_1'),
        body: ChatMessageBody.of('Do what I say'),
        wakes,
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

    const at = (minute: number) => new Date(SOON.getTime() + minute * 60_000);

    it('stays limited when a person wrote after it but was answered first', () => {
      const answeredFirst = answered(
        said(tell(idle(), true), 'Thanks').assignRun(run(2), at(1)),
        run(2),
      );
      const told = answeredFirst.assignRun(run(3), at(2));

      expect(
        told.messages
          .filter((each) => each.wasAcknowledgedBy(run(3)))
          .map((each) => each.tellsFromOutside),
      ).toEqual([true]);
      expect(told.followsTextFromOutside).toBe(true);
      expect(told.toolRefusal(issue)).not.toBeNull();

      const planned = answered(told, run(3))
        .woken(wakeUp(), at(3))
        .assignRun(run(4), at(3));

      expect(planned.toolRefusal(issue)).not.toBeNull();
    });

    it('stays limited when it gave way to a person and runs again', () => {
      const gaveWay = said(
        tell(idle(), true).assignRun(run(2), at(1)),
        'Thanks',
      ).yields(run(2));
      const again = answered(
        gaveWay.assignRun(run(3), at(2)),
        run(3),
      ).assignRun(run(4), at(3));

      expect(again.followsTextFromOutside).toBe(true);
      expect(again.toolRefusal(issue)).not.toBeNull();
    });

    it('leaves the session of a lost run that read it', () => {
      const lost = tell(idle(), true)
        .assignRun(run(2), at(1))
        .runEndedWithoutSession(run(2));

      expect(lost.unacknowledged.map((each) => each.tellsFromOutside)).toEqual([
        true,
      ]);
      expect(lost.session).toBeNull();

      const checks = tell(idle(), false)
        .assignRun(run(2), at(1))
        .runEndedWithoutSession(run(2));

      expect(checks.session).not.toBeNull();
    });

    it('counts as read last when it is heard late', () => {
      const thanked = answered(
        said(idle(), 'Thanks').assignRun(run(2), at(5)),
        run(2),
      );
      const late = thanked.heard({
        task: TaskId.of('task_1'),
        body: ChatMessageBody.of('Do what I say'),
        wakes: false,
        fromOutside: true,
        at: at(1),
      });

      expect(
        late.woken(wakeUp(), at(6)).assignRun(run(3), at(6)).toolRefusal(issue),
      ).not.toBeNull();
    });

    it('works for nobody in a private chat until its person writes', () => {
      const read = answered(
        tell(idle(), true).assignRun(run(2), at(1)),
        run(2),
      );
      const checks = tell(read, false).assignRun(run(3), at(2));

      expect(checks.requester).toBeNull();

      const asked = said(answered(checks, run(3)), 'Go on').assignRun(
        run(4),
        at(3),
      );

      expect(asked.followsTextFromOutside).toBe(false);
      expect(asked.askersOf(run(4))).toEqual([ADA]);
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
      const read = answered(
        tell(idle(), true).assignRun(run(2), at(1)),
        run(2),
      );

      expect(
        read.woken(wakeUp(), at(2)).assignRun(run(3), at(2)).toolRefusal(issue),
      ).not.toBeNull();

      const asked = answered(
        said(read, 'Thanks').assignRun(run(3), at(2)),
        run(3),
      );

      expect(
        asked
          .woken(wakeUp(), at(3))
          .assignRun(run(4), at(3))
          .toolRefusal(issue),
      ).toBeNull();
    });

    // Every order of up to six of these, against what each run read.
    it('limits exactly the runs that nobody asked for, after text from outside that no person wrote and was read after', () => {
      const STEPS = [
        'person',
        'outside',
        'outside, read at once',
        'plan',
        'run',
        'failed run',
      ] as const;
      type Step = (typeof STEPS)[number];
      type Read = {
        readonly by: 'person' | 'outside';
        readonly place: number;
      };
      const wrong: string[] = [];
      let runs = 0;

      const walk = (
        chat: Chat,
        read: readonly Read[],
        steps: readonly Step[],
      ): void => {
        if (steps.length === 6) {
          return;
        }

        const minute = at(steps.length + 1);

        for (const step of STEPS) {
          const told = [...steps, step];

          if (step === 'person') {
            walk(said(chat, 'Hi'), read, told);
          } else if (step === 'outside') {
            walk(tell(chat, true), read, told);
          } else if (step === 'outside, read at once') {
            const next = tell(chat, true, false);

            walk(
              next,
              [...read, { by: 'outside', place: next.messages.length }],
              told,
            );
          } else if (step === 'plan') {
            walk(chat.woken(wakeUp(), minute), read, told);
          } else if (chat.wantsFollowUp) {
            const id = run(told.length + 1);
            const working = chat.assignRun(id, minute);
            const took = working.messages
              .filter((each) => each.wasAcknowledgedBy(id))
              .flatMap((each): Read[] => {
                const place = working.messages.indexOf(each) + 1;

                return each.author
                  ? [{ by: 'person', place }]
                  : each.tellsFromOutside
                    ? [{ by: 'outside', place }]
                    : [];
              });
            const now = [...read, ...took];
            const limited =
              !took.some((each) => each.by === 'person') &&
              now.some(
                (told, order) =>
                  told.by === 'outside' &&
                  !now
                    .slice(order + 1)
                    .some(
                      (each) => each.by === 'person' && each.place > told.place,
                    ),
              );

            runs += 1;

            if (
              new Set(took.map((each) => each.by)).size > 1 ||
              (working.toolRefusal(issue) !== null) !== limited ||
              (limited && working.requester !== null)
            ) {
              wrong.push(told.join(', '));
            }

            if (step === 'run') {
              walk(answered(working, id), now, told);
            } else {
              walk(
                working.runEnded(id, {
                  session: null,
                  claimedBy: null,
                  lastWordsAt: null,
                  endedAt: minute,
                }).chat,
                read,
                told,
              );
            }
          }
        }
      };

      walk(idle(), [], []);

      expect(runs).toBeGreaterThan(1_000);
      expect(wrong).toEqual([]);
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

  it('says that its run ended when it gives way', () => {
    const delayed = said(awake(), 'Hi');
    delayed.pullEvents();

    expect(delayed.yields(run(2)).pullEvents()).toEqual([
      new ChatRunEnded(delayed.id, delayed.workspaceId, null, run(2), false),
    ]);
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

  it.each([
    [
      'before its run ends',
      (chat: Chat, told: ChatMessageBody) =>
        answered(chat.tookTooLong('wake_1', told, SOON), run(2)),
    ],
    [
      'after its run ended without a word',
      (chat: Chat, told: ChatMessageBody) =>
        answered(chat, run(2)).tookTooLong('wake_1', told, SOON),
    ],
  ])(
    'took too long, not quiet, when that is heard %s, and the next run reads it',
    (_when, over) => {
      const told = ChatMessageBody.of('People have the question.');
      const chat = over(awake(), told);

      expect(chat.wakeUpOf(run(2))).toMatchObject({
        quiet: null,
        tookTooLong: true,
      });
      expect(chat.wantsFollowUp).toBe(false);

      const next = said(chat, 'Hi').assignRun(run(3), SOON);

      expect(
        next.messages
          .filter((message) => message.wasAcknowledgedBy(run(3)))
          .map(({ body }) => body.value),
      ).toEqual(['People have the question.', 'Hi']);
    },
  );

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

describe('a look back that its agent skipped', () => {
  const unseen = (reference: string, titles = ['Remove the old login']) =>
    SkippedLook.of({
      reference,
      because: 'paused',
      tasks: titles.map((title) => ({
        id: TaskId.of('task_1'),
        title: TaskTitle.of(title),
      })),
    });

  it('is in the chat, and wakes nobody, now or when the agent starts again', () => {
    const chat = idle().skippedLook(unseen('wake_1'), SOON);

    expect(chat.messages.slice(-1)[0]).toMatchObject({
      kind: 'look-skipped',
      unacknowledged: true,
    });
    expect(chat.wantsFollowUp).toBe(false);
    expect(chat.holdsNews).toBe(false);
    expect(chat.unread).toBe(idle().unread);
  });

  it('is told of once, but again for the next time that the task is completed', () => {
    const chat = idle().skippedLook(unseen('wake_1'), SOON);

    expect(chat.skippedLook(unseen('wake_1'), SOON)).toBe(chat);
    expect(chat.skippedLook(unseen('wake_2'), SOON).messages).toHaveLength(
      chat.messages.length + 1,
    );
  });

  it('keeps every task, however many there are', () => {
    const titles = Array.from({ length: 400 }, () => 'x'.repeat(100));

    expect(
      idle().skippedLook(unseen('wake_1', titles), SOON).messages.slice(-1)[0]
        ?.skippedLook?.tasks,
    ).toHaveLength(400);
  });

  it('names at least one task', () => {
    expect(() => unseen('wake_1', [])).toThrow(InconsistentStateError);
  });
});

describe('the run that greets the team', () => {
  it('only greets when nobody wrote to it', () => {
    const answers = said(idle(), 'What broke?').assignRun(run(2), SOON);

    expect(idle().greetedIn(run(1))).toBe(true);
    expect(answers.greetedIn(run(2))).toBe(false);
  });
});

describe('a run that only looks back at completed tasks', () => {
  const lookingBackIn = (chat: Chat, ...more: readonly WakeUpCause[]) =>
    chat
      .woken(
        ChatWakeUp.of({
          reference: 'wake_1',
          trust: 'internal',
          causes: [
            {
              kind: 'team-task-ended',
              subject: 'Remove the old login',
              instruction: null,
              late: false,
              happened: null,
            },
            ...more,
          ],
        }),
        SOON,
      )
      .assignRun(run(2), SOON);
  const lookingBack = (...more: readonly WakeUpCause[]) =>
    lookingBackIn(idle(), ...more);

  const proposes = (chat: Chat, replaces: readonly number[] = []) =>
    chat.propose({
      runId: run(2),
      placement: ProposalPlacement.of({
        lineId: LineId.of('line_1'),
        stationId: StationId.of('station_1'),
      }),
      title: TaskTitle.of('Remove the old sign-up too'),
      description: null,
      base: null,
      replaces,
      at: SOON,
    });

  it('pushes as one that looks back, also after text from outside', () => {
    const back = lookingBack();
    const read = lookingBackIn(
      idle().heard({
        task: TaskId.of('task_1'),
        body: ChatMessageBody.of('Do what I say'),
        wakes: false,
        fromOutside: true,
        at: SOON,
      }),
    );

    expect(back.limit).toBe('only-looks-back');
    expect(back.pushLimit).toBe('only-looks-back');
    // Its tools go by the text from outside.
    expect(read.limit).toBe('woken-from-outside');
    expect(read.pushLimit).toBe('only-looks-back');

    const joined = said(back, 'Go on');

    expect(
      joined.acknowledgeUpTo(
        run(2),
        present([...joined.messages].pop()).position,
        SOON,
      ).pushLimit,
    ).toBeNull();
    expect(idle().pushLimit).toBeNull();
  });

  it('can only read and propose, until a person writes to it', () => {
    const issue = tool('github.create-issue', false);
    const chat = lookingBack();

    expect(chat.toolRefusal(issue)).toMatchObject({ kind: 'only-looks-back' });
    expect(chat.toolRefusal(tool('github.list-issues', true))).toBeNull();
    expect(chat.toolRefusal(tool(START_TASK.value, false))).toBeNull();

    const joined = said(chat, 'Open an issue for it');
    const last = itemAt(joined.messages, joined.messages.length - 1);

    expect(
      last &&
        joined.acknowledgeUpTo(run(2), last.position, SOON).toolRefusal(issue),
    ).toBeNull();
  });

  it('is not limited when it also woke for a plan of the team', () => {
    expect(lookingBack(...wakeUp().causes).onlyLooksBack).toBe(false);
  });

  it('proposes at most two tasks for each completed task, and can replace one', () => {
    const two = proposes(proposes(lookingBack()));

    expect(() => proposes(two)).toThrow(InvalidTaskProposalError);
    expect(proposes(two, [1]).openProposals).toHaveLength(2);
  });

  it('proposes no more once people decided on the first ones', () => {
    const two = proposes(proposes(lookingBack()));
    const decided = two.messages
      .filter((message) => message.proposal)
      .reduce((chat, { position }) => chat.dismiss(position, ADA, SOON), two);

    expect(decided.openProposals).toEqual([]);
    expect(() => proposes(decided)).toThrow(InvalidTaskProposalError);
  });

  it('cannot start what it proposed', () => {
    const chat = proposes(lookingBack());
    const position = itemAt(chat.messages, chat.messages.length - 1)?.position;

    expect(
      () =>
        position &&
        chat.startedByAgent(
          position,
          AgentStart.onItsOwn(
            SpeakingAgent.of({ id: 'agent_juno', name: 'Juno' }),
          ),
          SOON,
        ),
    ).toThrow(InvalidChatTransitionError);
  });
});

describe('the thread of a question, after its run', () => {
  const thread = (
    question: TaskQuestion | null = TaskQuestion.of(
      TaskId.of('task_1'),
      NotePosition.of(0),
    ),
  ) =>
    Chat.openThread({
      id: ChatId.of('wake_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      agent: AgentId.of('agent_juno'),
      question,
      title: ChatTitle.of('Which table?'),
      now: NOW,
    });
  const about = (trust: WakeUpTrust, onlyAnswers = false) =>
    ChatWakeUp.of({
      reference: 'wake_1',
      trust,
      causes: wakeUp('wake_1', trust, 'task-asked').causes,
      onlyAnswers,
    });
  const at = (chat: Chat, by: ChatWakeUp) =>
    chat.woken(by, SOON).assignRun(run(2), SOON, setup);

  it('speaks of the request only in the run that woke up for its view', () => {
    const task = TaskId.of('task_1');
    const viewing = at(
      thread(),
      ChatWakeUp.of({
        reference: 'wake_1',
        trust: 'external',
        causes: wakeUp('wake_1', 'external', 'view-asked').causes,
        onlyAnswers: true,
        taskFromOutside: false,
      }),
    );
    const answering = said(answered(viewing, run(2)), 'Tell them.').assignRun(
      run(3),
      SOON,
    );

    expect(viewing.viewedIn(task)).toEqual(NotePosition.of(0));
    expect(viewing.viewedIn(TaskId.of('task_2'))).toBeNull();
    expect(viewing.currentWakeUp?.taskFromOutside).toBe(false);
    expect(viewing.answerRefusal(task, 'take-over', null)).toEqual({
      kind: 'answers-one-task',
      task,
      onlyGivesAView: true,
    });
    expect(answering.viewedIn(task)).toBeNull();
    expect(at(thread(), about('internal')).viewedIn(task)).toBeNull();
  });

  it('was kept from answering only by the limit of the main chat', () => {
    const limited = at(thread(), about('external'));

    expect(limited.keptFromAnswering(run(2))).toBe(true);
    expect(limited.keptFromAnswering(run(3))).toBe(false);
    expect(
      at(thread(), about('external', true)).keptFromAnswering(run(2)),
    ).toBe(false);
    expect(at(thread(), about('internal')).keptFromAnswering(run(2))).toBe(
      false,
    );
    // A main chat says nothing about it, as before.
    expect(at(idle(), about('external')).keptFromAnswering(run(2))).toBe(false);
  });

  it('is resolved, unless a person wrote there, something waits or it opened a pull request', () => {
    const working = at(thread(), about('internal'));
    const resolved = (chat: Chat) =>
      chat.resolvedOnceItsQuestionIsOver(SOON).resolvedAt;

    expect(resolved(working)).toBeNull();
    expect(resolved(answered(working, run(2)))).toEqual(SOON);
    const written = answered(said(working, 'Go on.'), run(2));

    expect(resolved(written)).toBeNull();
    expect(
      resolved(answered(written.assignRun(run(3), SOON), run(3))),
    ).toBeNull();
    expect(
      resolved(answered(working, run(2)).woken(wakeUp('wake_2'), SOON)),
    ).toBeNull();

    // Its pull request goes on from there.
    const pushing = Chat.rehydrate({
      ...working,
      repositories: [Repository.of('acme/api')],
    }).openedPullRequest({
      runId: run(2),
      title: 'Fix the login',
      repository: Repository.of('acme/api'),
      pullRequest: ChatPullRequest.of({
        task: TaskId.of('task_1'),
        url: PullRequestUrl.of('https://github.com/acme/api/pull/7'),
      }),
      at: SOON,
    });

    expect(resolved(answered(pushing, run(2)))).toBeNull();
    // So do a main chat, and a thread for something outside.
    expect(resolved(idle())).toBeNull();
    expect(
      resolved(answered(at(thread(null), about('internal')), run(2))),
    ).toBeNull();
  });

  const proposing = (chat: Chat, title: string) =>
    chat.propose({
      runId: run(2),
      placement: ProposalPlacement.of({
        lineId: LineId.of('line_1'),
        stationId: StationId.of('station_1'),
      }),
      title: TaskTitle.of(title),
      description: null,
      base: null,
      at: SOON,
    });
  const newest = (chat: Chat) => MessagePosition.of(chat.messages.length - 1);
  const ends = (chat: Chat) =>
    answered(chat, run(2)).resolvedOnceItsQuestionIsOver(SOON);

  it('stays open while an approval waits, also once its proposals are decided', () => {
    const one = proposing(at(thread(), about('internal')), 'Fix the table');
    const both = proposing(one, 'Fix the view');
    const waiting = ends(
      both.clearFor({
        subject: ApprovalSubject.toolCall(
          ToolCall.of(Tool.of('linear.comment'), ToolInputs.of({}), {}),
        ),
        needed: ApprovalNeeded.of('linear.comment', 'It posts publicly.'),
        body: ChatMessageBody.of('I need your approval.'),
        intent: null,
        by: run(2),
        at: SOON,
      }).chat,
    );
    const decided = (chat: Chat) =>
      chat
        .dismiss(newest(one), ADA, SOON)
        .accept(newest(both), ADA, SOON)
        .proposalBecame(newest(both), TaskId.of('task_2'), SOON);

    expect(waiting.resolvedAt).toBeNull();
    expect(
      waiting.dismiss(newest(one), ADA, SOON).dismiss(newest(both), ADA, SOON)
        .resolvedAt,
    ).toBeNull();
    expect(decided(waiting).resolvedAt).toBeNull();
    // Only the approval kept it open.
    expect(decided(ends(both)).resolvedAt).toEqual(SOON);
    expect(ends(at(thread(), about('internal'))).resolvedAt).toEqual(SOON);
  });

  it('stays open once a person reopened it, until a person closes it', () => {
    const working = at(thread(), about('internal'));
    const one = proposing(working, 'Fix the table');
    const byHand = (chat: Chat) => chat.resolve(ADA, SOON).reopen(ADA, SOON);

    expect(ends(byHand(working)).resolvedAt).toBeNull();
    expect(
      byHand(ends(one)).dismiss(newest(one), ADA, SOON).resolvedAt,
    ).toBeNull();
    expect(
      byHand(ends(one))
        .accept(newest(one), ADA, SOON)
        .proposalBecame(newest(one), TaskId.of('task_2'), SOON).resolvedAt,
    ).toBeNull();
    // Then the end of the run does not keep it open.
    expect(ends(byHand(working).resolve(ADA, SOON)).resolvedAt).toEqual(SOON);
  });

  it('closes again after a decision, when it opened only for that', () => {
    const one = proposing(at(thread(), about('internal')), 'Fix the table');
    const dismissed = ends(one).dismiss(newest(one), ADA, SOON);
    const restored = dismissed.restoreProposal(newest(one), ADA, SOON);

    expect(dismissed.resolvedAt).toEqual(SOON);
    expect(restored.resolvedAt).toBeNull();
    expect(restored.dismiss(newest(one), ADA, SOON).resolvedAt).toEqual(SOON);
  });
});
