import type {
  ChatMessageResponseDto,
  ChatResponseDto,
  ChatSummaryResponseDto,
  ChatTargetStationResponseDto,
  ChatTraceResponseDto,
  ProposalResponseDto,
} from '@/lib/api';
import { type ApprovalStatus } from '@/lib/approval-status';
import { t } from '@/lib/i18n';
import type { JournalledRun, JournalStep, RunJournal } from '@/lib/inbox';
import { stretchesOf } from '@/lib/journal-step';
import { nonEmpty } from '@/lib/non-empty';
import { fieldOf, isRecord } from '@/lib/record';
import { teamSectionPath } from '@/lib/team';

export type Chat = ChatResponseDto;

export type ChatSummary = ChatSummaryResponseDto;

export type ChatMessage = ChatMessageResponseDto;

export type Proposal = ProposalResponseDto;

export type ChatPullRequest = NonNullable<ChatMessage['pullRequest']>;

export type ChatTaskEnding = NonNullable<ChatMessage['taskEnding']>;

export type ChatApproval = NonNullable<ChatMessage['approval']>;

type ChatWakeUp = NonNullable<ChatMessage['wakeUp']>;

export type ChatSkippedLook = NonNullable<ChatMessage['skippedLook']>;

export type ChatRenewal = NonNullable<ChatMessage['renewal']>;

export type SharedTrace = ChatTraceResponseDto;

const isSharedTrace = (value: unknown): value is SharedTrace =>
  isRecord(value) &&
  typeof value.taskId === 'string' &&
  typeof value.title === 'string';

export const tracesHandedOver = (state: unknown): SharedTrace[] => {
  const traces = fieldOf(state, 'traces');

  return Array.isArray(traces) ? traces.filter(isSharedTrace) : [];
};

export type TargetStation = ChatTargetStationResponseDto;

const TARGET_STATION_FIELDS = [
  'lineId',
  'lineKey',
  'lineName',
  'stationId',
  'stationKey',
  'stationName',
] as const satisfies readonly (keyof TargetStation)[];

const isTargetStation = (value: unknown): value is TargetStation =>
  isRecord(value) &&
  TARGET_STATION_FIELDS.every((field) => typeof value[field] === 'string');

export const targetStationHandedOver = (
  state: unknown,
): TargetStation | null => {
  const targetStation = fieldOf(state, 'targetStation');

  return isTargetStation(targetStation)
    ? {
        lineId: targetStation.lineId,
        lineKey: targetStation.lineKey,
        lineName: targetStation.lineName,
        stationId: targetStation.stationId,
        stationKey: targetStation.stationKey,
        stationName: targetStation.stationName,
      }
    : null;
};

export const promptHandedOver = (state: unknown): string | null => {
  const prompt = fieldOf(state, 'prompt');

  return typeof prompt === 'string' && prompt.trim() !== '' ? prompt : null;
};

/** Whether another page opens a chat to ask about something it shows. */
export const handsSomethingOver = (state: unknown): boolean =>
  targetStationHandedOver(state) !== null ||
  promptHandedOver(state) !== null ||
  tracesHandedOver(state).length > 0;

/** A time that an agent looked at something by itself and had nothing to tell. */
export type QuietCheck = {
  readonly key: string;
  readonly at: string;
  readonly subject: string;
  // What it looked at, in its own words. Empty where it did not say.
  readonly said: string;
  readonly runId: string | null;
};

