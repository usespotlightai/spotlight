// Which messages of an agent chat wait for its agent, and which run took each of them.
//
//   the person writes, run 1 is assigned                   // → run 1 took both messages
//   run 1 is assigned, the person writes, run 1 ends       // → the second message waits for the next run
//   run 1 is assigned, run 1 ends without a session        // → what it took waits again
//   run 1 took a message and ended, run 2 leaves nothing   // → only what run 2 took waits again
//   a task tells the chat something that need not wake it  // → nothing waits for it
//   a task that the chat proposed ends                     // → the next run reads it, and no run starts for it
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { ChatRunAssigned } from '@work/domain/events/chat-run-assigned.event';
import { InvalidChatTransitionError } from '@work/domain/exceptions/invalid-chat-transition.error';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { TaskEnding } from '@work/domain/value-objects/task-ending.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';

import { noting, saying, seen, upToFourSteps } from './histories';

const NOW = new Date(Date.UTC(2026, 8, 29, 12));
const ADA = UserId.of('user_ada');
const RUNS = ['run_1', 'run_2'] as const;

type Run = (typeof RUNS)[number];

const STEPS = [
  'the person writes',
  'a task wakes the chat',
  'a task tells the chat',
  'a proposed task ends',
  'run 1 is assigned',
  'run 2 is assigned',
  'run 1 has read the first message',
  'run 1 has read all',
  'run 2 has read all',
  'run 1 proposes a task',
  'run 1 fails',
  'run 1 ends',
  'run 1 ends without a session',
  'run 1 does not start',
  'run 2 ends without a session',
] as const;

type Step = (typeof STEPS)[number];

const runOf = (step: Step): Run =>
  step.startsWith('run 2') ? 'run_2' : 'run_1';

interface Message {
  readonly kind: string;
  readonly waits: boolean;
  readonly wakes: boolean;
  readonly takenBy: string | null;
}

interface State {
  readonly refused: boolean;
  readonly messages: readonly Message[];
  readonly run: Run | null;
  // The places of the messages that the assigned run is given, and whether an ended run is followed by another.
  readonly given: readonly number[];
  readonly followsUp: boolean;
}

const waiting = (kind: string): Message => ({
  kind,
  waits: true,
  wakes: kind !== 'task-ended',
  takenBy: null,
});
const settled = (kind: string): Message => ({
  kind,
  waits: false,
  wakes: false,
  takenBy: null,
});

const BEGUN: State = {
  refused: false,
  messages: [waiting('message')],
  run: null,
  given: [],
  followsUp: false,
};

const takenUpTo = (
  messages: readonly Message[],
  run: Run,
  last: number,
): readonly Message[] =>
  messages.map((each, place) =>
    each.waits && place <= last
      ? { ...each, waits: false, wakes: false, takenBy: run }
      : each,
  );

const givenBack = (
  messages: readonly Message[],
  run: Run,
): readonly Message[] =>
  messages.map((each) => (each.takenBy === run ? waiting(each.kind) : each));

// What the rule says of one step.
const after = (state: State, step: Step): State => {
  const run = runOf(step);
  const works = state.run === run;
  const kept: State = { ...state, refused: false, given: [], followsUp: false };
  const refused: State = { ...kept, refused: true };
  const adding = (message: Message): State => ({
    ...kept,
    messages: [...state.messages, message],
  });

  switch (step) {
    case 'the person writes':
      return adding(waiting('message'));
    case 'a task wakes the chat':
      return adding(waiting('happened'));
    case 'a task tells the chat':
      return adding(settled('happened'));
    case 'a proposed task ends':
      return adding(waiting('task-ended'));
    case 'run 1 is assigned':
    case 'run 2 is assigned':
      return state.run
        ? refused
        : {
            ...kept,
            run,
            messages: takenUpTo(state.messages, run, Infinity),
            given: state.messages.flatMap((each, place) =>
              each.waits ? [place] : [],
            ),
          };
    case 'run 1 has read the first message':
      return works
        ? { ...kept, messages: takenUpTo(state.messages, run, 0) }
        : kept;
    case 'run 1 has read all':
    case 'run 2 has read all':
      return works
        ? { ...kept, messages: takenUpTo(state.messages, run, Infinity) }
        : kept;
    case 'run 1 proposes a task':
      return works ? adding(settled('proposed')) : refused;
    case 'run 1 fails':
      return works ? adding(settled('failed')) : kept;
    case 'run 1 ends':
      return works
        ? {
            ...kept,
            run: null,
            followsUp: state.messages.some((each) => each.wakes),
          }
        : kept;
    case 'run 1 ends without a session':
    case 'run 2 ends without a session':
    case 'run 1 does not start':
      return works
        ? { ...kept, run: null, messages: givenBack(state.messages, run) }
        : kept;
  }
};

