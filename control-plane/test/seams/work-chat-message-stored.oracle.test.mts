// Which stored messages of an agent chat are read back, by who may have written each kind of them.
//
//   a message by a person                   // → read
//   a message by a run                      // → refused
//   a proposal by a run, with its proposal  // → read
//   an event by anyone                      // → refused
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import {
  CHAT_MESSAGE_KINDS,
  ChatMessage,
  type ChatMessageKind,
} from '@work/domain/entities/chat-message.entity';
import { TaskProposal } from '@work/domain/entities/task-proposal.entity';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatPullRequest } from '@work/domain/value-objects/chat-pull-request.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { ProposalPosition } from '@work/domain/value-objects/proposal-position.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';

import { noting, saying, seen } from './histories';

const NOW = new Date(Date.UTC(2026, 8, 29, 12));
const LATER = new Date(Date.UTC(2026, 8, 29, 13));
const HERE = 1;
const BOTH = [false, true] as const;
const PROPOSALS = ['none', 'of this message', 'of another message'] as const;
const TAKEN = ['no', 'by nobody', 'by a run', 'by a run, never'] as const;
const NEXT = ['is taken', 'is given back', 'changes its proposal'] as const;

interface History {
  readonly kind: ChatMessageKind;
  readonly person: boolean;
  readonly run: boolean;
  readonly proposal: (typeof PROPOSALS)[number];
  readonly pullRequest: boolean;
  readonly taken: (typeof TAKEN)[number];
  readonly next: (typeof NEXT)[number];
}

const HISTORIES: readonly History[] = CHAT_MESSAGE_KINDS.flatMap((kind) =>
  BOTH.flatMap((person) =>
    BOTH.flatMap((run) =>
      PROPOSALS.flatMap((proposal) =>
        BOTH.flatMap((pullRequest) =>
          TAKEN.flatMap((taken) =>
            NEXT.map((next) => ({
              kind,
              person,
              run,
              proposal,
              pullRequest,
              taken,
              next,
            })),
          ),
        ),
      ),
    ),
  ),
);

const proposalAt = (position: number): TaskProposal =>
  TaskProposal.open({
    position: ProposalPosition.of(position),
    placement: ProposalPlacement.of({
      lineId: LineId.of('line_1'),
      stationId: StationId.of('build'),
    }),
    title: TaskTitle.of('Back off'),
    description: null,
    base: null,
  });

const readFrom = (history: History): ChatMessage =>
  ChatMessage.rehydrate({
    position: MessagePosition.of(HERE),
    kind: history.kind,
    body: ChatMessageBody.of('Split it.'),
    at: NOW,
    author: history.person ? UserId.of('user_ada') : null,
    runId: history.run ? RunId.of('run_1') : null,
    attachments: [],
    traces: [],
    proposal:
      history.proposal === 'none'
        ? null
        : proposalAt(history.proposal === 'of this message' ? HERE : HERE + 1),
    pullRequest: history.pullRequest
      ? ChatPullRequest.of({
          task: TaskId.of('task_1'),
          url: PullRequestUrl.of('https://github.com/acme/api/pull/1'),
        })
      : null,
    acknowledgedAt:
      history.taken === 'by nobody' || history.taken === 'by a run'
        ? NOW
        : null,
    acknowledgedBy: history.taken.startsWith('by a run')
      ? RunId.of('run_1')
      : null,
  });

const stepped = (message: ChatMessage, next: History['next']): ChatMessage => {
  switch (next) {
    case 'is taken':
      return message.acknowledge(RunId.of('run_2'), LATER);
    case 'is given back':
      return message.unacknowledge();
    case 'changes its proposal':
      return message.withProposal(proposalAt(HERE).accept(LATER));
  }
};

interface Stated {
  readonly waits: boolean;
  readonly takenBy: string | null;
  readonly takenAt: string | null;
  readonly proposal: string | null;
  readonly proposedInRun1: boolean;
  readonly proposedInRun2: boolean;
}

const statedBy = (message: ChatMessage): Stated => ({
  waits: message.unacknowledged,
  takenBy: message.acknowledgedBy?.value ?? null,
  takenAt: message.acknowledgedAt?.toISOString() ?? null,
  proposal: message.proposal?.state ?? null,
  proposedInRun1: message.proposedIn(RunId.of('run_1')),
  proposedInRun2: message.proposedIn(RunId.of('run_2')),
});

const orRefused = (read: () => ChatMessage): Stated | 'refused' => {
  try {
    return statedBy(read());
  } catch (thrown) {
    if (thrown instanceof InconsistentStateError) {
      return 'refused';
    }
    throw thrown;
  }
};

interface Expected {
  readonly read: Stated | 'refused';
  readonly next: Stated | 'refused';
}

