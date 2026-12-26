import { NoticeSearchResults } from '@replays/application/services/notice-search-results.service';
// Who is told how a search ended, or that its pull request could not be opened, whatever the texts are.
//
//   the pull request raising a ceiling cannot be opened    // → the team is told once, with the reason
//   the pick waits for its file, then its pull request opens    // → the team is told of each once
//   the wait of a pull request for its file ends    // → what said so is resolved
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
import { ConfigPullRequestUnblocked } from '@replays/domain/events/config-pull-request-unblocked.event';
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

const URL = PullRequestUrl.of('https://github.com/acme/platform/pull/7');

const LATER = new Date(NOW.getTime() + 60 * 60_000);

// What happens, and then the hearing of it, which may come twice.
interface Step {
  readonly happens: () => Promise<void>;
  readonly isHeard: () => Promise<void>;
}

const IN_THE_LOGS = 'in the logs of Spotlight';

// Who is told of each ending, how often, and which of the texts it says. waiting: how many of what they are told still say that it waits.
const ENDINGS = {
  opened: { team: 1, asker: 0, says: ['station'] },
  failed: { team: 1, asker: 0, says: ['station', 'reason'] },
  'waits, then opened': { team: 2, asker: 0, says: ['station', 'reason'] },
  'waits, then failed': { team: 2, asker: 0, says: ['station', 'reason'] },
  waits: { team: 1, asker: 0, says: ['station', 'reason'], waiting: 1 },
  'waits, heard of once opened': { team: 1, asker: 0, says: ['station'] },
  'ceiling raise failed': { team: 1, asker: 0, says: ['reason'] },
  'ceiling raise waits': { team: 1, asker: 0, says: ['reason'], waiting: 1 },
  'ceiling raise waits, then opened': { team: 1, asker: 0, says: ['reason'] },
  'ceiling raise waits, then failed': { team: 2, asker: 0, says: ['reason'] },
  'declined, asked for by a person': { team: 0, asker: 1, says: ['station'] },
  'stopped, asked for by a person': { team: 0, asker: 1, says: ['station'] },
} as const satisfies Record<
  string,
  {
    readonly team: number;
    readonly asker: number;
    readonly says: readonly ('station' | 'reason')[];
    readonly waiting?: number;
  }
>;

type Ending = keyof typeof ENDINGS;

