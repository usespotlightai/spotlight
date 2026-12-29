// When a send-back is no fault of the run: the base branch took other work under what the run had pushed.
//
//   the base moved under the head that the run pushed        // → the base’s
//   it moved under a head that another run pushed            // → the run’s
//   it moved in one of two repositories                      // → the base’s
//   GitHub refuses one of the two repositories               // → not known yet: read again later
//   GitHub no longer has the pull request in one of them     // → the other decides
import type { CorrectedAt } from '@maintenance/application/ports/pushes-on-base.port';
import type {
  ProducingRun,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import { BaseMovedCauses } from '@maintenance/application/services/base-moved-causes.service';
import type { RepositoryPushes } from '@maintenance/domain/services/outside-cause';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- The run, and what GitHub says of each repository ----

const ANSWERS = [
  'the base moved under the head',
  'the base did not move under the head',
  'the base moved under the head of another run',
  'its activity does not reach the push',
  'it refuses the repository',
  'it no longer has the pull request',
] as const;

type Answer = (typeof ANSWERS)[number];

const WORK = [
  'two pull requests',
  'a branch without a pull request',
  'a branch pushed to no repository',
  'no branch',
] as const;

interface History {
  readonly work: (typeof WORK)[number];
  readonly run: 'pushed the head' | 'left the head as it was' | 'is gone';
  readonly by: 'a review on GitHub' | 'a person in Spotlight';
  readonly answers: readonly [Answer, Answer];
}

const HISTORIES: readonly History[] = WORK.flatMap((work) =>
  (['pushed the head', 'left the head as it was', 'is gone'] as const).flatMap(
    (run) =>
      (['a review on GitHub', 'a person in Spotlight'] as const).flatMap((by) =>
        ANSWERS.flatMap((one) =>
          ANSWERS.map((other) => ({ work, run, by, answers: [one, other] })),
        ),
      ),
  ),
);

const PULL_REQUESTS = [
  'https://github.com/acme/api/pull/7',
  'https://github.com/acme/web/pull/7',
] as const;

// ---- The model ----

interface Expected {
  readonly says: 'the base’s' | 'the run’s' | 'not known yet' | 'refused';
  readonly read: number;
  readonly refused: number;
  // What GitHub is asked, null when it is not asked.
  readonly asked: {
    // The pull requests, or the branch.
    readonly about: readonly string[];
    readonly heads: number;
    // On the clock of GitHub, or in minutes after the run was ordered.
    readonly when: 'on GitHub' | number | null;
  } | null;
}

const expectedOf = ({ work, run, by, answers }: History): Expected => {
  if (work === 'no branch' || work === 'a branch pushed to no repository') {
    return { says: 'the run’s', read: 0, refused: 0, asked: null };
  }

  const pushed = run === 'pushed the head';
  const has = (answer: Answer): boolean => answers.includes(answer);
  const refused = answers.filter(
    (each) => each === 'it refuses the repository',
  ).length;
  const gone = answers.filter(
    (each) => each === 'it no longer has the pull request',
  ).length;
  const saysOf = (): Expected['says'] => {
    if (refused > 0) {
      return 'refused';
    }

    if (has('its activity does not reach the push')) {
      return 'not known yet';
    }

    return pushed && has('the base moved under the head')
      ? 'the base’s'
      : 'the run’s';
  };
  const onOwnClock = run === 'is gone' ? null : 30;

  return {
    says: saysOf(),
    read: answers.length - refused - gone,
    refused,
    asked: {
      about:
        work === 'two pull requests' ? PULL_REQUESTS : ['spotlight/task-1'],
      heads: pushed ? 1 : 0,
      when: by === 'a review on GitHub' ? 'on GitHub' : onOwnClock,
    },
  };
};

// ---- The driver ----

const ORDERED = Date.parse('2026-12-24T10:00:00.000Z');

const RUN = RunId.of('run_1');

const answerOf = (answer: Answer, at: number): RepositoryPushes => {
  const repository = Repository.of(at === 0 ? 'acme/api' : 'acme/web');

  switch (answer) {
    case 'its activity does not reach the push':
      return { kind: 'unknown', repository };
    case 'it refuses the repository':
      return { kind: 'refused', repository };
    case 'it no longer has the pull request':
      return { kind: 'gone', repository };
    case 'the base moved under the head':
      return {
        kind: 'read',
        repository,
        pushes: [{ head: 'head_of_the_run', baseMoved: true }],
      };
    case 'the base did not move under the head':
      return {
        kind: 'read',
        repository,
        pushes: [{ head: 'head_of_the_run', baseMoved: false }],
      };
    case 'the base moved under the head of another run':
      return {
        kind: 'read',
        repository,
        pushes: [{ head: 'head_of_another_run', baseMoved: true }],
      };
  }
};

const readOf = async (history: History): Promise<Expected> => {
  const { work, run, by, answers } = history;
  let asked: Expected['asked'] = null;
  const whenOf = (at: CorrectedAt): 'on GitHub' | number | null => {
    if ('onGitHub' in at) {
      return 'on GitHub';
    }

    return at.afterRunStartMs === null ? null : at.afterRunStartMs / 60_000;
  };
  const answered = (
    about: readonly string[],
    heads: readonly string[],
    at: CorrectedAt,
  ): RepositoryPushes[] => {
    asked = { about, heads: heads.length, when: whenOf(at) };

    return answers.map(answerOf);
  };
  const causes = new BaseMovedCauses(
    partial<WorkPort>({
      branchOf: async () =>
        work === 'no branch'
          ? null
          : {
              name: 'spotlight/task-1',
              base: 'main',
              repositories:
                work === 'a branch without a pull request' ? ['acme/api'] : [],
            },
      producingRuns: async () =>
        run === 'is gone'
          ? []
          : [
              partial<ProducingRun>({
                runId: RUN,
                orderedAt: new Date(ORDERED),
                heads: [
                  {
                    folder: 'api',
                    started:
                      run === 'pushed the head'
                        ? 'head_before'
                        : 'head_of_the_run',
                    ended: 'head_of_the_run',
                  },
                ],
              }),
            ],
    }),
    {
      of: async (_workspace, pullRequests, heads, at) =>
        answered(pullRequests, heads, at),
      onBranch: async (_workspace, branch, heads, at) =>
        answered([branch.name], heads, at),
    },
  );
  const read = await causes.of(
    {
      id: TaskId.of('task_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      title: 'Write the README',
      finishedAt: null,
      pullRequests:
        work === 'two pull requests'
          ? PULL_REQUESTS.map((url) => ({
              url,
              merged: false,
              closed: false,
            }))
          : [],
    },
    {
      runId: RUN,
      at: new Date(ORDERED + 30 * 60_000),
      source: by === 'a review on GitHub' ? 'review-comment' : 'sent-back',
    },
  );
  const saysOf = (): Expected['says'] => {
    switch (read.kind) {
      case 'unknown':
        return 'not known yet';
      case 'unpermitted':
        return 'refused';
      case 'read':
        return read.cause === null ? 'the run’s' : 'the base’s';
    }
  };

  return {
    says: saysOf(),
    read: read.repositories.read.length,
    refused: read.repositories.refused.length,
    asked,
  };
};

oracleProperty({
  id: 'maintenance-moved-base',
  law: {
    statement:
      'A send-back is the base’s and not the run’s once GitHub says, in any repository, that the base took work under a head that this run pushed. As long as GitHub refuses a repository, or its activity does not reach the push, nothing is decided. A repository without the pull request any more decides nothing, and the others do. Spotlight asks about the pull requests, or about the branch before there is one, only of heads the run moved, and gives the time as GitHub stamped it or as minutes since the run was ordered. For a branch it never pushed it does not ask. It says how many repositories GitHub answered for, and how many it refused.',
    authority:
      "outside-cause.spec.ts: 'is the base’s once it moved in one of them, also when another no longer has its pull request', 'waits for one whose activity does not reach the pushes, which GitHub let Spotlight read' and 'waits for one GitHub refuses before any other'. base-moved-causes.service.spec.ts: 'asks commit order only of the heads the run moved, since one it left as found was pushed before it started (R11-P3-30)', 'leaves it the run’s when Spotlight never pushed the branch' and 'reads a send-back made on Spotlight’s clock as a length of time after its run started, so a clock that differs from GitHub’s changes nothing (R11-P3-30)'.",
    limits:
      'One run with one head, and two repositories. How GitHub’s activity shows that the base moved is not checked here.',
  },
  owns: [
    'src/contexts/maintenance/application/services/base-moved-causes.service.ts#BaseMovedCauses.of',
    'src/contexts/maintenance/domain/services/outside-cause.ts#causeReadOf',
    'src/contexts/maintenance/domain/services/outside-cause.ts#outsideCauseOf',
    'src/contexts/maintenance/domain/services/outside-cause.ts#repositoriesOf',
  ],
  histories: HISTORIES,
  label: ({ work, run, by, answers }) =>
    `${work}, the run ${run}, sent back by ${by}; GitHub: ${answers.join(' and ')}`,
  model: expectedOf,
  driver: noting(async (history, observe) => {
    observe('cause', await readOf(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'cause',
      'the base’s only when the base moved under the work of the run',
      seen(observations, 'cause'),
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
      name: 'nobody is asked',
      law: 'the base’s only when the base moved under the work of the run',
      history: { enumerated: 0 },
      corrupt: saying('cause', null),
    },
  ],
});
