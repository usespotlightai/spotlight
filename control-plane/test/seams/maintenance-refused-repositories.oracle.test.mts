// The notice that GitHub refuses Spotlight a repository of the team, as send-backs are read hour after hour.
//
//   api refused; docs refused; api read   // → still open: docs is not read yet
//   api refused; api read; api refused    // → raised twice
import type { BranchPushesPort } from '@github/application/ports/branch-pushes.port';
import { BaseMovedCauses } from '@maintenance/application/services/base-moved-causes.service';
import { ReadOutsideCauses } from '@maintenance/application/services/read-outside-causes.service';
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { RepositoryRefusals } from '@maintenance/domain/aggregates/repository-refusals.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { RepositoryRefusalsRepository } from '@maintenance/domain/repositories/repository-refusals.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { GroupingNotices } from '@maintenance/infrastructure/acl/grouping-notices.adapter';
import { PushesOnBase } from '@maintenance/infrastructure/acl/pushes-on-base.adapter';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { Notices } from '@work/application/services/notices.service';
import type { WorkAccess } from '@work/application/services/work-access.service';
import type { Notice } from '@work/domain/aggregates/notice.aggregate';
import type { NoticeRepository } from '@work/domain/repositories/notice.repository';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';

import { noting, saying, seen, sequences } from './histories';

const HOUR_MS = 60 * 60_000;
const START = Date.UTC(2026, 11, 11, 10);

const WORKSPACE = WorkspaceId.of('ws_1');
const TEAM = TeamId.of('team_1');
const LINE = LineId.of('line_1');
const STATION = StationId.of('station_review');
const TASK = TaskId.of('task_1');
const RUN = RunId.of('run_1');

type Repo = 'api' | 'docs';

// Read: GitHub answers. Unknown: it answers, but its activity does not reach the push. Gone: it no longer has the pull request.
type Answer = 'read' | 'refused' | 'unknown' | 'gone';

type Reading = Readonly<Partial<Record<Repo, Answer>>>;

const READINGS = {
  'api refused': { api: 'refused' },
  'docs refused': { docs: 'refused' },
  'api read': { api: 'read' },
  'docs read': { docs: 'read' },
  'api read, docs refused': { api: 'read', docs: 'refused' },
  'api read, docs gone': { api: 'read', docs: 'gone' },
  'api unknown': { api: 'unknown' },
  'api gone': { api: 'gone' },
  'task gone': {},
} as const satisfies Record<string, Reading>;

type ReadingName = keyof typeof READINGS;

// A person resolves the notice, or reopens it. The clock is two hours behind for one reading, as another process's can be.
type Step =
  | ReadingName
  | 'dismissed'
  | 'reopened'
  | 'api refused, clock behind';

const READING_NAMES = [
  'api refused',
  'docs refused',
  'api read',
  'docs read',
  'api read, docs refused',
  'api read, docs gone',
  'api unknown',
  'api gone',
  'task gone',
] as const satisfies readonly ReadingName[];

const STEPS: readonly Step[] = [
  ...READING_NAMES,
  'dismissed',
  'reopened',
  'api refused, clock behind',
];

const readingOf = (
  step: ReadingName | 'api refused, clock behind',
): ReadingName => (step === 'api refused, clock behind' ? 'api refused' : step);

const REPOS = ['api', 'docs'] as const;

const answersOf = (name: ReadingName): Reading => READINGS[name];

const correctionAt = (index: number): Correction =>
  Correction.noted({
    id: CorrectionId.of(`corr_${index}`),
    workspaceId: WORKSPACE,
    teamId: TEAM,
    lineId: LINE,
    stationId: STATION,
    taskId: TASK,
    runId: RUN,
    source: 'agent-review',
    key: `agent-review:${index}`,
    text: 'The branch conflicts with main again. Rebase it.',
    place: null,
    pair: null,
    reviewedHead: null,
    notePosition: null,
    author: null,
    at: new Date(START),
  });

