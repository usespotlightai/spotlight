// Several runs wait for one free runner. Whose turn is it?
//
//   a station run, then an agent's run for a question    // → the question, however far down its line the station is
//   a question, then a chat that a person wrote in    // → the person
//   a question, then a run that a person's tag on a task woke    // → the tag
//   a routine, then a station run    // → the station
//   the main chat is full: its session is summarized for a question that waits, and a station run waits too
//   // → the summary
import type { TeamAgent } from '@agents/application/ports/agents.port';
import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { WorkingCopyStoresPort } from '@runners/application/ports/working-copy-stores.port';
import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import { orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import { ClaimOrder } from '@runs/domain/services/claim-order';
import { RunPriority as QueuedPriority } from '@runs/domain/value-objects/run-priority.vo';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { TraceParentPort } from '@work/application/ports/trace-parent.port';
import { ChatToolExtensions } from '@work/application/services/chat-tool-extensions.service';
import { DispatchChat } from '@work/application/services/dispatch-chat.service';
import { namedAgentsOf } from '@work/application/services/named-agents.fake-spec';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { ChatRunAssigned } from '@work/domain/events/chat-run-assigned.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { orderAt } from '@work/domain/services/run-order';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import {
  ChatWakeUp,
  type WakeUpCause,
} from '@work/domain/value-objects/chat-wake-up.vo';
import { HarnessCatalogue } from '@work/domain/value-objects/harness-catalogue.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import {
  lineMapOf,
  routesOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { Resume } from '@work/domain/value-objects/resume.vo';
import { RunPriority } from '@work/domain/value-objects/run-priority.vo';
import { SessionSize } from '@work/domain/value-objects/session-size.vo';

import { noting, saying, seen, sequences } from './histories';

type Cause = WakeUpCause['kind'];

// What happens in the main chat of an agent before it gets its run: a person writes, or it wakes up for these causes.
type Happens =
  | 'a person writes'
  | readonly Cause[]
  | { readonly inTextFromOutside: readonly Cause[] };

type Waits =
  | {
      readonly chat: readonly Happens[];
      readonly session: 'small' | 'full' | 'quiet';
    }
  // So many steps from the backlog. Null: no route leads to it.
  | { readonly station: number | null }
  | 'a trial';

const inChat = (...chat: readonly Happens[]): Waits => ({
  chat,
  session: 'small',
});

const inFullChat = (...chat: readonly Happens[]): Waits => ({
  chat,
  session: 'full',
});

const WAITING = {
  'a person': inChat('a person writes'),
  'a person, in a full chat': inFullChat('a person writes'),
  'a person, after a question': inChat(['task-asked'], 'a person writes'),
  'a person, after a question in a full chat': inFullChat(
    ['task-asked'],
    'a person writes',
  ),
  'a question': inChat(['task-asked']),
  'a question, in a full chat': inFullChat(['task-asked']),
  'a question that came with a routine': inChat(['routine', 'task-asked']),
  'a question behind a routine, in a full chat': inFullChat(
    ['routine'],
    ['task-asked'],
  ),
  'a tag': inChat(['task-tagged']),
  'a tag, in a full chat': inFullChat(['task-tagged']),
  'a tag that came with a question': inChat(['task-asked', 'task-tagged']),
  'a tag behind a question, in a full chat': inFullChat(
    ['task-asked'],
    ['task-tagged'],
  ),
  'a tag behind a routine, in a full chat': inFullChat(
    ['routine'],
    ['task-tagged'],
  ),
  'the first station': { station: 1 },
  'the second station': { station: 2 },
  'a station far down its line': { station: 700 },
  'a station further than that': { station: 1_200 },
  'a station that no route leads to': { station: null },
  'a routine': inChat(['routine']),
  'a routine, in a full chat': inFullChat(['routine']),
  'a follow-up': inChat(['follow-up']),
  'an ended task': inChat(['task-ended']),
  'an agent that goes on': inChat(['resumed']),
  'a look back at tasks of the team': inChat(['team-task-ended']),
  'a tag in text from outside': inChat({ inTextFromOutside: ['task-tagged'] }),
  'a tag in text from outside, in a full chat': inFullChat({
    inTextFromOutside: ['task-tagged'],
  }),
  'a chat that was quiet for long': { chat: [], session: 'quiet' },
  'a trial': 'a trial',
} as const satisfies Record<string, Waits>;