export type ChatMoment =
  | {
      readonly kind: 'message';
      readonly key: string;
      readonly at: string;
      readonly message: ChatMessage;
    }
  | {
      readonly kind: 'proposed';
      readonly key: string;
      readonly at: string;
      readonly message: ChatMessage;
      readonly proposal: Proposal;
    }
  | {
      readonly kind: 'opened';
      readonly key: string;
      readonly at: string;
      readonly message: ChatMessage;
      readonly pullRequest: ChatPullRequest;
    }
  | {
      readonly kind: 'failed';
      readonly key: string;
      readonly at: string;
      readonly runId: string | null;
      readonly reason: string;
    }
  | {
      readonly kind: 'task-ended';
      readonly key: string;
      readonly at: string;
      readonly ending: ChatTaskEnding;
    }
  | {
      readonly kind: 'answered';
      readonly key: string;
      readonly at: string;
      readonly runId: string;
      readonly text: string;
    }
  | {
      readonly kind: 'worked';
      readonly key: string;
      readonly at: string;
      readonly runId: string;
      readonly steps: readonly JournalStep[];
    }
  | {
      readonly kind: 'pending';
      readonly key: string;
      readonly at: string;
      readonly runId: string;
      readonly count: number;
      // Whether it answered something, beside its steps.
      readonly answers: boolean;
    }
  | {
      readonly kind: 'asked';
      readonly key: string;
      readonly at: string;
      readonly message: ChatMessage;
      readonly approval: ChatApproval;
    }
  | {
      readonly kind: 'woke';
      readonly key: string;
      readonly at: string;
      readonly subject: string;
      /** For how many things it woke up. */
      readonly count: number;
      /** Spotlight ended it, because it did not answer in time. */
      readonly tookTooLong: boolean;
    }
  | {
      readonly kind: 'checked';
      readonly key: string;
      readonly at: string;
      readonly checks: readonly QuietCheck[];
    }
  | {
      readonly kind: 'look-skipped';
      readonly key: string;
      readonly at: string;
      readonly look: ChatSkippedLook;
    }
  | {
      readonly kind: 'renewed';
      readonly key: string;
      readonly at: string;
      readonly message: ChatMessage;
      readonly renewal: ChatRenewal;
    };

export const CHAT_KEEPS_REPOSITORIES = t('common.chat.keepsRepositories');

export const chatPath = (
  slug: string,
  teamId: string,
  chatId: string,
): string => `${teamSectionPath(slug, teamId, 'agent')}/${chatId}`;

const QUEUED_AFTER_MESSAGE_MS = 1_000;

// Only the agent reads these: that it is new here, what a tool did, and what a person decided.
const NOT_SHOWN: ReadonlySet<ChatMessage['kind']> = new Set([
  'greeting',
  'noted',
  'decided',
]);

// The chat already says how a task ended.
const SAID_ELSEWHERE: ReadonlySet<string> = new Set(['task-ended', 'resumed']);

const wokenMoment = (
  { position, at, takenUpBy }: ChatMessage,
  { causes, quiet, tookTooLong }: ChatWakeUp,
): ChatMoment | null => {
  const key = `message:${position}`;

  if (quiet !== null && !tookTooLong) {
    const subject = causes.map((cause) => cause.subject).join(', ');

    return {
      kind: 'checked',
      key,
      at,
      checks: [{ key, at, subject, said: quiet, runId: takenUpBy }],
    };
  }

  const told = causes.filter((cause) => !SAID_ELSEWHERE.has(cause.kind));

  return told.length > 0
    ? {
        kind: 'woke',
        key,
        at,
        subject: told.map((cause) => cause.subject).join(', '),
        count: told.length,
        tookTooLong,
      }
    : null;
};

// A task that was reopened can be completed more than once.
const eachOnce = (
  tasks: ChatSkippedLook['tasks'],
): ChatSkippedLook['tasks'] => [
  ...new Map(tasks.map((task) => [task.id, task])).values(),
];

// Checks in a row are one line, and so are looks skipped for the same reason.
const withLinesJoined = (moments: readonly ChatMoment[]): ChatMoment[] => {
  const joined: ChatMoment[] = [];

  for (const moment of moments) {
    const last = joined.at(-1);

    if (last?.kind === 'checked' && moment.kind === 'checked') {
      joined.splice(-1, 1, {
        ...last,
        checks: last.checks.concat(moment.checks),
      });
    } else if (
      last?.kind === 'look-skipped' &&
      moment.kind === 'look-skipped' &&
      last.look.because === moment.look.because
    ) {
      joined.splice(-1, 1, {
        ...last,
        look: {
          ...last.look,
          tasks: eachOnce(last.look.tasks.concat(moment.look.tasks)),
        },
      });
    } else {
      joined.push(moment);
    }
  }

  return joined;
};

