// Juno's run works on a question and hangs. Ada writes in the chat. Spotlight stops the run after 10 minutes. Who answers Ada?
//
//   the run ends with its session, without one, fails, or its runner is lost    // → another run takes up what Ada wrote
//   the run ends before the chat hears that Spotlight stopped it    // → another run at once
//   the run waited in the queue, or never started    // → another run
//   the run is withdrawn, as its wake-up was over before it began    // → another run, whatever the reason
//   the run took up what Ada wrote while it was stopped, and ends without a session    // → another run
//   Ada wrote nothing    // → no run
//   the run ends without a session, and Spotlight did not stop it    // → what Ada wrote waits, as before
//   the run worked on what Ada asked, Ada stopped it, and the question behind it is late    // → no run: Ada's words had theirs
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import {
  WAKE_UP_CANCELLED,
  type WakeUpCancelledIntegrationEvent,
} from '@shared-kernel/application/integration-events/wake-up-cancelled.integration-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { ChatOutcomes } from '@work/application/events/handlers/chat-outcomes.handler';
import { DropUnorderedRun } from '@work/application/events/handlers/drop-unordered-run.handler';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import {
  requestedBy,
  runCancelled,
  runFailed,
  runStopped,
} from '@work/application/ports/runs.fake-spec';
import { AgentWakeUps } from '@work/application/services/agent-wake-ups.service';
import { standInsAmong } from '@work/application/services/main-chat-stand-ins.fake-spec';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { DispatchRefused } from '@work/domain/events/dispatch-refused.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { ChatWakeUp } from '@work/domain/value-objects/chat-wake-up.vo';
import type { DispatchRefusal } from '@work/domain/value-objects/dispatch-refusal';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';

import { noting, saying, seen, sequences } from './histories';

const STARTS = [
  'the run works on the question',
  'the run works on what Ada asked, and the question waits behind it',
] as const;

type Start = (typeof STARTS)[number];

const STEPS = [
  'Ada writes',
  'the run takes up what Ada wrote',
  'Spotlight gives up on the question',
  'the chat hears that it took too long',
  'the run ends with its session',
  'the run is stopped and ends without a session',
  'the run fails',
  'its runner is lost while it stops',
  'the run is cancelled in the queue',
  'the run is refused, and does not start',
  'the run is withdrawn, as its wake-up was over before',
] as const;

type Step = (typeof STEPS)[number];

interface History {
  readonly start: Start;
  readonly steps: readonly Step[];
}

const HISTORIES: readonly History[] = STARTS.flatMap((start) =>
  [
    ...sequences<Step>(STEPS, 4),
    ...sequences<Step>(STEPS, 4)
      .filter((steps) => steps.length === 4)
      .map((steps) => [
        'Spotlight gives up on the question' as const,
        ...steps,
      ]),
  ].map((steps) => ({ start, steps })),
);

// ---- What must become of it ----

interface After {
  // How many runs the chat had, and what the one that works it is for.
  readonly runs: number;
  readonly worksOn: 'the question' | 'what Ada wrote' | 'nothing';
  readonly adaWaits: boolean;
}

const mustBecome = ({ start, steps }: History): readonly After[] => {
  let runs = 1;
  let worksOn: After['worksOn'] =
    start === 'the run works on the question'
      ? 'the question'
      : 'what Ada wrote';
  // Behind Ada's run, or once its own run was cancelled in the queue.
  let questionWaits = worksOn === 'what Ada wrote';
  // What no run has had yet, and what a run had and gave back.
  let isNew = false;
  let isGivenBack = false;
  // What the run in progress took on top of what it works on.
  let isTaken = false;
  let isGivenUp = false;

  const nextRun = (): void => {
    if (isNew || isGivenBack) {
      runs += 1;
      worksOn = 'what Ada wrote';
      isNew = false;
      isGivenBack = false;
    } else if (questionWaits) {
      runs += 1;
      worksOn = 'the question';
      questionWaits = false;
    }
  };

  // Without a session, or never begun.
  const leaves = (isOver = isGivenUp): void => {
    const was = worksOn;

    const isAsked = isNew || isTaken;

    worksOn = 'nothing';
    isGivenBack ||= was === 'what Ada wrote' || isTaken;
    isTaken = false;

    if (was === 'the question' && isOver && isAsked) {
      nextRun();
    }
  };

  const DOES: Readonly<Record<Step, () => void>> = {
    'Ada writes': () => {
      isNew = true;

      if (worksOn === 'nothing') {
        nextRun();
      }
    },
    'the run takes up what Ada wrote': () => {
      if (worksOn !== 'nothing' && (isNew || isGivenBack)) {
        isTaken = true;
        isNew = false;
        isGivenBack = false;
      }
    },
    'Spotlight gives up on the question': () => {
      isGivenUp = true;
    },
    // It starts nothing, whatever waits.
    'the chat hears that it took too long': () => {
      if (isGivenUp) {
        questionWaits = false;
      }
    },
    'the run ends with its session': () => {
      if (worksOn !== 'nothing') {
        worksOn = 'nothing';
        isTaken = false;
        nextRun();
      }
    },
    'the run is stopped and ends without a session': () => leaves(),
    'the run fails': () => leaves(),
    'its runner is lost while it stops': () => leaves(),
    'the run is cancelled in the queue': () => {
      if (worksOn === 'the question') {
        worksOn = 'nothing';
        questionWaits = !isGivenUp;
        isGivenBack ||= isTaken;
        isTaken = false;
        nextRun();
      }
    },
    'the run is refused, and does not start': () => leaves(),
    'the run is withdrawn, as its wake-up was over before': () => leaves(true),
  };

  return steps.map((step) => {
    DOES[step]();

    return { runs, worksOn, adaWaits: isNew || isGivenBack };
  });
};

