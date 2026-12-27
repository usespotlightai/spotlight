import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
// The inbox item of a run's task proposals, from the proposals themselves to what a person sees.
//
//   the run proposes; proposes; a person closes the item; dismisses one           // → stays closed
//   the run proposes; a person closes the item; it proposes; they dismiss the first // → open again, asks 1
//   the run proposes; a person reads the item; it proposes                      // → unread again
//   the run proposes; a person closes the item; another run proposes              // → stays closed
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import {
  TaskProposalInbox,
  type TaskProposalsChanged,
} from '@work/application/events/handlers/task-proposal-inbox.handler';
import { InboxRequests } from '@work/application/services/inbox-requests.service';
import { InboxRequest } from '@work/domain/aggregates/inbox-request.aggregate';
import { TaskProposalSet } from '@work/domain/aggregates/task-proposal-set.aggregate';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { InboxRequestRepository } from '@work/domain/repositories/inbox-request.repository';
import type { TaskProposalSetRepository } from '@work/domain/repositories/task-proposal-set.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';

import { noting, saying, seen, sequences } from './histories';

const START = Date.UTC(2026, 10, 28, 10);
const TASK = TaskId.of('task_plan');
const WORKSPACE = WorkspaceId.of('ws_1');
const ADA = UserId.of('user_ada');
const RUN = RunId.of('run_1');
const OTHER_RUN = RunId.of('run_2');

const at = (minute: number): Date => new Date(START + minute * 60_000);

// When a proposal is made, in minutes from the change before. Each server that takes one has its own clock.
const MADE = {
  proposes: 1,
  'proposes in the moment of the change before': 0,
  'proposes, by a clock two minutes behind': -1,
  'proposes, by a clock two minutes ahead': 3,
} as const;

const STEPS = [
  'proposes',
  'proposes in the moment of the change before',
  'proposes, by a clock two minutes behind',
  'proposes, by a clock two minutes ahead',
  'another run proposes',
  'a person dismisses its oldest open one',
  'a person restores what they dismissed last',
  'a person reads the item',
  'a person closes the item',
] as const;

type Step = (typeof STEPS)[number];

// Every event of the set is about the proposals of one run, except that one was accepted.
const isProposalsChange = (event: DomainEvent): event is TaskProposalsChanged =>
  'runId' in event;

const isMade = (step: Step): step is keyof typeof MADE => step in MADE;

interface Proposal {
  readonly made: number;
  // The change that dismissed it.
  readonly dismissed: number | null;
}

interface Item {
  readonly openedAt: number;
  readonly closed: { readonly at: number; readonly byAPerson: boolean } | null;
  readonly asks: number;
  readonly readAt: number | null;
}

const shown = (item: Item | null) =>
  item && {
    open: item.closed === null,
    asks: item.asks,
    unread: item.closed === null && item.readAt === null,
  };

