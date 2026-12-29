// What Insights keeps of a pull request, whatever order GitHub's words reach it in. A delivery that failed is
// tried again later, so an older word can come last, and any word can come twice.
//
//   opened, merged, opened again            // → merged: the older word came late
//   merged, purged, recorded again, merged  // → recorded again: versions restart at 1 after a purge
import { deletionsInMemory } from '@insights/application/ports/deletions.fake-spec';
import { FactRecorder } from '@insights/application/services/fact-recorder.service';
import { RecordPullRequests } from '@insights/application/services/record-pull-requests.service';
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

// What GitHub says, as Spotlight counts it: the hour it was updated, and its version. Purging starts the versions again.
const SAID = {
  opened: { hour: 1, version: 1, state: 'open' },
  retitled: { hour: 1, version: 2, state: 'open' },
  merged: { hour: 2, version: 3, state: 'merged' },
  'recorded again': { hour: 4, version: 1, state: 'merged' },
} as const;
const PURGES = { purged: 2, 'purged before': 1 } as const;

const WORDS = [
  'opened',
  'retitled',
  'merged',
  'recorded again',
  'purged',
  'purged before',
  'a task owns it',
] as const;

type Word = (typeof WORDS)[number];
type Said = keyof typeof SAID;

const isSaid = (word: Word): word is Said => word in SAID;
const isPurge = (word: Word): word is keyof typeof PURGES => word in PURGES;

const newestOf = (words: readonly Word[]): Said | null =>
  words
    .filter(isSaid)
    .reduce<Said | null>(
      (newest, each) =>
        newest === null ||
        SAID[each].hour > SAID[newest].hour ||
        (SAID[each].hour === SAID[newest].hour &&
          SAID[each].version > SAID[newest].version)
          ? each
          : newest,
      null,
    );

// Only what no order can change: what a purged pull request that a task owns still shows depends on what came before the purge.
const keptOf = (
  words: readonly Word[],
): {
  readonly shows: Said | 'nothing' | 'either';
  readonly purgedAt: number | null;
} => {
  const newest = newestOf(words);
  const purged = Math.max(
    0,
    ...words.filter(isPurge).map((each) => PURGES[each]),
  );

  if (newest !== null && SAID[newest].hour > purged) {
    return { shows: newest, purgedAt: null };
  }

  return {
    shows:
      newest !== null && words.includes('a task owns it')
        ? 'either'
        : 'nothing',
    purgedAt: purged || null,
  };
};

const unannounced = (
  observations: Parameters<typeof seen>[0],
): ReturnType<typeof differs> => {
  const announced = seen(observations, 'announced');
  const changes =
    typeof announced === 'object' && announced && 'changes' in announced
      ? announced.changes
      : null;

  return differs('announced', 'each change announced', announced, {
    changes,
    said: changes,
  });
};

oracleProperty({
  id: 'insights-pull-request-records',
  law: {
    statement:
      'Insights keeps the newest of what GitHub said of a pull request, in whatever order and however often it is told. A purge takes back what was said no later than it, and nothing said since. Each change to what it shows is announced, and nothing else is.',
    authority:
      "pull-request-record.aggregate.spec.ts: 'keeps the newest of what GitHub said, however late an older word arrives', 'reads GitHub anew from its first version once GitHub purged it and recorded it again later', 'turns away what GitHub said no later than when it purged the pull request' and 'ignores GitHub purging an older record of a pull request it has received since', 'keeps the latest time GitHub purged it'; and insights.projections.ts, which works out the facts again only when 'pull-request-record.seen' says so.",
    limits:
      'Not what a purged pull request that a task owns still shows, which depends on what came before the purge. Not two words of the same hour and version.',
  },
  owns: [
    'src/contexts/insights/domain/aggregates/pull-request-record.aggregate.ts#PullRequestRecord.seenAs',
    'src/contexts/insights/domain/aggregates/pull-request-record.aggregate.ts#PullRequestRecord.purgedByGitHub',
    'src/contexts/insights/domain/value-objects/seen-pull-request.vo.ts#SeenPullRequest.saidAfter',
  ],
  histories: sequences(WORDS, 4),
  label: (words) => words.join(', ') || 'nothing',
  resolve: (words) => words,
  model: keptOf,
  driver: noting(async (words, observe) => {
    const records = new AnnouncingRecords();
    const recording = new RecordPullRequests(
      records,
      new FactRecorder(deletionsInMemory()),
      inTransaction,
    );

    const shown = async (): Promise<string> =>
      (await records.at(PULL.workspaceId, PULL.pullRequest))?.seen?.title ??
      'nothing';
    let changes = 0;

    for (const word of words) {
      const before = await shown();

      if (isSaid(word)) {
        const { hour, version, state } = SAID[word];

        await recording.seen({
          ...PULL,
          observed: observedOf({
            title: word,
            state,
            version,
            updatedAt: at(hour),
            closedAt: state === 'open' ? null : at(hour),
          }),
        });
      } else if (isPurge(word)) {
        await recording.purgedByGitHub({
          ...PULL,
          updatedAt: at(PURGES[word]),
        });
      } else {
        await recording.owned({
          ...PULL,
          taskId: TaskId.of('task_1'),
          teamId: TeamId.of('team_1'),
          at: at(1),
        });
      }

      changes += (await shown()) === before ? 0 : 1;
    }

    const kept = await records.at(PULL.workspaceId, PULL.pullRequest);

    observe('shows', await shown());
    observe('purged at', kept?.githubPurgedAt?.getUTCHours() ?? null);
    observe('announced', {
      changes,
      said: records.saidOf('pull-request-record.seen'),
    });
  }),
  check: (_words, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    (expected.shows === 'either'
      ? null
      : differs(
          'shows',
          'the newest word',
          seen(observations, 'shows'),
          expected.shows,
        )) ??
    differs(
      'purged at',
      'the latest purge',
      seen(observations, 'purged at'),
      expected.purgedAt,
    ) ??
    unannounced(observations) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'an older word wins',
      law: 'the newest word',
      history: { enumerated: 1 },
      corrupt: saying('shows', 'something else'),
    },
    {
      name: 'the purge is forgotten',
      law: 'the latest purge',
      history: { enumerated: 1 },
      corrupt: saying('purged at', 9),
    },
    {
      name: 'a change goes unannounced',
      law: 'each change announced',
      history: { enumerated: 1 },
      corrupt: saying('announced', { changes: 1, said: 0 }),
    },
  ],
});