// ---- What becomes of it ----

const NOW = new Date('2027-01-05T09:00:00.000Z');
const ADA = UserId.of('ada');
const GREETING = RunId.of('run_0');
const WAKE_UP = 'wake_1';
const CAUSES = [
  {
    kind: 'task-asked' as const,
    key: 'task-asked:task_1:3',
    subject: 'Fix the build',
    instruction: null,
    late: false,
    happened: null,
  },
];

const setup = ChatSetup.of({
  harness: HarnessId.of('claude-code'),
  model: null,
  effort: null,
  repositories: [],
});

const tookTooLong: WakeUpCancelledIntegrationEvent = {
  kind: WAKE_UP_CANCELLED,
  wakeUpId: WAKE_UP,
  workspaceId: 'ws_1',
  teamId: 'team_1',
  agentId: 'agent_1',
  place: { kind: 'main', reference: null },
  causes: CAUSES,
  because: 'took-too-long',
};

const becomes = async (
  { start, steps }: History,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> => {
  let runs = 0;
  let isGivenUp = false;
  const takenUp = async (chat: Chat): Promise<Chat> => {
    runs += 1;

    return chat.assignRun(RunId.of(`run_${runs}`), NOW, setup);
  };
  const asking = (chat: Chat, words: string): Chat =>
    chat.addMessage({ by: ADA, body: ChatMessageBody.of(words), at: NOW });
  const waking = (chat: Chat): Chat =>
    chat.woken(
      ChatWakeUp.of({ reference: WAKE_UP, trust: 'internal', causes: CAUSES }),
      NOW,
    );
  const idle = Chat.openMain({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    agent: AgentId.of('agent_1'),
    title: ChatTitle.of('Juno'),
    now: NOW,
    newId: () => 'chat_1',
  })
    // It introduces itself first.
    .assignRun(GREETING, NOW, setup)
    .runEnded(GREETING, {
      session: HarnessSession.of('session_0'),
      claimedBy: null,
      lastWordsAt: null,
      endedAt: NOW,
    }).chat;
  let chat =
    start === 'the run works on the question'
      ? await takenUp(waking(idle))
      : waking(await takenUp(asking(idle, 'Delete the old logs.')));
  const chats = partial<ChatRepository>({
    find: async (id) => (id.equals(chat.id) ? chat : null),
    mainOf: async () => chat,
    save: async (next) => {
      chat = next;
    },
  });
  const wakeUps = new AgentWakeUps(
    chats,
    { takenUp },
    partial<WakeUpsPort>({
      tookTooLong: async (reference) => reference === WAKE_UP && isGivenUp,
    }),
    partial({}),
    partial({}),
    standInsAmong(() => [chat]),
    { inTransaction: (work) => work() },
    { now: () => NOW, sleep: async () => {} },
    { hasMain: async () => true },
    partial<TaskRepository>({}),
  );
  const outcomes = new ChatOutcomes(
    chats,
    { takenUp },
    partial<RunJournalReaderPort>({ lastWordsReceivedAt: async () => null }),
    { finished: async (each) => each },
    wakeUps,
  );
  const unordered = new DropUnorderedRun(
    partial({}),
    chats,
    { takenUp },
    wakeUps,
    { now: () => NOW, sleep: async () => {} },
  );
  // The newest run, whether or not it still works.
  const ending = () => ({
    runId: `run_${runs}`,
    requester: requestedBy.chat(chat.id.value),
  });

  const dropped = (because: DispatchRefusal): Promise<void> =>
    unordered.ofChat(
      new DispatchRefused(
        RunId.of(`run_${runs}`),
        chat.workspaceId,
        null,
        chat.id,
        because,
      ),
    );

  const DOES: Readonly<Record<Step, () => Promise<void>>> = {
    'Ada writes': async () => {
      const written = asking(chat, 'How is it going?');

      chat = written.wantsFollowUp ? await takenUp(written) : written;
    },
    'the run takes up what Ada wrote': async () => {
      chat = chat.acknowledgeUpTo(
        RunId.of(`run_${runs}`),
        MessagePosition.of(chat.messages.length - 1),
        NOW,
      );
    },
    'Spotlight gives up on the question': async () => {
      isGivenUp = true;
    },
    'the chat hears that it took too long': async () => {
      if (isGivenUp) {
        await wakeUps.over(tookTooLong);
      }
    },
    'the run ends with its session': () =>
      outcomes.onRunEnded(
        runStopped({
          ...ending(),
          session: 'session_1',
          claimedBy: 'runner_1',
        }),
      ),
    'the run is stopped and ends without a session': () =>
      outcomes.onRunEnded(runStopped({ ...ending(), claimedBy: 'runner_1' })),
    'the run fails': () =>
      outcomes.onRunEnded(runFailed({ ...ending(), claimedBy: 'runner_1' })),
    'its runner is lost while it stops': () =>
      outcomes.onRunEnded(
        runStopped({
          ...ending(),
          endedBy: 'stop',
          exitCode: -1,
          message: null,
          reported: false,
        }),
      ),
    'the run is cancelled in the queue': () =>
      outcomes.onRunEnded(runCancelled(ending())),
    'the run is refused, and does not start': () => dropped('order-refused'),
    'the run is withdrawn, as its wake-up was over before': () =>
      dropped('withdrawn'),
  };

  const after: After[] = [];

  for (const step of steps) {
    await DOES[step]();

    after.push({
      runs,
      worksOn:
        chat.currentRunId === null
          ? 'nothing'
          : chat.currentWakeUp
            ? 'the question'
            : 'what Ada wrote',
      adaWaits: chat.messages.some(
        (message) => message.kind === 'message' && message.unacknowledged,
      ),
    });
  }

  observe('after each step', after);
};

const LAW =
  'what a person wrote gets a run as soon as the one that took too long is over';

oracleProperty({
  id: 'work-late-run-messages',
  law: {
    statement:
      'When Spotlight gave up on a question because its run took too long, and that run is over, another run takes up what a person wrote meanwhile. It does so whether the run ended with a session, without one, failed, lost its runner, was cancelled in the queue or never started, and whether or not the chat has heard why. That also holds for what that late run itself took up, unless it ended with a session. The same holds for a run that was withdrawn because its wake-up was over before it began, whatever ended that. What any other stopped or failed run gave back starts none: it waits until a person writes again. The news that a question took too long starts no run by itself, also when the question still waited behind the run of a person. A run that Spotlight did not stop, and that ended without a session or was refused, is followed by none.',
    authority:
      "The coordinator, on its reviews of part 5 of the plan for reliable agents: 'When a run ends whose wake-up took too long, follow up if a message of a person still waits, with or without a session', and 'a message that a stopped or failed run already took must never start again by this'. On part 3a: a withdrawn run is followed up when something waits, a refused one never. chat-outcomes.handler.spec.ts: 'unacknowledges what a run that never started acknowledged, and waits for the person'.",
    limits:
      'One chat in memory, with one wake-up. That a message is taken up by a run in progress is that of work-chat-messages. A run that ends with a session counts as having read what it took up. Whether the next run finds a runner is not said. When a new message starts a run, that run also reads what an earlier one gave back.',
  },
  owns: [
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.followsUpOnceOver',
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.tookTooLong',
    'src/contexts/work/application/services/agent-wake-ups.service.ts#AgentWakeUps.over',
    'src/contexts/work/application/services/agent-wake-ups.service.ts#AgentWakeUps.toldOfLate',
    'src/contexts/work/application/events/handlers/drop-unordered-run.handler.ts#DropUnorderedRun.ofChat',
  ],
  histories: HISTORIES,
  label: ({ start, steps }) =>
    `${start}: ${steps.join('; ') || 'nothing happens'}`,
  resolve: (history: History) => history,
  model: mustBecome,
  driver: noting(becomes),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'after each step',
      LAW,
      seen(observations, 'after each step'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'nobody answers',
      law: LAW,
      history: { enumerated: 1 },
      corrupt: saying('after each step', []),
    },
  ],
});