type Waiting = keyof typeof WAITING;

const EVERYONE = Object.keys(WAITING).filter(
  (each): each is Waiting => each in WAITING,
);

// One of each rank, for three that wait at once.
const FEW: readonly Waiting[] = [
  'a person',
  'a tag',
  'a question',
  'a question, in a full chat',
  'the first station',
  'a station further than that',
  'a routine',
  'a trial',
];

// ---- What must happen ----

const isFor = (waits: Waits, happens: (each: Happens) => boolean): boolean =>
  typeof waits === 'object' && 'chat' in waits && waits.chat.some(happens);

// Only by what the team said: text from outside moves nothing ahead.
const wokenFor =
  (cause: Cause) =>
  (each: Happens): boolean =>
    Array.isArray(each) && each.includes(cause);

const RANKS = [
  'people',
  'questions',
  'stations',
  'what nobody waits for',
  'trials',
] as const;

const rankOf = (name: Waiting): (typeof RANKS)[number] => {
  const waits: Waits = WAITING[name];

  if (waits === 'a trial') {
    return 'trials';
  }
  if (
    isFor(waits, (each) => each === 'a person writes') ||
    isFor(waits, wokenFor('task-tagged'))
  ) {
    return 'people';
  }
  if (isFor(waits, wokenFor('task-asked'))) {
    return 'questions';
  }

  return 'station' in waits && waits.station !== null
    ? 'stations'
    : 'what nobody waits for';
};

// So far that the line does not say who is nearer its end.
const FAR = 499;

const stepsOf = (name: Waiting): number => {
  const waits: Waits = WAITING[name];

  return typeof waits === 'object' && 'station' in waits
    ? Math.min(waits.station ?? 0, FAR)
    : 0;
};

// In the order in which they were asked for.
const mustGo = (asked: readonly Waiting[]): readonly string[] =>
  RANKS.flatMap((rank) => {
    const ofRank = asked
      .map((name, at) => ({ name, at }))
      .filter(({ name }) => rankOf(name) === rank);
    const steps = [...new Set(ofRank.map(({ name }) => stepsOf(name)))].sort(
      (a, b) => b - a,
    );

    return steps.flatMap((each) =>
      ofRank
        .filter(({ name }) => stepsOf(name) === each)
        .map(({ name, at }) => `${name}, asked as ${at + 1}`),
    );
  });

// ---- What happens ----

const NOW = new Date('2026-12-29T09:00:00.000Z');

const HOUR = 3_600_000;

const CLAUDE = HarnessId.of('claude-code');

const WORKSPACE = WorkspaceId.of('ws_1');

const TEAM = TeamId.of('team_1');

const JUNO: TeamAgent = {
  id: AgentId.of('agent_juno'),
  workspaceId: WORKSPACE,
  teamId: TEAM,
  key: 'juno',
  name: 'Juno',
  role: null,
  prompt: null,
  harness: CLAUDE,
  model: null,
  effort: null,
  repositories: [],
  tools: [],
  taskPolicy: { lineIds: [], file: 'propose', maxOpen: 1 },
  paused: false,
  standing: 'active',
  managedBy: 'app',
};

