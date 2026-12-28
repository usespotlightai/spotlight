// What GitHub tells of a pull request, and which corrections Spotlight keeps of it: each once, with the commits a history check compares.
//
//   a person comments on commit A; GitHub says it again           // → one correction
//   the agent then pushes B                                       // → it is paired A, B
//   a person pushes over the work of the agent                    // → one, with the commit of the agent and theirs
//   an approval, an empty review, or a comment of an outsider     // → none
import type { CorrectionsWithoutRunPort } from '@maintenance/application/ports/corrections-without-run.port';
import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type { PeoplePort } from '@maintenance/application/ports/people.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { TaskGrouping } from '@maintenance/domain/aggregates/task-grouping.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

// ---- What GitHub tells, in its order ----

const TOLD = [
  'a person comments on a line',
  'a person reviews with words',
  'a person approves with words',
  'a person reviews without a word',
  'somebody outside comments',
  'somebody outside reviews with words',
  'a person comments in a repository of another line',
  'the agent pushes B',
  'the agent pushes C',
  'a person pushes P',
  'a person pushes what the agent has',
  'the change is reverted',
] as const;

type Told = (typeof TOLD)[number];

// The same thing told twice is GitHub that says it again.
const HISTORIES: readonly (readonly Told[])[] = sequences(TOLD, 3);

// ---- The model ----

interface Kept {
  readonly what: string;
  // The commits a history check compares, or the one it waits on.
  readonly commits: string;
}

interface Expected {
  readonly corrections: readonly Kept[];
  // Whether its corrections are sorted into patterns again.
  readonly sortsAgain: boolean;
}

const expectedOf = (history: readonly Told[]): Expected => {
  let agentHas = 'A';
  const kept: { what: string; on: string; answer: string | null }[] = [];
  const keep = (what: string, on: string, answer: string | null): void => {
    if (!kept.some((each) => each.what === what)) {
      kept.push({ what, on, answer });
    }
  };
  const agentPushes = (commit: string): void => {
    agentHas = commit;

    for (const each of kept) {
      const waits = each.answer === null && each.on !== 'nothing';

      if (waits && each.on !== commit) {
        each.answer = commit;
      }
    }
  };

  for (const told of history) {
    switch (told) {
      case 'a person comments on a line':
        keep('comment on src/a.ts 9-12: Check for null', agentHas, null);
        break;
      case 'a person reviews with words':
        keep('review: List every page', agentHas, null);
        break;
      case 'the agent pushes B':
        agentPushes('B');
        break;
      case 'the agent pushes C':
        agentPushes('C');
        break;
      case 'a person pushes P':
        keep('push', agentHas, 'P');
        break;
      case 'the change is reverted':
        keep('revert: It hides slow tests.', 'nothing', null);
        break;
      case 'a person approves with words':
      case 'a person reviews without a word':
      case 'somebody outside comments':
      case 'somebody outside reviews with words':
      case 'a person comments in a repository of another line':
      case 'a person pushes what the agent has':
        break;
    }
  }

  return {
    corrections: kept.map(({ what, on, answer }) => ({
      what,
      commits: answer === null ? on : `${on} to ${answer}`,
    })),
    sortsAgain: kept.length > 0,
  };
};

// ---- The driver ----

const NOW = new Date('2026-12-24T10:00:00.000Z');

const WORKSPACE = WorkspaceId.of('ws_1');

const TEAM = TeamId.of('team_1');

const TASK = TaskId.of('task_1');

const LINE = LineId.of('line_1');

const COMMITS = {
  A: 'aaaaaaa1111111',
  B: 'bbbbbbb2222222',
  C: 'ccccccc3333333',
  P: 'ddddddd4444444',
} as const;

const nameOf = (commit: string): string =>
  (['A', 'B', 'C', 'P'] as const).find((each) => COMMITS[each] === commit) ??
  commit;