const momentOf = (message: ChatMessage): ChatMoment | null => {
  const key = `message:${message.position}`;
  const { at, approval, wakeUp, renewal, skippedLook } = message;

  if (NOT_SHOWN.has(message.kind)) {
    return null;
  }

  if (message.kind === 'failed') {
    return {
      kind: 'failed',
      key,
      at,
      runId: message.runId,
      reason: message.body,
    };
  }

  if (approval) {
    return { kind: 'asked', key, at, message, approval };
  }

  if (wakeUp) {
    return wokenMoment(message, wakeUp);
  }

  if (skippedLook) {
    return {
      kind: 'look-skipped',
      key,
      at,
      look: { ...skippedLook, tasks: eachOnce(skippedLook.tasks) },
    };
  }

  if (renewal) {
    return { kind: 'renewed', key, at, message, renewal };
  }

  if (message.taskEnding) {
    return {
      kind: 'task-ended',
      key,
      at: message.at,
      ending: message.taskEnding,
    };
  }

  return message.proposal
    ? {
        kind: 'proposed',
        key,
        at: message.at,
        message,
        proposal: message.proposal,
      }
    : message.pullRequest
      ? {
          kind: 'opened',
          key,
          at: message.at,
          message,
          pullRequest: message.pullRequest,
        }
      : { kind: 'message', key, at: message.at, message };
};

const later = (at: string, floor: string | null): string =>
  nonEmpty(floor) && Date.parse(floor) > Date.parse(at) ? floor : at;

// The clock of a sandbox can differ from the one of Spotlight, so what a run did is never before the run itself.
const starterOf = (
  journal: RunJournal,
  messages: readonly ChatMessage[],
  runs: readonly JournalledRun[],
): string | null => {
  const run = runs.find(({ runId }) => runId === journal.runId);
  if (run !== undefined) {
    return run.createdAt;
  }

  const first = journal.steps.at(0);
  if (first === undefined) {
    return null;
  }
  const queued = Date.parse(first.startedAt) + QUEUED_AFTER_MESSAGE_MS;

  return messages
    .filter(
      (message) =>
        (message.kind === 'message' || message.kind === 'happened') &&
        Date.parse(message.at) <= queued,
    )
    .reduce<string | null>(
      (found, message) =>
        nonEmpty(found) && Date.parse(found) >= Date.parse(message.at)
          ? found
          : message.at,
      null,
    );
};

const worked = (
  journal: RunJournal,
  messages: readonly ChatMessage[],
  runs: readonly JournalledRun[],
): ChatMoment[] => {
  const floor = starterOf(journal, messages, runs);
  const run = `${journal.runId}:${journal.attempt}`;

  return stretchesOf(journal.steps).map((stretch) =>
    stretch.kind === 'said'
      ? {
          kind: 'answered',
          key: `said:${run}:${stretch.at}`,
          at: later(stretch.step.startedAt, floor),
          runId: journal.runId,
          text: stretch.step.text,
        }
      : {
          kind: 'worked',
          key: `worked:${run}:${stretch.at}`,
          at: later(stretch.steps[0].startedAt, floor),
          runId: journal.runId,
          steps: stretch.steps,
        },
  );
};

const pendingOf = (
  runs: readonly JournalledRun[],
  journals: readonly RunJournal[],
): ChatMoment[] =>
  runs
    .filter(
      (run) =>
        run.stepCount + run.messageCount > 0 &&
        !journals.some((journal) => journal.runId === run.runId),
    )
    .map((run) => ({
      kind: 'pending',
      key: `pending:${run.runId}`,
      at: run.createdAt,
      runId: run.runId,
      count: run.stepCount,
      answers: run.messageCount > 0,
    }));

/** Whether what an agent does now shows in a chat: writing a summary does not, unless somebody waits for it. */
export const answersSomeone = ({ messages, runPurpose }: Chat): boolean =>
  runPurpose !== 'summarizing' ||
  messages.some(
    (message) => message.kind === 'message' && message.takenUpBy === null,
  );

/** The runs whose work a chat does not show: what an agent does for itself. */
export const hiddenRunsOf = ({
  messages,
  runId,
  runPurpose,
}: Chat): ReadonlySet<string> =>
  new Set(
    [
      runPurpose === 'summarizing' ? runId : null,
      ...messages.map((message) => {
        if (message.renewal) {
          return message.runId;
        }

        return message.wakeUp && message.wakeUp.quiet !== null
          ? message.takenUpBy
          : null;
      }),
    ].filter(nonEmpty),
  );