const begun = (): Chat =>
  Chat.start({
    agent: AgentId.of('agent_juno'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    startedBy: ADA,
    harness: HarnessId.of('dev'),
    body: ChatMessageBody.of('Plan the retries.'),
    lines: [],
    now: NOW,
    newId: () => 'chat_1',
  });

interface Taken {
  readonly chat: Chat;
  readonly followsUp: boolean;
}

const taken = (chat: Chat, step: Step): Taken => {
  const runId = RunId.of(runOf(step));
  const going = (next: Chat): Taken => ({ chat: next, followsUp: false });
  const ended = (session: HarnessSession | null): Taken =>
    chat.runEnded(runId, {
      session,
      claimedBy: null,
      lastWordsAt: null,
      endedAt: NOW,
    });
  const heard = (wakes: boolean): Taken =>
    going(
      chat.heard({
        task: TaskId.of('task_1'),
        body: ChatMessageBody.of('Its checks fail.'),
        wakes,
        fromOutside: false,
        at: NOW,
      }),
    );
  const read = (place: number): Taken =>
    going(chat.acknowledgeUpTo(runId, MessagePosition.of(place), NOW));

  switch (step) {
    case 'the person writes':
      return going(
        chat.addMessage({
          by: ADA,
          body: ChatMessageBody.of('And split it.'),
          at: NOW,
        }),
      );
    case 'a task wakes the chat':
      return heard(true);
    case 'a task tells the chat':
      return heard(false);
    case 'a proposed task ends':
      return going(
        chat.heardEnding(
          TaskEnding.of({
            task: TaskId.of(`task_${chat.messages.length}`),
            title: TaskTitle.of('Back off'),
            state: 'completed',
            pullRequests: [],
          }),
          NOW,
        ),
      );
    case 'run 1 is assigned':
    case 'run 2 is assigned':
      return going(chat.assignRun(runId, NOW));
    case 'run 1 has read the first message':
      return read(0);
    case 'run 1 has read all':
    case 'run 2 has read all':
      return read(chat.messages.length - 1);
    case 'run 1 proposes a task':
      return going(
        chat.propose({
          runId,
          placement: ProposalPlacement.of({
            lineId: LineId.of('line_1'),
            stationId: StationId.of('build'),
          }),
          title: TaskTitle.of('Back off'),
          description: null,
          base: null,
          at: NOW,
        }),
      );
    case 'run 1 fails':
      return going(
        chat.runFailed(runId, ChatMessageBody.of('Exit code: 1'), NOW),
      );
    case 'run 1 ends':
      return ended(HarnessSession.of('session_1'));
    case 'run 1 ends without a session':
    case 'run 2 ends without a session':
      return ended(null);
    case 'run 1 does not start':
      return going(chat.runNotStarted(runId));
  }
};

const statedBy = (chat: Chat, refused: boolean, followsUp: boolean) => ({
  refused,
  messages: chat.messages.map((each) => ({
    kind: each.kind,
    waits: each.unacknowledged,
    wakes: each.waitsForRun,
    takenBy: RUNS.find((run) => each.wasAcknowledgedBy(RunId.of(run))) ?? null,
  })),
  run: chat.currentRunId?.value ?? null,
  given: chat
    .pullEvents()
    .flatMap((each) =>
      each instanceof ChatRunAssigned
        ? each.acknowledged.map((position) => position.value)
        : [],
    ),
  followsUp,
});

const wakes = (state: State): boolean =>
  state.messages.some((each) => each.wakes);

const waitingPlaces = (state: State): readonly number[] =>
  state.messages.flatMap((each, place) => (each.waits ? [place] : []));

const LAWS = {
  states:
    'a message waits until one run takes it, and again once that run left nothing',
  pending: 'the messages that wait are handed to the run that works the chat',
  wants: 'the chat wants another run while a message waits and none works it',
} as const;

oracleProperty({
  id: 'work-chat-messages',
  law: {
    statement:
      'A message of the person, and what a task tells the chat to act on, waits until a run takes it. A run takes what waits when it is assigned, and what comes later once it has read that far; only the run that works the chat does, and a message keeps the run that took it first. A run that ends without a session, or that does not start, gives back what it took and nothing else. One that ends with its session keeps what it took, and another follows if a message still waits. Proposals, failures and what a task only tells the chat wait for no run. The end of a task that the chat proposed waits for the next run too, but by itself it neither starts one nor is handed to the run that works.',
    authority:
      "chat-message.entity.spec.ts: 'keeps the run that acknowledged it first', 'waits to be acknowledged again once unacknowledged' and 'is a run failure that waits for no run to take it up'; chat.aggregate.spec.ts: 'hands its unacknowledged messages only to its current run', 'unacknowledges only what a run that ended without a session acknowledged, and wants following up', 'keeps a message sent while it is worked unacknowledged, until a run acknowledges it', 'does not follow up when every message was taken' and 'is not assigned to a second run while one works it'.",
    limits:
      'One chat in memory. When a message was taken is not compared. When a run without a session is followed by another, and whether the chat is resolved or read, is not said.',
  },
  owns: [
    'src/contexts/work/domain/entities/chat-message.entity.ts#ChatMessage.sent',
    'src/contexts/work/domain/entities/chat-message.entity.ts#ChatMessage.propose',
    'src/contexts/work/domain/entities/chat-message.entity.ts#ChatMessage.happened',
    'src/contexts/work/domain/entities/chat-message.entity.ts#ChatMessage.failed',
    'src/contexts/work/domain/entities/chat-message.entity.ts#ChatMessage.taskEnded',
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.heardEnding',
    'src/contexts/work/domain/entities/chat-message.entity.ts#ChatMessage.acknowledge',
    'src/contexts/work/domain/entities/chat-message.entity.ts#ChatMessage.unacknowledge',
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.assignRun',
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.acknowledgeUpTo',
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.runEnded',
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.runNotStarted',
  ],
  histories: upToFourSteps(STEPS, BEGUN, after),
  label: (steps) => steps.join('; ') || 'the chat has started',
  model: (steps) => {
    const states = steps.reduce<readonly State[]>(
      (all, step) => [...all, after(all[all.length - 1] ?? BEGUN, step)],
      [],
    );
    const last = states[states.length - 1] ?? BEGUN;

    return {
      states,
      pending: RUNS.map((run) =>
        last.run === run && wakes(last) ? waitingPlaces(last) : [],
      ),
      wants: last.run === null && wakes(last),
    };
  },
  driver: noting<readonly Step[]>((steps, observe) => {
    let chat = begun();

    chat.pullEvents();
    observe(
      'states',
      steps.map((step) => {
        try {
          const next = taken(chat, step);

          chat = next.chat;

          return statedBy(chat, false, next.followsUp);
        } catch (thrown) {
          if (thrown instanceof InvalidChatTransitionError) {
            return statedBy(chat, true, false);
          }
          throw thrown;
        }
      }),
    );
    observe(
      'pending',
      RUNS.map((run) =>
        chat.pendingFor(RunId.of(run)).map((each) => each.position.value),
      ),
    );
    observe('wants', chat.wantsFollowUp);
  }),
  check: (_steps, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'states',
      LAWS.states,
      seen(observations, 'states'),
      expected.states,
    ) ??
    differs(
      'pending',
      LAWS.pending,
      seen(observations, 'pending'),
      expected.pending,
    ) ??
    differs('wants', LAWS.wants, seen(observations, 'wants'), expected.wants) ??
    pass,
  calibrations: [
    {
      name: 'nothing happens to the chat',
      law: LAWS.states,
      history: { enumerated: 1 },
      corrupt: saying('states', [BEGUN]),
    },
    {
      name: 'its message is handed to a run that does not work it',
      law: LAWS.pending,
      history: { enumerated: 0 },
      corrupt: saying('pending', [[0], []]),
    },
    {
      name: 'its message waits and no run is wanted',
      law: LAWS.wants,
      history: { enumerated: 0 },
      corrupt: saying('wants', false),
    },
  ],
});