const ON_IT = {
  workspaceId: WORKSPACE,
  pullRequest: 'https://github.com/acme/api/pull/7',
  repository: 'acme/api',
  at: NOW,
} as const;

const whatOf = (correction: Correction): string => {
  if (correction.source === 'push') {
    return 'push';
  }

  if (correction.revert) {
    return `revert: ${correction.revert.reason ?? 'no reason'}`;
  }

  const place = correction.place;

  return place && place.path !== null
    ? `comment on ${place.path} ${place.lines?.start}-${place.lines?.end}: ${correction.text}`
    : `review: ${correction.text}`;
};

const keptOf = async (history: readonly Told[]): Promise<Expected> => {
  const stored = new Map<string, Correction>();
  let grouping = TaskGrouping.decided({
    taskId: TASK,
    workspaceId: WORKSPACE,
    teamId: TEAM,
    lineId: LINE,
  }).grouped();
  let agentHas: string = COMMITS.A;
  let ids = 0;
  const store = async (correction: Correction): Promise<void> => {
    stored.set(correction.id.value, correction);
  };
  const recording = new RecordCorrections(
    partial<WorkPort>({
      task: async (id) => ({
        id,
        workspaceId: WORKSPACE,
        teamId: TEAM,
        lineId: LINE,
        title: 'Write the README',
        finishedAt: null,
        pullRequests: [
          { url: ON_IT.pullRequest, merged: false, closed: false },
        ],
      }),
      taskWithPullRequest: async () => TASK,
      pushedHead: async () => agentHas,
      producingRuns: async () => [],
      agentRunBefore: async () => ({
        runId: RunId.of('run_1'),
        lineId: LINE,
        stationId: StationId.of('station_build'),
      }),
    }),
    partial<PeoplePort>({}),
    partial<LinesPort>({
      line: async () =>
        partial<MaintainedLine>({ id: LINE, repositories: ['acme/api'] }),
    }),
    partial<CorrectionRepository>({
      withKey: async (_, key) =>
        [...stored.values()].find((each) => each.key === key) ?? null,
      add: store,
      save: store,
      readCauseLater: async () => {},
      awaitingAgentPush: async () =>
        [...stored.values()].filter(
          (each) => each.uncheckable === 'awaiting-agent-push',
        ),
    }),
    partial<CorrectionsWithoutRunPort>({ remove: async () => {} }),
    partial<TaskGroupingRepository>({
      ofTaskLocked: async () => grouping,
      save: async (saved: TaskGrouping) => {
        grouping = saved;
      },
    }),
    { generate: () => `correction_${++ids}` },
    { inTransaction: async <T,>(work: () => Promise<T>) => work() },
    partial<LoggerPort>({ info: () => {}, warn: () => {} }),
    { now: () => NOW, sleep: async () => {} },
    { mergedAt: async () => new Map() },
  );
  const comment = {
    ...ON_IT,
    commentId: 300,
    body: 'Check for null',
    path: 'src/a.ts',
    lines: { start: 9, end: 12 },
    outside: false,
  };
  const review = {
    ...ON_IT,
    reviewId: 900,
    body: 'List every page',
    approves: false,
    outside: false,
  };
  const tell = async (told: Told): Promise<void> => {
    switch (told) {
      case 'a person comments on a line':
        return recording.commented({ ...comment, reviewedHead: agentHas });
      case 'a person reviews with words':
        return recording.reviewed({ ...review, reviewedHead: agentHas });
      case 'a person approves with words':
        return recording.reviewed({
          ...review,
          reviewId: 901,
          approves: true,
          reviewedHead: agentHas,
        });
      case 'a person reviews without a word':
        return recording.reviewed({
          ...review,
          reviewId: 902,
          body: ' ',
          reviewedHead: agentHas,
        });
      case 'somebody outside comments':
        return recording.commented({
          ...comment,
          commentId: 301,
          outside: true,
          reviewedHead: agentHas,
        });
      case 'somebody outside reviews with words':
        return recording.reviewed({
          ...review,
          reviewId: 903,
          outside: true,
          reviewedHead: agentHas,
        });
      case 'a person comments in a repository of another line':
        return recording.commented({
          ...comment,
          commentId: 302,
          repository: 'acme/web',
          reviewedHead: agentHas,
        });
      case 'the agent pushes B':
        agentHas = COMMITS.B;
        return recording.agentPushed({ ...ON_IT, head: agentHas });
      case 'the agent pushes C':
        agentHas = COMMITS.C;
        return recording.agentPushed({ ...ON_IT, head: agentHas });
      case 'a person pushes P':
        return recording.pushed({ ...ON_IT, head: COMMITS.P });
      case 'a person pushes what the agent has':
        return recording.pushed({ ...ON_IT, head: agentHas });
      case 'the change is reverted':
        return recording.reverted({
          ...ON_IT,
          revertedBy: 'https://github.com/acme/api/pull/9',
          reason: 'It hides slow tests.',
        });
    }
  };

  for (const told of history) {
    await tell(told);
  }

  return {
    corrections: [...stored.values()].map((each) => ({
      what: whatOf(each),
      commits: each.pair
        ? `${nameOf(each.pair.before)} to ${nameOf(each.pair.after)}`
        : each.reviewedHead === null
          ? 'nothing'
          : nameOf(each.reviewedHead),
    })),
    sortsAgain: grouping.pending,
  };
};