// Who writes each kind of message, what it carries, and whether it can wait for a run.
const WRITTEN: Record<
  ChatMessageKind,
  {
    readonly by: 'person' | 'run' | null;
    readonly carries: 'proposal' | 'pull request' | null;
    readonly waits: boolean;
  }
> = {
  message: { by: 'person', carries: null, waits: true },
  proposed: { by: 'run', carries: 'proposal', waits: false },
  opened: { by: 'run', carries: 'pull request', waits: false },
  happened: { by: null, carries: null, waits: true },
  failed: { by: 'run', carries: null, waits: false },
};

const LAWS = {
  read: 'a message is read only with the author and the payload of its kind',
  next: 'it is taken once, given back only where a run took it, and keeps to its own proposal',
} as const;

oracleProperty({
  id: 'work-chat-message-stored',
  law: {
    statement:
      'A stored message is read back only as its kind allows. A person, and no run, wrote a message; a run, and no person, wrote a proposal, a pull request or a failure; and neither wrote an event. A proposal carries the task that it proposes, made at its own place, and a pull request carries its address; no other kind carries these. One that names the run that took it says when. Only a message and an event wait for a run, while none has taken them. Only what a run took can be given back, and only a proposal can change, into one made at the same place.',
    authority:
      "chat-message.entity.spec.ts: 'is a message only when a person sent it', 'is not a run failure by', 'does not name the run that acknowledged it without the time', 'waits to be acknowledged again once unacknowledged' and 'cannot be unacknowledged when no run acknowledged it'; for the other kinds, the code's own.",
    limits:
      'Which of its problems a refused message names is not said. Attachments and traces are not looked at.',
  },
  owns: [
    'src/contexts/work/domain/entities/chat-message.entity.ts#ChatMessage.rehydrate',
    'src/contexts/work/domain/entities/chat-message.entity.ts#ChatMessage.unacknowledged',
    'src/contexts/work/domain/entities/chat-message.entity.ts#ChatMessage.proposedIn',
    'src/contexts/work/domain/entities/chat-message.entity.ts#ChatMessage.unacknowledge',
    'src/contexts/work/domain/entities/chat-message.entity.ts#ChatMessage.withProposal',
  ],
  histories: HISTORIES,
  label: (history) =>
    [
      `a message of kind ${history.kind}`,
      ...(history.person ? ['by a person'] : []),
      ...(history.run ? ['by a run'] : []),
      `proposal: ${history.proposal}`,
      ...(history.pullRequest ? ['with a pull request'] : []),
      `taken: ${history.taken}`,
      `then it ${history.next}`,
    ].join('; '),
  model: (history): Expected => {
    const { by, carries, waits } = WRITTEN[history.kind];
    const proposes = carries === 'proposal';
    const allowed =
      history.person === (by === 'person') &&
      history.run === (by === 'run') &&
      history.proposal === (proposes ? 'of this message' : 'none') &&
      history.pullRequest === (carries === 'pull request') &&
      history.taken !== 'by a run, never';

    if (!allowed) {
      return { read: 'refused', next: 'refused' };
    }
    const read: Stated = {
      waits: waits && history.taken === 'no',
      takenBy: history.taken === 'by a run' ? 'run_1' : null,
      takenAt: history.taken === 'no' ? null : NOW.toISOString(),
      proposal: proposes ? 'open' : null,
      proposedInRun1: proposes,
      proposedInRun2: false,
    };

    switch (history.next) {
      case 'is taken':
        return {
          read,
          next: read.waits
            ? {
                ...read,
                waits: false,
                takenBy: 'run_2',
                takenAt: LATER.toISOString(),
              }
            : read,
        };
      case 'is given back':
        return {
          read,
          next:
            read.takenBy === null
              ? 'refused'
              : { ...read, waits, takenBy: null, takenAt: null },
        };
      case 'changes its proposal':
        return {
          read,
          next: proposes ? { ...read, proposal: 'accepted' } : 'refused',
        };
    }
  },
  driver: noting<History>((history, observe) => {
    observe(
      'read',
      orRefused(() => readFrom(history)),
    );
    observe(
      'next',
      orRefused(() => stepped(readFrom(history), history.next)),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('read', LAWS.read, seen(observations, 'read'), expected.read) ??
    differs('next', LAWS.next, seen(observations, 'next'), expected.next) ??
    pass,
  calibrations: [
    {
      name: 'a message that nobody wrote is read',
      law: LAWS.read,
      history: { enumerated: 0 },
      corrupt: saying('read', {}),
    },
    {
      name: 'a message that nobody wrote is taken',
      law: LAWS.next,
      history: { enumerated: 0 },
      corrupt: saying('next', {}),
    },
  ],
});