const dispatch = new DispatchChat(
  { generate: () => 'run_now' },
  partial<HarnessLaunchPort>({
    commandFor: () => ({ executable: 'claude-agent-acp', args: [] }),
  }),
  partial<TraceParentPort>({ forChat: () => '00-trace-span-01' }),
  partial<TeamDirectoryPort>({ find: async () => null }),
  partial<LineMapsPort>({ ofTeam: async () => [] }),
  partial<WorkingCopyStoresPort>({
    ofWorkspace: async () => WorkingCopyRequirement.spotlight(),
  }),
  { now: () => NOW, sleep: async () => {} },
  {
    forBriefing: async () => ({ briefed: [], omitted: [], folder: null }),
  },
  { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
  { inSavepoint: (work) => work() },
  new ChatToolExtensions(partial<ChatRepository>({ find: async () => null })),
  namedAgentsOf({ agents: [JUNO] }),
);

const SIZES = {
  small: SessionSize.of(20_000, 200_000),
  full: SessionSize.of(190_000, 200_000),
  quiet: SessionSize.of(155_000, 1_000_000),
} as const;

// The agent said something in it before, two hours ago when it was quiet.
const mainChat = (session: keyof typeof SIZES): Chat => {
  const first = RunId.of('run_first');
  const endedAt = new Date(
    NOW.getTime() - (session === 'quiet' ? 2 * HOUR : 60_000),
  );

  return Chat.openMain({
    workspaceId: WORKSPACE,
    teamId: TEAM,
    agent: JUNO.id,
    title: ChatTitle.of('Juno'),
    now: endedAt,
    newId: () => 'chat_1',
  })
    .assignRun(
      first,
      endedAt,
      ChatSetup.of({
        harness: CLAUDE,
        model: null,
        effort: null,
        repositories: [],
      }),
    )
    .runEnded(first, {
      session: HarnessSession.of('session_1'),
      claimedBy: null,
      lastWordsAt: null,
      endedAt,
    })
    .chat.recordSessionSize(first, SIZES[session]);
};

const chatPriority = async (
  chat: readonly Happens[],
  session: keyof typeof SIZES,
): Promise<number> => {
  const waiting = chat.reduce<Chat>(
    (so, happens, at) =>
      happens === 'a person writes'
        ? so.addMessage({
            by: UserId.of('user_ann'),
            body: ChatMessageBody.of('How is it going?'),
            at: NOW,
          })
        : so.woken(
            ChatWakeUp.of({
              reference: `wake_${at}`,
              trust: 'inTextFromOutside' in happens ? 'external' : 'internal',
              causes: ('inTextFromOutside' in happens
                ? happens.inTextFromOutside
                : happens
              ).map((kind) => ({
                kind,
                subject: 'Retries',
                instruction: null,
                late: false,
                happened: null,
              })),
            }),
            NOW,
          ),
    mainChat(session),
  );

  waiting.pullEvents();

  const taken = await (session === 'quiet'
    ? dispatch.renewed(waiting)
    : dispatch.takenUp(waiting));

  if ((taken.purpose === 'summarizing') !== (session !== 'small')) {
    throw new Error('the session is summarized when it must not be, or not');
  }

  const assigned = taken
    .pullEvents()
    .find((each): each is ChatRunAssigned => each instanceof ChatRunAssigned);
  const ordered =
    assigned &&
    (await dispatch.ordered(taken, assigned.runId, assigned.acknowledged));

  if (!ordered) {
    throw new Error('the chat ordered no run');
  }

  return ordered.order.priority;
};

const stationNamed = (
  at: number,
  kind?: 'backlog' | 'completed',
  leadsOn = true,
) =>
  stationOf({
    id: StationId.of(`station_${at}`),
    key: StationKey.of(kind ?? `station-${at}`),
    name: StationName.of(kind ?? `Station ${at}`),
    position: at,
    kind,
    harness: kind ? null : CLAUDE,
    routes: routesOf({
      stations: leadsOn ? [StationId.of(`station_${at + 1}`)] : [],
    }),
  });

// A line in which that many steps lead from the backlog to the station.
const lineWith = (steps: number): LineMap => {
  const stations = Array.from({ length: steps + 1 }, (_, at) =>
    stationNamed(at, at === 0 ? 'backlog' : undefined),
  );

  return lineMapOf({
    id: LineId.of('line_1'),
    workspaceId: WORKSPACE,
    teamId: TEAM,
    key: LineKey.of('delivery'),
    name: LineName.of('Delivery'),
    stations: [
      ...stations,
      stationNamed(steps + 1, 'completed', false),
      stationNamed(steps + 2, undefined, false),
    ],
  });
};

const stationPriority = (steps: number | null): number => {
  const order = orderAt({
    at: {
      stationId: StationId.of(`station_${steps ?? 3}`),
      resume: Resume.of({}),
      checkouts: [],
      needsCheckout: false,
    },
    line: lineWith(steps ?? 1),
    harnesses: HarnessCatalogue.of([CLAUDE]),
    ready: [],
    profiles: [],
    boundSecrets: [],
    connectedToGitHub: true,
  });

  if (!order) {
    throw new Error('the station ordered no run');
  }

  return order.priority.value;
};

const priorityOf = async (name: Waiting): Promise<number> => {
  const waits: Waits = WAITING[name];

  if (waits === 'a trial') {
    return RunPriority.trial.value;
  }

  return 'station' in waits
    ? stationPriority(waits.station)
    : chatPriority(waits.chat, waits.session);
};

// Each is ordered once, as many histories ask for the same.
const priorities = new Map<Waiting, Promise<number>>();

const orderedOnce = (name: Waiting): Promise<number> => {
  const priority = priorities.get(name) ?? priorityOf(name);

  priorities.set(name, priority);

  return priority;
};

const goes = async (asked: readonly Waiting[]): Promise<readonly string[]> => {
  const waiting = await Promise.all(
    asked.map(async (name, at) =>
      Run.enqueue({
        id: RunId.of(`${name}, asked as ${at + 1}`),
        workspaceId: WORKSPACE,
        harness: CLAUDE,
        ...orderedFor.spec(),
        priority: QueuedPriority.of(await orderedOnce(name)),
        now: new Date(NOW.getTime() + at * 1_000),
        spec: RunSpec.of({
          command: { executable: 'sh', args: [] },
          briefing: 'Go.',
          handover: { options: [], noteLimit: 0 },
          resume: {},
        }),
      }),
    ),
  );

  return ClaimOrder.inOrder(
    { waiting: waiting.reverse(), leasedRequesters: [] },
    {
      runner: RunnerId.of('runner_1'),
      workspaceId: WORKSPACE,
      harnesses: [CLAUDE],
      offer: RunnerOffer.none(),
      claims: 'any',
      source: null,
    },
    new Date(NOW.getTime() + HOUR),
    [],
  ).map(({ id }) => id.value);
};

oracleProperty({
  id: 'work-who-goes-first',
  law: {
    statement:
      'Of the runs that wait for a runner, those that a person waits for go first, from a chat or a tag on a task, then those of an agent that a task asked a question, then those of stations, then those that nobody waits for, such as a routine, and trials last. How far down its line a station is only counts among stations: the one nearer the end goes first. Else the run that was asked for first goes first. A full chat is summarized first, and that run goes where the one that waits for it goes.',
    authority:
      'RunPriority: ‘A task is on hold until it is answered, so it goes before every station’, ‘Nobody waits for it’. WakeUpCause.isByPerson: ‘A person asked for it’. Chat.waitedForByAPerson: ‘A run that nobody waits for lets all other work go first.’ claim-order.spec.ts: ‘hands out the station nearest the end of the line first’.',
    limits:
      'Up to two of any kind, and three of the main ones, for one runner that takes all. A run keeps the place it was ordered with: a question that comes while a run that nobody waits for is queued in the same chat does not move that run forward. A station that no route leads to has no place in its line, so it counts as one that nobody waits for; that is the code’s own. Stations 499 steps from the backlog and more count alike. That only the words of a person of the team make a wake-up for a tag is not checked here, but in task.first-responder.spec.ts, task-questions.service.spec.ts and react-to-happenings.service.spec.ts.',
  },
  owns: [
    'src/contexts/work/domain/value-objects/run-priority.vo.ts#RunPriority.forChat',
    'src/contexts/work/domain/value-objects/run-priority.vo.ts#RunPriority.forTask',
    'src/contexts/work/application/services/dispatch-chat.service.ts#DispatchChat.ordered',
  ],
  histories: [
    ...sequences(EVERYONE, 2),
    ...sequences(FEW, 3).filter((asked) => asked.length === 3),
  ],
  label: (asked) => asked.join(', then ') || 'nothing waits',
  resolve: (asked: readonly Waiting[]) => asked,
  model: mustGo,
  driver: noting(async (asked, observe) => {
    observe('order', await goes(asked));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('order', 'who goes first', seen(observations, 'order'), expected) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'a station goes before a question',
      law: 'who goes first',
      history: { enumerated: 'the first station, then a question' },
      corrupt: saying('order', [
        'the first station, asked as 1',
        'a question, asked as 2',
      ]),
    },
    {
      name: 'a question goes before a tag',
      law: 'who goes first',
      history: { enumerated: 'a question, then a tag' },
      corrupt: saying('order', ['a question, asked as 1', 'a tag, asked as 2']),
    },
  ],
});