const ALL_ENDINGS = [
  'opened',
  'failed',
  'waits, then opened',
  'waits, then failed',
  'waits',
  'waits, heard of once opened',
  'ceiling raise failed',
  'ceiling raise waits',
  'ceiling raise waits, then opened',
  'ceiling raise waits, then failed',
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
      "Every search that ends is told once, whatever its texts are: the team hears that the config pull request opened or could not be opened, also after it was told that the pull request waits for its file, which it is told no longer than it waits; the person who asked hears that nothing was picked or that the search stopped. The team also hears once that the pull request raising a ceiling waits for its file, and that it could not be opened. Each notice says the station's name and the reason in full; a reason that no person may read is not shown, and the notice says where it is. An event that is delivered again tells nobody twice.",
    authority:
      'search-results.spec.ts says who is told of what. That each is told is the rule that this oracle came with: the notice of a failed raise had no point, so Work refused it each time, and the result of a pick that had waited was taken for a notice sent already. shown-reason.text.ts says that the raw error stays in the logs.',
    limits:
      'The notices of one search, through the real words, adapter and rules of a notice, with the notices stored in memory. The rest of the words is in search-results.spec.ts. Texts too long for a whole notice are in notice-wording.oracle.test.mts. That an event is delivered again after a failure is for the event delivery to say.',
  },
  owns: [
    'src/contexts/replays/application/services/notice-search-results.service.ts#NoticeSearchResults.pullRequestFailed',
    'src/contexts/replays/application/services/notice-search-results.service.ts#NoticeSearchResults.pullRequestBlocked',
    'src/contexts/replays/application/services/notice-search-results.service.ts#NoticeSearchResults.pullRequestUnblocked',
    'src/contexts/replays/application/rendering/ceiling-raise-failed.text.ts#ceilingRaiseFailedNotice',
  ],
  histories: HISTORIES,
  label: ({ ending, shape, station, reason, raw, deliveries }) =>
    `${ending}, station of ${station} and ${raw ? 'raw ' : ''}reason of ${reason} (${shape}), delivered ${deliveries}x`,
  model: (history) => {
    const ending: (typeof ENDINGS)[Ending] = ENDINGS[history.ending];
    const { team, asker, says } = ending;
    // A pick waits only for a reason that a person can do something about.
    const waits = history.ending.includes('waits');
    const hidden = history.raw && history.ending.endsWith('failed');
    const reasoned = says.some((each) => each === 'reason');

    return {
      told: { team, asker },
      waiting: 'waiting' in ending ? ending.waiting : 0,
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
    let pullRequest = history.ending.startsWith('ceiling') ? raise : pick;

    await pullRequests.add(pullRequest);

    const { workspaceId, teamId, stationId } = STATION;
    const readable = ConfigPullRequestReason.of({
      code: 'file-missing',
      message: reasonOf(history),
    });
    const reason = history.raw
      ? ConfigPullRequestReason.of({
          code: 'github-error',
          message: reasonOf(history),
        })
      : readable;
    const becomes = async (next: ConfigPullRequest) => {
      await pullRequests.save(next);
      pullRequest = present(await pullRequests.find(next.id));
    };
    const ends = () =>
      noticing.pullRequestUnblocked(
        new ConfigPullRequestUnblocked(pullRequest.id, workspaceId, LATER),
      );
    const failed: Step = {
      happens: () => becomes(pullRequest.failed(reason, LATER)),
      isHeard: () =>
        noticing.pullRequestFailed(
          new ConfigPullRequestFailed(pullRequest.id, workspaceId, reason),
        ),
    };
    const opened: Step = {
      happens: () =>
        becomes(
          pullRequest.open(
            {
              url: URL,
              number: 7,
              hostId: 7,
              repository: SOURCE.repository,
              basedOn: FINGERPRINT,
              proposing: FINGERPRINT,
            },
            LATER,
          ),
        ),
      isHeard: () =>
        noticing.pullRequestOpened(
          new ConfigPullRequestOpened(
            pullRequest.id,
            workspaceId,
            teamId,
            stationId,
            FINGERPRINT,
            URL,
            LATER,
          ),
        ),
    };
    const waits: Step = {
      happens: () => becomes(pullRequest.blocked(readable, NOW)),
      isHeard: () =>
        noticing.pullRequestBlocked(
          new ConfigPullRequestBlocked(
            pullRequest.id,
            workspaceId,
            teamId,
            readable,
            NOW,
          ),
        ),
    };
    const heard = (isHeard: () => Promise<void>): Step => ({
      happens: async () => undefined,
      isHeard,
    });
    const steps: Readonly<Record<Ending, readonly Step[]>> = {
      opened: [opened],
      failed: [failed],
      waits: [waits],
      'waits, then opened': [waits, opened, heard(ends)],
      'waits, then failed': [waits, failed, heard(ends)],
      'waits, heard of once opened': [
        { ...waits, isHeard: async () => undefined },
        opened,
        heard(ends),
        heard(waits.isHeard),
      ],
      'ceiling raise failed': [failed],
      'ceiling raise waits': [waits],
      'ceiling raise waits, then opened': [waits, opened, heard(ends)],
      'ceiling raise waits, then failed': [waits, failed, heard(ends)],
      'declined, asked for by a person': [
        heard(() =>
          noticing.requestersOfDecline(
            new SearchPickDeclined(search.id, workspaceId, 'no-candidate'),
          ),
        ),
      ],
      'stopped, asked for by a person': [
        heard(() =>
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
        ),
      ],
    };

    for (const step of steps[history.ending]) {
      await step.happens();
      for (let at = 0; at < history.deliveries; at += 1) {
        await step.isHeard();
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
    observe(
      'waiting',
      notices.filter(
        (each) =>
          each.subject.value.includes('waits for its file') &&
          each.resolvedAt === null,
      ).length,
    );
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
      'waiting',
      'a notice says that it waits as long as it does',
      seen(observations, 'waiting'),
      expected.waiting,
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
      name: 'it still says that it waits',
      law: 'a notice says that it waits as long as it does',
      history: { enumerated: 0 },
      corrupt: saying('waiting', 1),
    },
    {
      name: 'the station is not named',
      law: 'the texts in full, or where they are',
      history: { enumerated: 0 },
      corrupt: saying('says', { station: false, reason: false, logs: false }),
    },
  ],
});
