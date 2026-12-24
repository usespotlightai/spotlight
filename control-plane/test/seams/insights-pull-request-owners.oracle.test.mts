// Whose a pull request is, and which conflicts count for its task, whatever order Insights is told in. A task
// says it opened a pull request apart from GitHub saying that it conflicts, so either can come first.
//
//   conflict at 13, task 1 opened it at 9      // → task 1's, with the conflict of 13
//   task 2 opened it at 12, task 1 at 9        // → task 2's: it opened it later
//   conflict at 8, task 1 opened it at 9       // → no conflict: no task owned it yet
import { deletionsInMemory } from '@insights/application/ports/deletions.fake-spec';
import { FactRecorder } from '@insights/application/services/fact-recorder.service';
import { RecordPullRequests } from '@insights/application/services/record-pull-requests.service';
import { PullRequestRecord } from '@insights/domain/aggregates/pull-request-record.aggregate';
import { PullRequestOwned } from '@insights/domain/events/pull-request-owned.event';
import { PullRequestRecordClosed } from '@insights/domain/events/pull-request-record-closed.event';
import { observedOf } from '@insights/pull-requests.fake-spec';
import { inTransaction } from '@insights/runs.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { AnnouncingRecords } from './announcing-pull-request-records';
import { noting, saying, seen, sequences } from './histories';

const PULL = {
  workspaceId: WorkspaceId.of('ws_1'),
  pullRequest: PullRequestUrl.of('https://github.com/acme/api/pull/7'),
};
const at = (hour: number): Date => new Date(Date.UTC(2026, 8, 28, hour));

const OPENED = { 'task 1 opened it': 9, 'task 2 opened it': 12 } as const;
const CONFLICTS = {
  'conflict at 8': { hour: 8, baseMoved: true },
  'conflict at 9': { hour: 9, baseMoved: true },
  'conflict at 13': { hour: 13, baseMoved: true },
  'conflict of its own at 14': { hour: 14, baseMoved: false },
} as const;

const WORDS = [
  'task 1 opened it',
  'task 2 opened it',
  'conflict at 8',
  'conflict at 9',
  'conflict at 13',
  'conflict of its own at 14',
  'merged',
] as const;

type Word = (typeof WORDS)[number];

const isOpening = (word: Word): word is keyof typeof OPENED => word in OPENED;
const isConflict = (word: Word): word is keyof typeof CONFLICTS =>
  word in CONFLICTS;

oracleProperty({
  id: 'insights-pull-request-owners',
  law: {
    statement:
      'A pull request is of the task that opened it last. Each time its base moving made it conflict since then counts for that task once. Neither depends on the order or the number of times Insights is told. It announces each change of owner, from whom to whom, and each conflict of an owned one once, and tells that it merged of the task that owns it.',
    authority:
      'Decision by leon-liang (GitHub leon-liang), 2026-12-22: the task that opened it later owns it, and a conflict that arrives before the owner is known is kept. For what it announces: insights.projections.ts, which works out the facts of a task again only when told so.',
    limits:
      'Not two tasks that opened it at the same moment, nor what stays once a task that owned it is deleted.',
  },
  owns: [
    'src/contexts/insights/domain/aggregates/pull-request-record.aggregate.ts#PullRequestRecord.assignOwner',
    'src/contexts/insights/domain/aggregates/pull-request-record.aggregate.ts#PullRequestRecord.conflicted',
    'src/contexts/insights/domain/aggregates/pull-request-record.aggregate.ts#PullRequestRecord.baseMovedConflictsOf',
    'src/contexts/insights/domain/aggregates/pull-request-record.aggregate.ts#PullRequestRecord.conflictsWhileOwned',
    'src/contexts/insights/domain/aggregates/pull-request-record.aggregate.ts#openedLater',
    'src/contexts/insights/domain/aggregates/pull-request-record.aggregate.ts#sameOwner',
  ],
  histories: sequences(WORDS, 4),
  label: (words) => words.join(', ') || 'nothing',
  resolve: (words) => words,
  model: (words) => {
    const owner = words.includes('task 2 opened it')
      ? 'task 2 opened it'
      : words.includes('task 1 opened it')
        ? 'task 1 opened it'
        : null;

    return {
      owner,
      mergedOf: words.includes('merged') ? owner : null,
      conflicts:
        owner === null
          ? []
          : WORDS.filter(isConflict)
              .filter((each) => words.includes(each))
              .map((each) => CONFLICTS[each])
              .filter((each) => each.baseMoved && each.hour >= OPENED[owner])
              .map((each) => each.hour),
    };
  },
  driver: noting(async (words, observe) => {
    const records = new AnnouncingRecords();
    const recording = new RecordPullRequests(
      records,
      new FactRecorder(deletionsInMemory()),
      inTransaction,
    );

    const now = () => records.at(PULL.workspaceId, PULL.pullRequest);
    const changes = { conflicts: 0 };
    const owners: string[] = [];

    for (const word of words) {
      const before = await now();

      if (isOpening(word)) {
        await recording.owned({
          ...PULL,
          taskId: TaskId.of(word),
          teamId: TeamId.of('team_1'),
          at: at(OPENED[word]),
        });
      } else if (isConflict(word)) {
        const { hour, baseMoved } = CONFLICTS[word];

        await recording.conflicted({ ...PULL, baseMoved, at: at(hour) });
      } else {
        await recording.seen({
          ...PULL,
          observed: observedOf({ state: 'merged', closedAt: at(14) }),
        });
      }

      const after = await now();

      const from = before?.owner?.taskId.value ?? 'nobody';
      const to = after?.owner?.taskId.value ?? 'nobody';

      if (from !== to) {
        owners.push(`${from} to ${to}`);
      }

      changes.conflicts +=
        after?.owner &&
        after.baseMovedConflicts.length >
          (before?.baseMovedConflicts.length ?? 0)
          ? 1
          : 0;
    }

    const kept = await now();
    const conflicts = PullRequestRecord.baseMovedConflictsOf(
      kept ? [kept] : [],
    );
    const merges = records.announced.flatMap((each) =>
      each instanceof PullRequestRecordClosed ? [each.taskId.value] : [],
    );

    observe('kept', {
      owner: kept?.owner?.taskId.value ?? null,
      conflicts: conflicts.map((each) => each.getUTCHours()),
      mergedOf: merges.length > 0 ? merges[merges.length - 1] : null,
    });
    const announcedOwners = records.announced.flatMap((each) =>
      each instanceof PullRequestOwned
        ? [`${each.previousTaskId?.value ?? 'nobody'} to ${each.taskId.value}`]
        : [],
    );

    observe('unannounced', {
      owners: owners.filter((each, at) => each !== announcedOwners[at]),
      ownersTooMany: announcedOwners.length - owners.length,
      conflicts:
        changes.conflicts -
        records.saidOf('pull-request-record.base-moved-conflict'),
    });
  }),
  check: (_words, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'kept',
      'the same in any order',
      seen(observations, 'kept'),
      expected,
    ) ??
    differs(
      'unannounced',
      'each change announced once',
      seen(observations, 'unannounced'),
      { owners: [], ownersTooMany: 0, conflicts: 0 },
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
      name: 'the owner is lost',
      law: 'the same in any order',
      history: { enumerated: 1 },
      corrupt: saying('kept', { owner: null, conflicts: [] }),
    },
    {
      name: 'an owner goes unannounced',
      law: 'each change announced once',
      history: { enumerated: 1 },
      corrupt: saying('unannounced', { owners: ['nobody to task 1'] }),
    },
  ],
});