oracleProperty({
  id: 'maintenance-review-feedback',
  law: {
    statement:
      'A comment or a review with words from a person inside the repository, a push of a person over the work of the agent, and a revert each make one correction on the task of the pull request, however often GitHub tells of it. An approval, a review without words, anything from outside the repository, a comment in a repository that is not of the line, and a push of what the agent already has make none. A comment or review keeps the commit it was on, and with it the first other one the agent pushes after it. A push of a person keeps the commit the agent had, and theirs. A new correction has the task sorted into patterns again.',
    authority:
      "record-corrections.service.spec.ts: 'records a review comment from a person inside the repository', 'records a review body only once when GitHub sends it again', 'leaves out a review body from outside the repository', 'leaves out an approving review, whatever its body says', 'leaves out a review with nothing written in its body', 'pairs a review comment and a review with the agent’s next push, from the commit each was on' and 'records a revert of the task’s change with the reason the revert gives, so the grouper can judge it'.",
    limits:
      'At most three things told, of one pull request whose agent run is known. Each comment and review is on the commit of the agent. Which run a correction goes to is in the oracle maintenance-reviewed-run. A push that Spotlight hears of before the task kept it is in record-corrections.service.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/application/services/record-corrections.service.ts#RecordCorrections.commented',
    'src/contexts/maintenance/application/services/record-corrections.service.ts#RecordCorrections.reviewed',
    'src/contexts/maintenance/application/services/record-corrections.service.ts#RecordCorrections.pushed',
    'src/contexts/maintenance/application/services/record-corrections.service.ts#RecordCorrections.agentPushed',
    'src/contexts/maintenance/application/services/record-corrections.service.ts#RecordCorrections.reverted',
    'src/contexts/maintenance/application/services/record-corrections.service.ts#RecordCorrections.reviewedTask',
    'src/contexts/maintenance/application/services/record-corrections.service.ts#RecordCorrections.taskOf',
  ],
  histories: HISTORIES,
  label: (history) => history.join('; ') || 'nothing told',
  model: expectedOf,
  driver: noting(async (history, observe) => {
    observe('kept', await keptOf(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'kept',
      'each correction once, with its commits',
      seen(observations, 'kept'),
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
      name: 'a correction out of nothing',
      law: 'each correction once, with its commits',
      history: { enumerated: 0 },
      corrupt: saying('kept', {
        corrections: [{ what: 'push', commits: 'A to P' }],
        sortsAgain: true,
      }),
    },
  ],
});