oracleProperty({
  id: 'maintenance-refused-repositories',
  law: {
    statement:
      'The team’s notice about repositories Spotlight can’t read is raised when GitHub refuses a repository it did not refuse before, unless it is open already. It stays open until the last refused repository was read, or a person resolves it. One that a person reopens after that stays open until the last of another refusal was read. A pull request or task that is gone changes nothing.',
    authority:
      "Decided on 2026-12-23: resolve the notice only when every refused repository has since been read; a refusal after that raises the same notice again, once. A person may dismiss it, and a new refusal brings it back. grouping-notices.port.ts: 'One notice a team, resolved once Spotlight reads every repository again, and raised again when GitHub refuses one after that. A person may resolve it too: then it is raised again when GitHub refuses another.' notice.aggregate.spec.ts: 'stays open when a person reopened it after its cause ended, until the person or a later end resolves it'.",
    limits:
      'One team with two repositories, and one send-back read each hour. GitHub failing in a way it may recover from stops the pass, which read-outside-causes.service.spec.ts covers.',
  },
  owns: [
    'src/contexts/maintenance/application/services/read-outside-causes.service.ts#ReadOutsideCauses.answered',
    'src/contexts/maintenance/domain/aggregates/repository-refusals.aggregate.ts#RepositoryRefusals.answered',
    'src/contexts/maintenance/infrastructure/acl/grouping-notices.adapter.ts#GroupingNotices.causesUnreadable',
    'src/contexts/maintenance/infrastructure/acl/grouping-notices.adapter.ts#GroupingNotices.causesReadable',
  ],
  histories: sequences(STEPS, 4),
  label: (names) => names.join('; ') || 'nothing',
  resolve: (names) => names,
  model: (names) => {
    let refused: readonly Repo[] = [];
    let raised = 0;
    let open = false;

    for (const name of names) {
      if (name === 'dismissed') {
        open = false;
        continue;
      }
      if (name === 'reopened') {
        open ||= raised > 0;
        continue;
      }

      const answers = answersOf(readingOf(name));
      const next = REPOS.filter(
        (repo) =>
          answers[repo] === 'refused' ||
          (refused.includes(repo) &&
            answers[repo] !== 'read' &&
            answers[repo] !== 'unknown'),
      );

      if (!open && next.some((repo) => !refused.includes(repo))) {
        raised += 1;
        open = true;
      }
      open &&= next.length > 0 || refused.length === 0;
      refused = next;
    }

    return { open, raised };
  },
  driver: noting(async (names, observe) => {
    let now = START;
    let answers: Reading = {};
    const due: Correction[] = [];
    const recorded = new Map<string, Correction>();
    const memory: {
      notice: Notice | null;
      raised: number;
      refusals: RepositoryRefusals;
    } = {
      notice: null,
      raised: 0,
      refusals: RepositoryRefusals.none({
        teamId: TEAM,
        workspaceId: WORKSPACE,
      }),
    };
    const keep = async (notice: Notice): Promise<void> => {
      memory.raised += notice
        .pullEvents()
        .filter((each) => each.kind === 'notice.raised').length;
      memory.notice = notice;
    };
    const clock = { now: () => new Date(now), sleep: async () => undefined };
    const transaction = {
      inTransaction: <T,>(work: () => Promise<T>) => work(),
    };
    const answer = async (pullRequest: PullRequestUrl) => {
      const repo = REPOS.find(
        (each) => pullRequest.repository?.value === `acme/${each}`,
      );
      const given = repo && answers[repo];

      if (given === 'refused') {
        throw new UpstreamError('GitHub', 'Forbidden', 403, false);
      }
      if (given === 'gone') {
        throw new UpstreamError('GitHub', 'Not found', 404, false);
      }

      return given === 'read' ? [{ head: 'abc1234', baseMoved: false }] : null;
    };
    const job = new ReadOutsideCauses(
      partial<CorrectionRepository>({
        causeUnread: async () =>
          due.splice(0).map((correction) => {
            recorded.set(correction.id.value, correction);

            return { correction, found: null, unknownReads: 0 };
          }),
        find: async (ids) =>
          ids.flatMap((each) => recorded.get(each.value) ?? []),
        causeUnreadUntil: async () => undefined,
        causeUnknownUntil: async () => undefined,
        causeNotFound: async () => undefined,
      }),
      partial<PatternRepository>({}),
      partial<TaskGroupingRepository>({}),
      {
        task: async () => {
          const urls = REPOS.filter((repo) => answers[repo]).map((repo) => ({
            url: `https://github.com/acme/${repo}/pull/7`,
            merged: false,
            closed: false,
          }));

          return urls.length === 0
            ? null
            : {
                id: TASK,
                workspaceId: WORKSPACE,
                teamId: TEAM,
                lineId: LINE,
                title: 'Add a team filter',
                finishedAt: null,
                pullRequests: urls,
              };
        },
        stopAnswered: async () => null,
      },
      new BaseMovedCauses(
        {
          branchOf: async () => null,
          producingRuns: async () => [
            {
              runId: RUN,
              lineId: LINE,
              stationId: STATION,
              orderedAt: new Date(START),
              heads: [{ folder: 'api', started: 'aaa1111', ended: 'abc1234' }],
              changed: [],
              pullRequestWrites: [],
            },
          ],
        },
        new PushesOnBase(
          partial<BranchPushesPort>({
            onBase: async (_workspace, pullRequest) => answer(pullRequest),
          }),
        ),
      ),
      partial<RepositoryRefusalsRepository>({
        forTeamLocked: async () => memory.refusals,
        save: async (refusals) => {
          memory.refusals = refusals;
        },
      }),
      new GroupingNotices(
        new Notices(
          partial<NoticeRepository>({
            about: async ({ subject }) =>
              memory.notice?.subject.value === subject.value
                ? memory.notice
                : null,
            add: async (notice) => {
              await keep(notice);
              return true;
            },
            save: keep,
          }),
          partial<WorkAccess>({
            membersOf: async () => TeamMembers.of([]),
          }),
          transaction,
          { generate: () => 'notice_1' },
          clock,
        ),
      ),
      clock,
      transaction,
      {
        debug: () => undefined,
        info: () => undefined,
        warn: () => undefined,
        error: () => undefined,
      },
      entriesApart(clock.now).apart,
    );

    for (const [index, name] of names.entries()) {
      now += HOUR_MS;
      if (name === 'dismissed' || name === 'reopened') {
        if (memory.notice) {
          await keep(
            name === 'dismissed'
              ? memory.notice.resolveByPerson(clock.now())
              : memory.notice.reopen(clock.now()),
          );
        }
        continue;
      }
      answers = answersOf(readingOf(name));
      due.push(correctionAt(index));

      const behind = name === 'api refused, clock behind' ? 2 * HOUR_MS : 0;

      now -= behind;
      await job.processDue();
      now += behind;
    }

    observe('notice', {
      open: memory.notice !== null && memory.notice.resolvedAt === null,
      raised: memory.raised,
    });
  }),
  check: (_names, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'notice',
      'open while a refused repository is unread',
      seen(observations, 'notice'),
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
      law: 'open while a refused repository is unread',
      history: { enumerated: 1 },
      corrupt: saying('notice', 'nothing'),
    },
  ],
});