oracleProperty({
  id: 'work-task-proposal-items',
  law: {
    statement:
      'While a run has open proposals, its inbox item asks a person as many questions as there are, and it is closed once none is left. An item that a person closed opens again when the run has more open proposals than the item showed, or an open one that was made after they closed it, whatever order the proposals were stored in. What another run proposes changes nothing about it. Once none was left to ask, the next open proposal opens it. An item opens unread. One that is open and was read becomes unread again when a proposal is open that was made after that; a proposal that was dismissed and restored does not do that.',
    authority:
      "task-proposal-inbox.handler.spec.ts: 'asks a person about each open proposal of the run, without blocking it' and 'counts what is open now, not what was open when a late event was raised'. task-proposal-set.aggregate.spec.ts: 'knows when the run made its newest proposal that is still open' and 'goes by the time of the newest proposal, not by their order, as each server has its own clock'. inbox-request.aggregate.spec.ts: 'comes back after a person closed it for a question made since, even where it asks fewer' and 'becomes unread, while open, for whoever read it before the newest question was made'.",
    limits:
      'One task with two runs, one person, up to five changes a minute apart, each told before the next. No proposal is accepted or replaced. The proposals and the item are kept in memory. A proposal that another server stamped earlier than the close, though it came after, neither opens the item again nor makes it unread. One stamped ahead that comes on an open item nobody read makes it unread once after a read before that time, or opens it once after a close before that time. A server that is behind takes proposals here, but no reads or closes; work-inbox-request-lives has these.',
  },
  owns: [
    'src/contexts/work/application/events/handlers/task-proposal-inbox.handler.ts#TaskProposalInbox.on',
    'src/contexts/work/application/services/inbox-requests.service.ts#InboxRequests.askAgain',
    'src/contexts/work/application/services/inbox-requests.service.ts#InboxRequests.settle',
    'src/contexts/work/domain/aggregates/task-proposal-set.aggregate.ts#TaskProposalSet.newestOpenOf',
    'src/contexts/work/domain/aggregates/task-proposal-set.aggregate.ts#TaskProposalSet.openOf',
  ],
  histories: sequences(STEPS, 5),
  label: (steps) => steps.join('; ') || 'nothing happens',
  model: (steps) => {
    let proposals: readonly Proposal[] = [];
    let item = null as Item | null;

    for (const [index, step] of steps.entries()) {
      const minute = index + 1;

      if (step === 'another run proposes') {
        continue;
      }
      if (step === 'a person reads the item') {
        item =
          item && !item.closed && item.readAt === null
            ? { ...item, readAt: Math.max(minute, item.openedAt) }
            : item;
        continue;
      }
      if (step === 'a person closes the item') {
        item =
          item && !item.closed
            ? {
                ...item,
                closed: {
                  at: Math.max(minute, item.openedAt),
                  byAPerson: true,
                },
              }
            : item;
        continue;
      }
      const before = proposals;

      if (isMade(step)) {
        proposals = [
          ...proposals,
          { made: index + MADE[step], dismissed: null },
        ];
      } else if (step === 'a person dismisses its oldest open one') {
        const oldest = proposals.find((each) => each.dismissed === null);

        proposals = proposals.map((each) =>
          each === oldest ? { ...each, dismissed: minute } : each,
        );
      } else {
        const last = Math.max(...proposals.map((each) => each.dismissed ?? 0));

        proposals = proposals.map((each) =>
          each.dismissed === last ? { ...each, dismissed: null } : each,
        );
      }
      if (JSON.stringify(proposals) === JSON.stringify(before)) {
        continue;
      }
      const open = proposals.filter((each) => each.dismissed === null);
      const { closed = null, asks = 0, readAt = null } = item ?? {};
      const newerThan = (minutes: number): boolean =>
        open.some(({ made }) => made > minutes);

      if (open.length === 0) {
        item = item && {
          ...item,
          closed: {
            at: closed?.at ?? Math.max(minute, item.openedAt),
            byAPerson: false,
          },
        };
      } else if (
        !closed?.byAPerson ||
        open.length > asks ||
        newerThan(closed.at)
      ) {
        const newest = Math.max(...open.map(({ made }) => made));
        const opens = !item || closed !== null;
        const unreadAgain = readAt !== null && newerThan(readAt);

        item = {
          openedAt:
            !item || closed
              ? Math.max(minute, newest, closed?.at ?? 0)
              : unreadAgain
                ? newest
                : item.openedAt,
          asks: open.length,
          closed: null,
          readAt: opens || unreadAgain ? null : readAt,
        };
      }
    }

    return shown(item);
  },
  driver: noting<readonly Step[]>(async (steps, observe) => {
    let now = at(0);
    let set = TaskProposalSet.start({ taskId: TASK, workspaceId: WORKSPACE });
    const items = new Map<string, InboxRequest>();
    const dismissed: number[] = [];
    const transaction = {
      inTransaction: <T,>(work: () => Promise<T>): Promise<T> => work(),
    };
    const keep = async (item: InboxRequest): Promise<void> => {
      // Stored and read back, as the next change finds it.
      items.set(item.about.value, InboxRequest.rehydrate(item));
    };
    const inbox = new TaskProposalInbox(
      new InboxRequests(
        partial<InboxRequestRepository>({
          add: keep,
          save: keep,
          about: async (_taskId, _form, about) =>
            items.get(about.value) ?? null,
        }),
        partial<TaskRepository>({
          find: async () => partial<Task>({ id: TASK, workspaceId: WORKSPACE }),
        }),
        transaction,
        { generate: () => `request_${items.size + 1}` },
        { now: () => now, sleep: async () => {} },
      ),
      partial<TaskProposalSetRepository>({ findLocked: async () => set }),
      transaction,
    );
    const propose = (runId: RunId, made: Date): TaskProposalSet =>
      set.propose({
        by: { id: TASK, currentRunId: runId },
        runId,
        placement: ProposalPlacement.of({
          lineId: LineId.of('line_1'),
          stationId: StationId.of('station_1'),
        }),
        title: TaskTitle.of(`Step ${set.nextNumber}`),
        description: null,
        base: null,
        at: made,
      });
    const taken = (step: Step, index: number): TaskProposalSet => {
      if (isMade(step)) {
        return propose(RUN, at(index + MADE[step]));
      }
      if (step === 'another run proposes') {
        return propose(OTHER_RUN, now);
      }
      if (step === 'a person dismisses its oldest open one') {
        const oldest = set.proposals.find(
          ({ number, proposal }) =>
            proposal.isOpen && set.entryOf(number).runId.equals(RUN),
        );

        if (!oldest) {
          return set;
        }
        dismissed.push(oldest.number);

        return set.dismiss(oldest.number, now);
      }
      const last = dismissed.pop();

      return last === undefined ? set : set.restore(last);
    };

    for (const [index, step] of steps.entries()) {
      now = at(index + 1);
      if (
        step === 'a person reads the item' ||
        step === 'a person closes the item'
      ) {
        const item = items.get(RUN.value);

        if (item) {
          await keep(
            step === 'a person reads the item'
              ? item.readBy(ADA, now)
              : item.resolve(now, true),
          );
        }
        continue;
      }
      const changed = taken(step, index);

      if (changed === set) {
        continue;
      }
      set = changed;
      for (const event of set.pullEvents()) {
        if (isProposalsChange(event)) {
          await inbox.on(event);
        }
      }
    }
    const item = items.get(RUN.value);

    observe(
      'item',
      item
        ? {
            open: item.open,
            asks: item.asks.value,
            unread: item.unreadBy(ADA),
          }
        : null,
    );
  }),
  check: (_steps, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'item',
      'the item asks what the person has not closed',
      seen(observations, 'item'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'an item comes from nothing',
      law: 'the item asks what the person has not closed',
      history: { enumerated: 0 },
      corrupt: saying('item', { open: true, asks: 1, unread: true }),
    },
  ],
});
