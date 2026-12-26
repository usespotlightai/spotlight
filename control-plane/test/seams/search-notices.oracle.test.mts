import { NoticeSearchResults } from '@replays/application/services/notice-search-results.service';
// Who is told how a search ended, or that its pull request could not be opened, whatever the texts are.
//
//   the pull request raising a ceiling cannot be opened    // → the team is told once, with the reason
//   the pick waits for its file, then its pull request opens    // → the team is told of each once
//   GitHub answers with an error no person may read    // → the team is told that the logs have it
import {
  CLOCK,
  FakeLines,
  FakeSuppliers,
  InMemoryConfigPullRequests,
  InMemoryReplays,
  STATION_VIEW,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { SearchFindings } from '@replays/application/services/search-findings.service';
import { SetHealths } from '@replays/application/services/set-healths.service';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { ConfigPullRequestBlocked } from '@replays/domain/events/config-pull-request-blocked.event';
import { ConfigPullRequestFailed } from '@replays/domain/events/config-pull-request-failed.event';
import { ConfigPullRequestOpened } from '@replays/domain/events/config-pull-request-opened.event';
import { SearchEnded } from '@replays/domain/events/search-ended.event';
import { SearchPickDeclined } from '@replays/domain/events/search-pick-declined.event';
import {
  aSearch,
  BY,
  FINGERPRINT,
  NOW,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { SearchNotices } from '@replays/infrastructure/acl/search-notices.adapter';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { InMemoryNotices } from '@work/application/services/in-memory-notices.fake-spec';
import { Notices } from '@work/application/services/notices.service';
import { workAccessSeeing } from '@work/application/services/work-access.fake-spec';

import { noting, saying, seen } from './histories';

const SOURCE = {
  repository: Repository.of('acme/platform'),
  path: 'teams/core/delivery.tf',
};

const IN_THE_LOGS = 'in the logs of Spotlight';

// Who is told of each ending, how often, and which of the texts it says.
const ENDINGS = {
  opened: { team: 1, asker: 0, says: ['station'] },
  failed: { team: 1, asker: 0, says: ['station', 'reason'] },
  'waits, then opened': { team: 2, asker: 0, says: ['station', 'reason'] },
  'waits, then failed': { team: 2, asker: 0, says: ['station', 'reason'] },
  'ceiling raise failed': { team: 1, asker: 0, says: ['reason'] },
  'declined, asked for by a person': { team: 0, asker: 1, says: ['station'] },
  'stopped, asked for by a person': { team: 0, asker: 1, says: ['station'] },
} as const satisfies Record<
  string,
  {
    readonly team: number;
    readonly asker: number;
    readonly says: readonly ('station' | 'reason')[];
  }
>;

type Ending = keyof typeof ENDINGS;

const ALL_ENDINGS = [
  'opened',
  'failed',
  'waits, then opened',
  'waits, then failed',
  'ceiling raise failed',
  'declined, asked for by a person',
  'stopped, asked for by a person',
] as const satisfies readonly Ending[];

const SHAPES = {
  words: (length: number) => 'some words '.repeat(length).slice(0, length - 1),
  unbroken: (length: number) => 'x'.repeat(length - 1),
  emoji: (length: number) => '🙂'.repeat(Math.floor((length - 1) / 2)),
} as const;

type Shape = keyof typeof SHAPES;

const ALL_SHAPES = [
  'words',
  'unbroken',
  'emoji',
] as const satisfies readonly Shape[];

interface History {
  readonly ending: Ending;
  readonly shape: Shape;
  readonly station: number;
  readonly reason: number;
  // A github-error carries the raw error, which no person reads.
  readonly raw: boolean;
  readonly deliveries: number;
}

const HISTORIES = ALL_ENDINGS.flatMap((ending) =>
  ALL_SHAPES.flatMap((shape) =>
    [5, 140, 180, 300, 1_200].flatMap((station) =>
      [2, 200, 991, 992, 993, 1_000, 1_001, 2_000].flatMap((reason) =>
        [false, true].flatMap((raw) =>
          [1, 2].map((deliveries): History => ({
            ending,
            shape,
            station,
            reason,
            raw,
            deliveries,
          })),
        ),
      ),
    ),
  ),
);

const stationNameOf = ({ shape, station }: History): string =>
  `S${SHAPES[shape](station)}`.trim();

const reasonOf = ({ shape, reason }: History): string =>
  `R${SHAPES[shape](reason)}`.trim();

// Where a text is broken is not said, so spaces do not count.
const unspaced = (text: string): string => text.replaceAll(/\s/g, '');

oracleProperty({
  id: 'search-notices',
  law: {
    statement:
      "Every search that ends is told once, whatever its texts are: the team hears that the config pull request opened or could not be opened, also after it was told that the pick waits for its file; the person who asked hears that nothing was picked or that the search stopped. The team also hears once that the pull request raising a ceiling could not be opened. Each notice says the station's name and the reason in full; a reason that no person may read is not shown, and the notice says where it is. An event that is delivered again tells nobody twice.",
    authority:
      'search-results.spec.ts says who is told of what. That each is told is the rule that this oracle came with: the notice of a failed raise had no point, so Work refused it each time, and the result of a pick that had waited was taken for a notice sent already. shown-reason.text.ts says that the raw error stays in the logs.',
    limits:
      'The notices of one search, through the real words, adapter and rules of a notice, with the notices stored in memory. The rest of the words is in search-results.spec.ts. Texts too long for a whole notice are in notice-wording.oracle.test.mts. That an event is delivered again after a failure is for the event delivery to say.',
  },
  owns: [
    'src/contexts/replays/application/services/notice-search-results.service.ts#NoticeSearchResults.pullRequestFailed',
    'src/contexts/replays/application/rendering/ceiling-raise-failed.text.ts#ceilingRaiseFailedNotice',
  ],
  histories: HISTORIES,
  label: ({ ending, shape, station, reason, raw, deliveries }) =>
    `${ending}, station of ${station} and ${raw ? 'raw ' : ''}reason of ${reason} (${shape}), delivered ${deliveries}x`,
  model: (history) => {
    const { team, asker, says } = ENDINGS[history.ending];
    // A pick waits only for a reason that a person can do something about.
    const waits = history.ending.startsWith('waits');
    const hidden = history.raw && history.ending !== 'waits, then opened';
    const reasoned = says.some((each) => each === 'reason');

    return {
      told: { team, asker },
      says: {
        station: says.some((each) => each === 'station'),
        reason: reasoned && (waits || !hidden),
        logs: reasoned && hidden,
      },
    };
  },
  driver: noting(async (history, observe) => {
    const memory = new InMemoryReplays();
    const suppliers = new FakeSuppliers();
    const pullRequests = new InMemoryConfigPullRequests();
    const stored = new InMemoryNotices();
    const lines = new FakeLines();
    let ids = 0;

    lines.station = async () => ({
      ...STATION_VIEW,
      name: stationNameOf(history),
    });

    const healths = new SetHealths(
      suppliers.configs,
      memory.replayRepository,
      memory.candidateRepository,
    );
    const noticing = new NoticeSearchResults(
      memory.searchRepository,
      pullRequests,
      memory.candidateRepository,
      memory.replayRepository,
      healths,
      new SearchFindings(suppliers.trialableRuns),
      lines,
      new SearchNotices(
        new Notices(
          stored,
          workAccessSeeing(() => true),
          TRANSACTION,
          { generate: () => `notice_${++ids}` },
          CLOCK,
        ),
      ),
      { caveatAt: async () => null },
    );

    const asked = history.ending.endsWith('asked for by a person');
    const search = aSearch(asked ? { requestedBy: 'user_asking' } : {}).turnOff(
      NOW,
    );
    const pick = ConfigPullRequest.pick({
      id: ConfigPullRequestId.of('pr_1'),
      searchId: search.id,
      candidateId: CandidateId.of('candidate_one'),
      station: STATION,
      stationKey: 'build',
      candidateName: CandidateName.rehydrate('one'),
      lineKey: 'delivery',
      source: SOURCE,
      at: NOW,
      by: BY,
    });
    const raise = ConfigPullRequest.proposeCeiling({
      id: ConfigPullRequestId.of('pr_raise'),
      raise: present(
        CeilingRaise.of({
          ceiling: 'replay_check',
          onStation: false,
          written: Money.of(4, 'USD'),
          needed: Money.of(5.5, 'USD'),
        }),
      ),
      station: STATION,
      stationKey: 'build',
      lineKey: 'delivery',
      source: SOURCE,
      at: NOW,
      by: BY,
    });

    await memory.searchRepository.add(search);
    await pullRequests.add(
      history.ending === 'ceiling raise failed' ? raise : pick,
    );

    const { workspaceId, teamId, stationId } = STATION;
    const readable = ConfigPullRequestReason.of({
      code: 'repository-unreachable',
      message: reasonOf(history),
    });
    const reason = history.raw
      ? ConfigPullRequestReason.of({
          code: 'github-error',
          message: reasonOf(history),
        })
      : readable;
    const failed = (id: ConfigPullRequestId) =>
      noticing.pullRequestFailed(
        new ConfigPullRequestFailed(id, workspaceId, reason),
      );
    const opened = () =>
      noticing.pullRequestOpened(
        new ConfigPullRequestOpened(
          pick.id,
          workspaceId,
          teamId,
          stationId,
          FINGERPRINT,
          PullRequestUrl.of('https://github.com/acme/platform/pull/7'),
          NOW,
        ),
      );
    const waits = () =>
      noticing.pullRequestBlocked(
        new ConfigPullRequestBlocked(
          pick.id,
          workspaceId,
          teamId,
          readable,
          NOW,
        ),
      );
    const steps: Readonly<Record<Ending, readonly (() => Promise<void>)[]>> = {
      opened: [opened],
      failed: [() => failed(pick.id)],
      'waits, then opened': [waits, opened],
      'waits, then failed': [waits, () => failed(pick.id)],
      'ceiling raise failed': [() => failed(raise.id)],
      'declined, asked for by a person': [
        () =>
          noticing.requestersOfDecline(
            new SearchPickDeclined(search.id, workspaceId, 'no-candidate'),
          ),
      ],
      'stopped, asked for by a person': [
        () =>
          noticing.requestersOfStop(
            new SearchEnded(
              search.id,
              workspaceId,
              'stopped',
              'turned-off',
              null,
              [],
            ),
          ),
      ],
    };

    for (const step of steps[history.ending]) {
      for (let at = 0; at < history.deliveries; at += 1) {
        await step();
      }
    }

    const notices = [...stored.stored.values()];
    const texts = notices.map((each) =>
      unspaced([each.wording.headline, ...each.wording.points].join('')),
    );
    const says = (text: string) =>
      texts.some((each) => each.includes(unspaced(text)));

    observe('told', {
      team: notices.filter((each) => each.addressee === null).length,
      asker: notices.filter((each) => each.addressee?.value === 'user_asking')
        .length,
    });
    observe('says', {
      station: says(stationNameOf(history)),
      reason: says(`Reason: ${reasonOf(history)}`),
      logs: says(IN_THE_LOGS),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'told',
      'each is told once',
      seen(observations, 'told'),
      expected.told,
    ) ??
    differs(
      'says',
      'the texts in full, or where they are',
      seen(observations, 'says'),
      expected.says,
    ) ??
    pass,
  calibrations: [
    {
      name: 'the notice is refused',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'InvalidNoticeError'),
    },
    {
      name: 'nobody is told',
      law: 'each is told once',
      history: { enumerated: 0 },
      corrupt: saying('told', { team: 0, asker: 0 }),
    },
    {
      name: 'the station is not named',
      law: 'the texts in full, or where they are',
      history: { enumerated: 0 },
      corrupt: saying('says', { station: false, reason: false, logs: false }),
    },
  ],
});
