// Which decisions of a task stay as its pull requests close without merging. Change review and Work each hear of a close
// on their own, so either can hear it first, late or twice.
//
//   api 7 closed, api 8 opened, api 7 closed again  // → its decisions stay, as api 8 is open
import type { WorkPort } from '@change-review/application/ports/work.port';
import { ApplyPullRequestClose } from '@change-review/application/services/apply-pull-request-close.service';
import { DecisionSet } from '@change-review/domain/aggregates/decision-set.aggregate';
import { Decision } from '@change-review/domain/entities/decision.entity';
import type { DecisionSetRepository } from '@change-review/domain/repositories/decision-set.repository';
import { DecisionId } from '@change-review/domain/value-objects/decision-id.vo';
import { DecisionSetId } from '@change-review/domain/value-objects/decision-set-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen, sequences } from './histories';

const NOW = new Date(Date.UTC(2026, 8, 21, 10));
const TASK = TaskId.of('task_1');
const RUN = RunId.of('run_1');
const WORKSPACE = WorkspaceId.of('ws_1');

const PULLS = {
  'api 7': { repository: 'api', number: 7 },
  'api 8': { repository: 'api', number: 8 },
  'docs 3': { repository: 'docs', number: 3 },
} as const;

type Pull = keyof typeof PULLS;

const PULL_NAMES = [
  'api 7',
  'api 8',
  'docs 3',
] as const satisfies readonly Pull[];

const urlOf = (pull: Pull): PullRequestUrl =>
  PullRequestUrl.of(
    `https://github.com/acme/${PULLS[pull].repository}/pull/${PULLS[pull].number}`,
  );

// The repositories each decision is on.
const DECISIONS = {
  'on api': ['api'],
  'on docs': ['docs'],
  'on both': ['api', 'docs'],
} as const;
const DECISION_NAMES = ['on api', 'on docs', 'on both'] as const;

const EVENTS = {
  'Work hears api 7 closed': { pull: 'api 7', what: 'closed for Work' },
  'api 7 closed': { pull: 'api 7', what: 'closed' },
  'api 8 opened': { pull: 'api 8', what: 'opened' },
  'Work hears api 8 closed': { pull: 'api 8', what: 'closed for Work' },
  'api 8 closed': { pull: 'api 8', what: 'closed' },
  'Work hears docs 3 closed': { pull: 'docs 3', what: 'closed for Work' },
  'docs 3 closed': { pull: 'docs 3', what: 'closed' },
} as const;

type Event = keyof typeof EVENTS;

const NAMES = [
  'Work hears api 7 closed',
  'api 7 closed',
  'api 8 opened',
  'Work hears api 8 closed',
  'api 8 closed',
  'Work hears docs 3 closed',
  'docs 3 closed',
] as const satisfies readonly Event[];

// Work opens a second pull request in a repository only once it knows that the first one closed.
const canHappen = (events: readonly Event[]): boolean => {
  const opened = events.indexOf('api 8 opened');
  const closing = events.findIndex(
    (each) => EVENTS[each].pull === 'api 8' && each !== 'api 8 opened',
  );

  return opened === -1
    ? closing === -1
    : events.slice(0, opened).includes('Work hears api 7 closed') &&
        (closing === -1 || closing > opened);
};

const openAfter = (events: readonly Event[]): readonly Pull[] =>
  PULL_NAMES.filter(
    (pull) =>
      (pull !== 'api 8' || events.includes('api 8 opened')) &&
      !events.some(
        (each) =>
          EVENTS[each].pull === pull && EVENTS[each].what === 'closed for Work',
      ),
  );

oracleProperty({
  id: 'change-review-decisions-on-close',
  law: {
    statement:
      'When a pull request closes without merging, the decisions of its task go once no other pull request of the task is open. Until then only those of its repository go, and of these a decision stays that is also on a repository with another open pull request.',
    authority:
      "apply-pull-request-close.service.spec.ts: 'deletes them when the last open pull request of the task closes unmerged' and 'drops only the decisions of the repository whose pull request closed unmerged first'. decision-set.aggregate.spec.ts: 'keeps a decision that is also on a repository still open' and 'is discarded once no repository still has an open pull request'. task.aggregate.spec.ts, for two in one repository: 'records the new one beside the one closed without merging, and edits it from then on'.",
    limits: 'Nothing merges, and no run records a decision meanwhile.',
  },
  owns: [
    'src/contexts/change-review/application/services/apply-pull-request-close.service.ts#ApplyPullRequestClose.closed',
    'src/contexts/change-review/domain/aggregates/decision-set.aggregate.ts#DecisionSet.closedUnmerged',
  ],
  histories: [...sequences(NAMES, 5), ...orders(NAMES)].filter(canHappen),
  label: (events) => events.join('; ') || 'nothing',
  resolve: (events) => events,
  model: (events) => {
    let kept: readonly (keyof typeof DECISIONS)[] | null = DECISION_NAMES;

    for (const [index, event] of events.entries()) {
      const { pull, what } = EVENTS[event];

      if (what !== 'closed' || kept === null) {
        continue;
      }

      const others = openAfter(events.slice(0, index)).filter(
        (each) => each !== pull,
      );
      const openIn = new Set<string>(
        others.map((each) => PULLS[each].repository),
      );

      kept =
        others.length === 0
          ? null
          : kept.filter(
              (each) =>
                !DECISIONS[each].some((on) => on === PULLS[pull].repository) ||
                DECISIONS[each].some((on) => openIn.has(on)),
            );
    }

    return kept;
  },
  driver: noting(async (events, observe) => {
    const stored: { set: DecisionSet | null } = {
      set: DecisionSet.open({
        id: DecisionSetId.of('set_1'),
        taskId: TASK,
        workspaceId: WORKSPACE,
      }).recordFromRun(
        RUN,
        DECISION_NAMES.map((name) =>
          Decision.of(DecisionId.of(name), RUN, {
            kind: 'limitation',
            title: name,
            why: 'Backoff is not in the client yet.',
            alternatives: [],
            paths: DECISIONS[name].map((each) => `${each}/src/uploads.ts`),
          }),
        ),
      ),
    };
    let heard: readonly Event[] = [];
    const service = new ApplyPullRequestClose(
      partial<WorkPort>({
        taskWithPullRequest: async () => ({
          id: TASK,
          workspaceId: WORKSPACE,
          teamId: null,
          pullRequests: PULL_NAMES.map(urlOf),
          openPullRequests: openAfter(heard).map(urlOf),
          reviewedPullRequest: null,
          reviewing: false,
          currentRunId: null,
        }),
      }),
      partial<DecisionSetRepository>({
        forTask: async () => stored.set,
        save: async (set: DecisionSet) => {
          stored.set = set;
        },
        remove: async () => {
          stored.set = null;
        },
      }),
      { inTransaction: (work) => work() },
      { now: () => NOW, sleep: async () => undefined },
    );

    for (const event of events) {
      const { pull, what } = EVENTS[event];

      if (what === 'closed') {
        await service.closed({
          workspaceId: WORKSPACE,
          pullRequest: urlOf(pull),
          repository: Repository.of(`acme/${PULLS[pull].repository}`),
          merge: null,
          closedAt: NOW,
        });
      }
      heard = [...heard, event];
    }

    observe(
      'decisions',
      stored.set?.decisions.map((each) => each.title) ?? null,
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'decisions',
      'kept while another pull request is open',
      seen(observations, 'decisions'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is told',
      law: 'kept while another pull request is open',
      history: { enumerated: 1 },
      corrupt: saying('decisions', 'nothing'),
    },
  ],
});