export const momentsOf = (
  messages: readonly ChatMessage[],
  journals: readonly RunJournal[],
  runs: readonly JournalledRun[],
  // The run in progress, whose journal comes by itself.
  running: string | null = null,
): ChatMoment[] =>
  withLinesJoined(
    [
      ...messages.flatMap((message) => momentOf(message) ?? []),
      ...journals.flatMap((journal) => worked(journal, messages, runs)),
      ...pendingOf(
        runs.filter((run) => run.runId !== running),
        journals,
      ),
    ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
  );

/** A moment that a person decides on. */
export type DecisionMoment = Extract<
  ChatMoment,
  { readonly kind: 'proposed' | 'opened' | 'asked' }
>;

export type ChatTurn = {
  readonly message: ChatMessage | null;
  readonly moments: readonly ChatMoment[];
};

export const turnsOf = (moments: readonly ChatMoment[]): ChatTurn[] => {
  const cut: { message: ChatMessage | null; moments: ChatMoment[] }[] = [
    { message: null, moments: [] },
  ];

  for (const moment of moments) {
    if (moment.kind === 'message') {
      cut.push({ message: moment.message, moments: [] });
    } else {
      cut[cut.length - 1]?.moments.push(moment);
    }
  }

  return cut
    .filter((turn) => turn.message !== null || turn.moments.length > 0)
    .map((turn) => ({
      message: turn.message,
      moments: [
        ...turn.moments.filter((moment) => moment.kind !== 'opened'),
        ...turn.moments.filter((moment) => moment.kind === 'opened'),
      ],
    }));
};

export const runsOfTurn = (turn: ChatTurn | undefined): string[] =>
  nonEmpty(turn?.message?.takenUpBy) ? [turn.message.takenUpBy] : [];

const PROPOSAL_STATUSES: Record<Proposal['state'], ApprovalStatus> = {
  open: 'pending',
  accepted: 'working',
  created: 'approved',
  dismissed: 'dismissed',
  replaced: 'dismissed',
};

const STILL_OPEN: ReadonlySet<Proposal['state']> = new Set([
  'open',
  'accepted',
]);

export const stillOpen = (proposal: Proposal): boolean =>
  STILL_OPEN.has(proposal.state);

export const proposalStatusOf = (proposal: Proposal): ApprovalStatus =>
  PROPOSAL_STATUSES[proposal.state];

const PROPOSAL_TITLES: Record<Proposal['state'], string> = {
  open: t('common.chat.proposalTitle.open'),
  accepted: t('common.chat.proposalTitle.accepted'),
  created: t('common.chat.proposalTitle.created'),
  dismissed: t('common.chat.proposalTitle.dismissed'),
  replaced: t('common.chat.proposalTitle.replaced'),
};

export const proposalTitleOf = (
  proposal: Proposal,
  replacement: string | null = null,
): string =>
  proposal.state === 'replaced' && replacement !== null
    ? t('common.chat.proposalReplacedBy', { replacement })
    : PROPOSAL_TITLES[proposal.state];

export const replacementIn = (
  messages: readonly ChatMessage[],
  proposal: Proposal,
): string | null =>
  messages.find((each) => each.position === proposal.replacedBy)?.proposal
    ?.title ?? null;

export const proposalsWaitedFor = (
  messages: readonly ChatMessage[],
  proposal: Proposal,
): string[] => [
  ...proposal.blockedBy.flatMap((position) => {
    const earlier = messages.find((each) => each.position === position);

    return earlier?.proposal ? [earlier.proposal.title] : [];
  }),
  ...proposal.blockedByTasks.map((each) => each.title),
];

const PULL_REQUEST_STATUSES: Record<ChatPullRequest['state'], ApprovalStatus> =
  {
    held: 'pending',
    line: 'working',
    completed: 'approved',
    gone: 'dismissed',
  };

export const pullRequestStatusOf = (
  state: ChatPullRequest['state'],
): ApprovalStatus => PULL_REQUEST_STATUSES[state];

const PULL_REQUEST_TITLES: Record<ChatPullRequest['state'], string> = {
  held: t('common.chat.pullRequestTitle.held'),
  line: t('common.chat.pullRequestTitle.line'),
  completed: t('common.chat.pullRequestTitle.completed'),
  gone: t('common.chat.pullRequestTitle.gone'),
};

export const pullRequestTitleOf = (pullRequest: ChatPullRequest): string =>
  PULL_REQUEST_TITLES[pullRequest.state];

export const pullRequestNameOf = (url: string): string => {
  const found = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(url);

  return found ? `${found[1]}#${found[2]}` : url;
};

export const proposalText = (proposal: Proposal): string =>
  nonEmpty(proposal.description)
    ? `${proposal.title}\n\n${proposal.description}`
    : proposal.title;

export type SentMessage = Pick<ChatMessage, 'body' | 'author' | 'attachments'>;

export const sentTo = (chat: Chat, sent: SentMessage, at: string): Chat => ({
  ...chat,
  progress: chat.progress ?? 'queued',
  messages: [
    ...chat.messages,
    {
      ...sent,
      position: (chat.messages.at(-1)?.position ?? -1) + 1,
      kind: 'message',
      at,
      runId: null,
      takenUpBy: null,
      traces: [],
      proposal: null,
      pullRequest: null,
      taskEnding: null,
      wakeUp: null,
      renewal: null,
      skippedLook: null,
      approval: null,
      waitsFor: null,
    },
  ],
});

type MessageOnItsWay = {
  readonly shown: SentMessage;
  readonly after: number;
  readonly sentAt: number;
};

export const withMessagesOnTheirWay = (
  chat: Chat,
  onTheirWay: readonly MessageOnItsWay[],
): Chat => {
  const matched = new Set<number>();
  const arrived = ({ shown, after }: MessageOnItsWay) => {
    const body = shown.body.trim();
    const files = new Set(shown.attachments.map((each) => each.id));
    const found = chat.messages.find(
      (each) =>
        each.kind === 'message' &&
        each.position > after &&
        !matched.has(each.position) &&
        each.author?.id === shown.author?.id &&
        // The server writes a body for a message that has only files.
        (body === '' || each.body === body) &&
        each.attachments.length === files.size &&
        each.attachments.every(({ id }) => files.has(id)),
    );

    if (found) {
      matched.add(found.position);
    }

    return found !== undefined;
  };

  return onTheirWay
    .filter((each) => !arrived(each))
    .reduce(
      (shownChat, { shown, sentAt }) =>
        sentTo(shownChat, shown, new Date(sentAt).toISOString()),
      chat,
    );
};

export const decidedIn = (
  chat: Chat,
  position: number,
  state: Proposal['state'],
): Chat => ({
  ...chat,
  messages: chat.messages.map((message) =>
    message.position === position && message.proposal
      ? { ...message, proposal: { ...message.proposal, state } }
      : message,
  ),
});

type PhaseClock = { readonly key: string; readonly since: number | null };

export type AgentPhase =
  | ({ readonly kind: 'preparing' } & PhaseClock)
  | ({ readonly kind: 'step'; readonly step: JournalStep } & PhaseClock)
  | ({ readonly kind: 'working' } & PhaseClock);

const startOf = (step: JournalStep): number => Date.parse(step.startedAt);

export const phaseOf = (
  journals: readonly RunJournal[],
  runId: string | null,
): AgentPhase => {
  const journal = journals.findLast((each) => each.runId === runId);
  const steps = journal?.steps ?? [];
  const started = journal?.marks.startedAt ?? steps[0]?.startedAt;
  const preparing = !steps.some((step) => step.kind !== 'hook');
  const running = steps.findLast(
    (step) =>
      step.kind !== 'message' &&
      (step.status === 'running' || step.status === 'pending'),
  );
  if (running) {
    return {
      kind: 'step',
      step: running,
      key: `${runId}:step:${running.startedAt}:${running.text}`,
      since: preparing && started ? Date.parse(started) : startOf(running),
    };
  }
  if (preparing) {
    return {
      kind: 'preparing',
      key: `${runId}:preparing`,
      since: started ? Date.parse(started) : null,
    };
  }
  const last = steps.at(-1);

  return {
    kind: 'working',
    key: `${runId}:working:${steps.length}`,
    since: last ? startOf(last) + last.ms : null,
  };
};
