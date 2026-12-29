// Where a task goes when its pull requests close, with a merge or without one, while its run works. GitHub tells each
// close twice: as a happening that its line reacts to, and as the close itself, in any order.
//
//   api closes, docs opens, the run asks  // → the task stays with its person, docs is open
//   api closes, the run asks              // → the task moves to Backlog
//   api merges, docs closes last          // → the task goes where the line leads the close of docs
import { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { ReactionFor } from '@work/domain/services/reaction-for';
import { routeAfterRun } from '@work/domain/services/route-after-run';
import {
  lineMapOf,
  routesOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { OwnedPullRequest } from '@work/domain/value-objects/owned-pull-request.vo';
import { Reaction } from '@work/domain/value-objects/reaction.vo';
import { ResolvedHandover } from '@work/domain/value-objects/resolved-handover.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

import { noting, saying, seen, sequences } from './histories';

const START = Date.UTC(2026, 8, 29, 12);
const NOW = new Date(START);
const CLOSED = Happening.of('github.pull_request.closed-unmerged');
const MERGED = Happening.of('github.pull_request.merged');
const RUN = RunId.of('run_1');
const HERE = StationId.of('implementation');
const NEXT = StationId.of('code-review');

const stationAt = (
  key: string,
  position: number,
  kind: 'backlog' | 'work' | 'completed' = 'work',
) =>
  stationOf({
    id: StationId.of(key),
    key: StationKey.of(key),
    name: StationName.of(key),
    position,
    color: '#a3a8b0',
    harness: kind === 'work' ? HarnessId.of('dev') : undefined,
    kind,
    routes:
      key === 'implementation'
        ? routesOf({ stations: [NEXT], ends: true })
        : undefined,
  });

// A merge completes the task. Null: the line has no rule for a close without one.
const lineSendingClosesTo = (to: string | null): LineMap =>
  lineMapOf({
    id: LineId.of('line_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    key: LineKey.of('delivery'),
    name: LineName.of('Delivery'),
    stations: [
      stationAt('backlog', 0, 'backlog'),
      stationAt('implementation', 1),
      stationAt('code-review', 2),
      stationAt('completed', 3, 'completed'),
    ],
    reactions: [
      Reaction.of({
        happening: MERGED,
        from: null,
        to: StationId.of('completed'),
      }),
      ...(to !== null
        ? [Reaction.of({ happening: CLOSED, from: null, to: StationId.of(to) })]
        : []),
    ],
  });

const LINES = {
  backlog: lineSendingClosesTo('backlog'),
  completed: lineSendingClosesTo('completed'),
  implementation: lineSendingClosesTo('implementation'),
  nowhere: lineSendingClosesTo(null),
};

const LEADS_TO = [
  'backlog',
  'completed',
  'implementation',
  'nowhere',
] as const satisfies readonly (keyof typeof LINES)[];

const PULL_REQUESTS = ['api', 'docs'] as const;

type Name = (typeof PULL_REQUESTS)[number];

const urlOf = (name: Name): PullRequestUrl =>
  PullRequestUrl.of(`https://github.com/acme/${name}/pull/7`);

type Step =
  | { readonly kind: 'opens'; readonly name: Name }
  | {
      readonly kind: 'closes';
      readonly name: Name;
      readonly by: 'a person' | 'a bot';
      readonly first: 'happening' | 'close';
    }
  | {
      readonly kind: 'merges';
      readonly name: Name;
      readonly first: 'happening' | 'close';
    };

const STEPS: readonly Step[] = PULL_REQUESTS.flatMap((name): Step[] => [
  { kind: 'opens', name },
  ...(['a person', 'a bot'] as const).flatMap((by) =>
    (['happening', 'close'] as const).map((first): Step => ({
      kind: 'closes',
      name,
      by,
      first,
    })),
  ),
  ...(['happening', 'close'] as const).map((first): Step => ({
    kind: 'merges',
    name,
    first,
  })),
]);

// Api is open as the run starts. Only an open pull request closes or merges, and only one that is not open and did not merge opens.
const possible = (steps: readonly Step[]): boolean => {
  const open = new Set<Name>(['api']);
  const merged = new Set<Name>();

  return steps.every(({ kind, name }) => {
    if (open.has(name) === (kind === 'opens') || merged.has(name)) {
      return false;
    }
    if (kind === 'opens') {
      open.add(name);
    } else {
      open.delete(name);
    }
    if (kind === 'merges') {
      merged.add(name);
    }

    return true;
  });
};

const ENDINGS = ['passes on', 'asks', 'is done'] as const;

interface History {
  readonly leadsTo: keyof typeof LINES;
  readonly steps: readonly Step[];
  readonly ending: (typeof ENDINGS)[number];
}

const HISTORIES: readonly History[] = sequences(STEPS, 4)
  .filter(possible)
  .flatMap((steps) =>
    LEADS_TO.flatMap((leadsTo) =>
      ENDINGS.map((ending) => ({ leadsTo, steps, ending })),
    ),
  );

const HANDOVERS: Record<History['ending'], ResolvedHandover> = {
  'passes on': ResolvedHandover.pass(NEXT, TaskNoteBody.of('Look.')),
  asks: ResolvedHandover.review(TaskNoteBody.of('Which queue?')),
  'is done': ResolvedHandover.done(TaskNoteBody.of('Done.')),
};

const endedRun = (task: Task, line: LineMap, ending: History['ending']) => {
  const handover = HANDOVERS[ending];
  const routing = routeAfterRun(handover, line, task);
  const newNote = {
    line,
    body: handover.body,
    at: NOW,
    voice: Voice.station(RUN),
  };
  const rank = TaskRank.of('m');

  switch (routing.kind) {
    case 'advance':
      return task.passedOn(RUN, line, routing.to.id, rank, newNote);
    case 'deferredMove':
      return task.moveAsDeferred(RUN, line, routing.to.id, rank, {
        newNote,
        handover,
      });
    case 'finish':
      return task.finishHere(RUN, line, newNote);
    case 'ask':
    case 'detach':
      return task.askedAbout(newNote, RUN);
  }
};

oracleProperty({
  id: 'work-closes-during-a-run',
  law: {
    statement:
      'The close that settles the last pull request of a task decides. A merge that leaves none open completes the task at once, and its run lets go of it. A close without a merge that leaves none open does what the line says of it. Where that is Backlog, the task stays with its run, and moves to Backlog as the run ends without passing it on, if none is open then. Where that is Completed, the close of a person completes the task at once; the close of a bot does so only if a completion waited for it. Where the line keeps the task here, or has no rule, the task stays with its run, and a completion that waited is dropped. A close that leaves another open moves nothing: a completion waits for the last one, unless a pull request opens again or a later close leads elsewhere. What the run passes on wins, and a task that stays is finished there if the run is done.',
    authority:
      "reaction-for.spec.ts: 'waits to move the task until the run ends, before the close itself is recorded too', 'drops the move once the task has another pull request open, and takes it up when that one closes too', 'drops the move once the same pull request is open again', 'does not complete the task when a bot closes its pull request, and keeps a note', 'completes the task at once when a person closes its pull request' and 'drops a completion that waited when the last pull request closes unmerged during a run and the line leads that to %s'.",
    limits:
      'Two pull requests in two repositories, up to four openings and closes, each told before the next; work-moves-on-close has those that are told late. So it is not reached, as it takes five, that a completion which waited is dropped for good once a pull request opens again, and that bots then close them all. Spotlight knows of each opening before the run ends. The run does not fail, and no person holds the task. A person makes each merge. The notes that the task keeps are not checked. What arrives after the run ends is not checked. A person who moves the task between the two messages of a close clears the hold, and the happening then acts from the new station.',
  },
  owns: [
    'src/contexts/work/domain/services/reaction-for.ts#happened',
    'src/contexts/work/domain/services/deferred-moves.ts#moveDue',
    'src/contexts/work/domain/services/deferred-moves.ts#deferralIn',
    'src/contexts/work/domain/services/route-after-run.ts#routeAfterRun',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.moveAsDeferred',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.pullRequestReopened',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.releasedHeldMove',
  ],
  histories: HISTORIES,
  label: ({ leadsTo, steps, ending }) =>
    [
      `closes lead to ${leadsTo}`,
      ...steps.map((step) => {
        switch (step.kind) {
          case 'opens':
            return `${step.name} opens`;
          case 'merges':
            return `${step.name} merges, ${step.first} first`;
          case 'closes':
            return `${step.by} closes ${step.name}, ${step.first} first`;
        }
      }),
      `the run ${ending}`,
    ].join('; '),
  model: ({ leadsTo, steps, ending }) => {
    const open = new Set<Name>(['api']);
    const known = new Set<Name>(['api']);
    let toBacklog = false;
    let completionWaits = false;

    for (const step of steps) {
      if (step.kind === 'opens') {
        completionWaits &&= !known.has(step.name);
        known.add(step.name);
        open.add(step.name);
        continue;
      }
      open.delete(step.name);

      const completes =
        step.kind === 'merges' ||
        (leadsTo === 'completed' &&
          (step.by === 'a person' || completionWaits));

      if (completes && open.size === 0) {
        return { atRunEnd: 'completed', after: 'completed', finished: true };
      }
      completionWaits = completes;
      toBacklog = leadsTo === 'backlog' && step.kind === 'closes';
    }

    // As none is open and the task did not complete, the last one closed without a merge.
    const moves = toBacklog && open.size === 0;

    return {
      atRunEnd: 'implementation',
      after:
        ending === 'passes on'
          ? 'code-review'
          : moves
            ? 'backlog'
            : 'implementation',
      finished: ending === 'is done' && !moves,
    };
  },
  driver: noting(({ leadsTo, steps, ending }, observe) => {
    const line = LINES[leadsTo];
    const own = (task: Task, name: Name) =>
      Task.rehydrate({
        ...task,
        ownedPullRequests: [
          ...task.ownedPullRequests,
          OwnedPullRequest.of(urlOf(name), NOW),
        ],
      });
    let ids = 0;
    let task = own(
      Task.add({
        line,
        at: HERE,
        title: TaskTitle.of('Retry uploads'),
        rank: TaskRank.of('i'),
        now: NOW,
        newId: () => {
          ids += 1;

          return `task_${ids}`;
        },
      }).assignRun(RUN, line),
      'api',
    );

    for (const [index, step] of steps.entries()) {
      const url = urlOf(step.name);
      const at = new Date(START + (index + 1) * 60_000);

      if (step.kind === 'opens') {
        task = task.ownsPullRequest(url)
          ? task.pullRequestReopened(url, at)
          : own(task, step.name);
        continue;
      }

      const told = {
        close: () => {
          task = task.pullRequestClosed(
            url,
            at,
            { line, ranksAtHeldMove: [] },
            step.kind === 'merges',
          );
        },
        happening: () => {
          task =
            task.reactTo(
              ReactionFor.happened({
                task,
                line,
                payload: {
                  happening: step.kind === 'merges' ? MERGED : CLOSED,
                  summary: `${step.name} closed.`,
                  answers: false,
                  state: 'raised',
                  closedPullRequest: url,
                  closedUnmerged: step.kind === 'closes',
                  closedAt: at,
                  closedByBot: step.kind === 'closes' && step.by === 'a bot',
                },
                anchor: null,
              }),
              {
                at,
                voice: Voice.world(),
                fromOutside: false,
                attachments: [],
                ranksAtDestination: [],
                members: TeamMembers.of([]),
              },
            ) ?? task;
        },
      };

      told[step.first]();
      told[step.first === 'close' ? 'happening' : 'close']();
    }

    const atRunEnd = task.stationId.value;

    // A task that completed let its run go.
    if (task.hasCurrentRun(RUN)) {
      task = endedRun(task, line, ending);
    }
    observe('stations', {
      atRunEnd,
      after: task.stationId.value,
      finished: task.finished,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'stations',
      'the task goes where its open pull requests let it',
      seen(observations, 'stations'),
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
      name: 'the task leaves its open pull request behind',
      law: 'the task goes where its open pull requests let it',
      history: {
        enumerated: HISTORIES.findIndex(
          ({ leadsTo, steps, ending }) =>
            leadsTo === 'backlog' &&
            ending === 'asks' &&
            steps.length === 2 &&
            steps[0]?.kind === 'closes' &&
            steps[1]?.kind === 'opens',
        ),
      },
      corrupt: saying('stations', {
        atRunEnd: 'implementation',
        after: 'backlog',
        finished: false,
      }),
    },
    {
      name: 'the close of a bot completes the task',
      law: 'the task goes where its open pull requests let it',
      history: {
        enumerated: HISTORIES.findIndex(
          ({ leadsTo, steps }) =>
            leadsTo === 'completed' &&
            steps.length === 1 &&
            steps[0]?.kind === 'closes' &&
            steps[0].by === 'a bot',
        ),
      },
      corrupt: saying('stations', {
        atRunEnd: 'completed',
        after: 'completed',
        finished: true,
      }),
    },
    {
      name: 'the completion that waited wins over the last close',
      law: 'the task goes where its open pull requests let it',
      history: {
        enumerated: HISTORIES.findIndex(
          ({ leadsTo, steps }) =>
            leadsTo === 'nowhere' &&
            steps.length === 3 &&
            steps[0]?.kind === 'opens' &&
            steps[1]?.kind === 'merges' &&
            steps[2]?.kind === 'closes',
        ),
      },
      corrupt: saying('stations', {
        atRunEnd: 'completed',
        after: 'completed',
        finished: true,
      }),
    },
  ],
});
