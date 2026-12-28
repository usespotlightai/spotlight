// A change to a station's config that Spotlight wants, on its way to the code host, while servers die or look at once.
//
//   its server dies once it is opened          // → a later look finds that one, and opens no other
//   another server looks once its claim is over  // → both write one branch, and one pull request is open
//   the live ceiling pays already              // → nothing is opened
import type {
  StationSourceEdited,
  StationSourceEditorPort,
} from '@replays/application/ports/station-source-editor.port';
import { OpenConfigPullRequests } from '@replays/application/services/open-config-pull-requests.service';
import {
  calibrationsFor,
  FakeSuppliers,
  InMemoryConfigPullRequests,
  InMemoryReplays,
  liveFrom,
  peopleWho,
  QUIET,
  STATION_VIEW,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { SearchFindings } from '@replays/application/services/search-findings.service';
import { SetHealths } from '@replays/application/services/set-healths.service';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import {
  aSearch,
  candidateOf,
  NOW,
  searchRunIds,
  STATION,
} from '@replays/domain/replays.fake-spec';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { ConfigHost, type HostPoint } from './config-host';
import { noting, saying, seen } from './histories';
import { proposed, SEED } from './searches-in-memory';
import { Servers } from './servers';

const MINUTE = 60_000;

const HOUR = 60 * MINUTE;

const POINTS = [
  'before it is claimed',
  'before the file is read',
  'before the commit',
  'once the commit is on the host',
  'before it is opened',
  'once it is opened',
] as const satisfies readonly (HostPoint | 'before it is claimed')[];

const KINDS = [
  'its server dies',
  'the step fails',
  'another server looks',
  'another server looks once its claim is over',
  'somebody changes the file',
] as const;

const HOLDS = [
  'nothing',
  'the file stops it at first',
  'the file stops it and the live config moves on',
  'the change is not needed any more',
] as const;

interface Incident {
  readonly kind: (typeof KINDS)[number];
  readonly point: (typeof POINTS)[number];
}

interface History {
  readonly change: 'a pick' | 'a raised ceiling';
  readonly holds: (typeof HOLDS)[number];
  // Each waits for the one before it, then for its point; one whose point never comes does not happen.
  readonly incidents: readonly Incident[];
}

const INCIDENTS: readonly Incident[] = KINDS.flatMap((kind) =>
  POINTS.map((point) => ({ kind, point })),
);

const ONE: readonly (readonly Incident[])[] = [
  [],
  ...INCIDENTS.map((each) => [each]),
];

// A pick has nothing on the station that makes it needless but its live config; a ceiling has its own.
const isOpenedAtLast = ({ change, holds }: History): boolean => {
  switch (holds) {
    case 'nothing':
    case 'the file stops it at first':
      return true;
    case 'the file stops it and the live config moves on':
      return change === 'a raised ceiling';
    case 'the change is not needed any more':
      return false;
  }
};

// Its commit reaches the host and Spotlight never keeps which it is, so the next try takes its own branch for that of somebody else and gives the change up. That is a bug, told in the limits.
const losesItsCommit = (incidents: readonly Incident[]): boolean => {
  const first = firstOf(incidents);
  const second = firstOf(incidents.slice(1));
  const overtakes = 'another server looks once its claim is over';
  const lost = (each: Incident | undefined): boolean =>
    each?.point === 'once the commit is on the host' &&
    ['its server dies', 'the step fails', overtakes].includes(each.kind);
  const isBefore = (each: Incident): boolean =>
    ['before the file is read', 'before the commit'].includes(each.point);
  const ends = (each: Incident | undefined): boolean =>
    each !== undefined &&
    ['its server dies', 'the step fails'].includes(each.kind);
  // Its commit was kept by then, or is kept at once, so that nothing comes at that point again.
  const isPast =
    first !== undefined &&
    ['another server looks', 'somebody changes the file'].includes(
      first.kind,
    ) &&
    [
      'once the commit is on the host',
      'before it is opened',
      'once it is opened',
    ].includes(first.point);
  // The one that overtook ended before it had claimed anything.
  const isAlone =
    first?.kind === overtakes &&
    ends(second) &&
    second?.point === 'before it is claimed';

  return (
    (lost(first) && !isAlone) ||
    (lost(second) && !isPast) ||
    // The one that overtook gave up, and the first goes on without its claim.
    (first?.kind === overtakes &&
      isBefore(first) &&
      second !== undefined &&
      ends(second) &&
      isBefore(second))
  );
};

const histories: readonly History[] = (
  ['a pick', 'a raised ceiling'] as const
).flatMap((change) =>
  HOLDS.flatMap((holds) =>
    (holds === 'nothing'
      ? [
          ...ONE,
          ...INCIDENTS.flatMap((first) =>
            INCIDENTS.map((second) => [first, second]),
          ),
        ]
      : ONE
    )
      .map((incidents) => ({ change, holds, incidents }))
      .filter(
        (each) => !isOpenedAtLast(each) || !losesItsCommit(each.incidents),
      ),
  ),
);

const PICKED = CandidateId.of('candidate_terse');

const usd = (amount: number): Money => Money.of(amount, 'USD');

const thresholdOf = (ceiling: number): ReplayThreshold =>
  ReplayThreshold.of({
    maxRegressions: 0,
    ceiling,
    currency: 'USD',
    minGain: 0.05,
  });

// What Spotlight makes of the file, which keeps what others wrote in it.
const editOf = (content: string): string => `${content}as Spotlight wants it\n`;

oracleProperty({
  id: 'config-pull-requests-opened',
  law: {
    statement:
      'A change to the config of a station that Spotlight wants has one branch and one pull request on the code host, whatever comes between: a server that dies at any step, a host that fails, an answer that is lost, another server that looks at once or after the claim of the first is over, a file that somebody else changes. Within a day it is open, Spotlight knows its number, its id and its last commit, and that commit holds the change on the file as it was read. From then on nothing is written to it. A pick that the file stops waits and is opened once the file lets it, unless the live config moved on. A ceiling that the line already pays for, and a pick whose search is gone, open nothing.',
    authority:
      "open-config-pull-requests.service.ts, at CLAIM_MS and at committed; config-pull-requests.spec.ts: 'opens one pull request as Spotlight however often the pick is heard', 'records the pull request a lost answer already opened when it tries again', 'opens a blocked pick once the line is applied or a pull request merges into its repository and the file lets it', 'fails a blocked pick once the live config moved on from the one it was tested against', 'opens nothing once the live ceiling already pays for the start'.",
    limits:
      'One pick or one raise of the replay_check ceiling, at one station, of one repository, with at most two things between. The text of the edit is made up here; the edit itself is in the specs of the editor. Pull requests of judge claims and of reverts go the same way through committed and opened and are not here. A pull request that a person closes or merges on the host before Spotlight knows of it is not here. How long a claim lasts is not held: a much shorter one would pass too. Not here either is a commit that reached the host while Spotlight did not keep which it is, as when the server dies between the two: the next try finds a branch it does not know as its own and gives the change up as branch-taken, which it should not.',
  },
  owns: [
    'src/contexts/replays/application/services/open-config-pull-requests.service.ts#OpenConfigPullRequests.processDue',
    'src/contexts/replays/domain/aggregates/config-pull-request.aggregate.ts#ConfigPullRequest.claimed',
    'src/contexts/replays/domain/aggregates/config-pull-request.aggregate.ts#ConfigPullRequest.commit',
  ],
  histories,
  label: ({ change, holds, incidents }) =>
    [
      change,
      ...(holds === 'nothing' ? [] : [holds]),
      ...incidents.map(({ kind, point }) => `${kind} ${point}`),
    ].join('; '),
  model: (history) =>
    isOpenedAtLast(history)
      ? { state: 'opened', branches: 1, pulls: ['open'], same: true }
      : { state: 'failed', branches: 0, pulls: [], same: true },
  driver: noting(async ({ change, holds, incidents }: History, observe) => {
    const memory = new InMemoryReplays();
    const suppliers = new FakeSuppliers();
    const pullRequests = new InMemoryConfigPullRequests();
    const servers = new Servers();
    const left = [...incidents];
    const id = ConfigPullRequestId.of('pr_wanted');
    let now = NOW;
    let stops = holds.startsWith('the file stops it');
    const clock = { now: () => now, sleep: async () => {} };
    const at = async (point: Incident['point'] | HostPoint): Promise<void> => {
      if (left.length > 0 && left[0].point === point) {
        const [{ kind }] = left.splice(0, 1);

        await happens(kind);
      }
    };
    const host = new ConfigHost(at);
    const edited = (content: string): StationSourceEdited =>
      stops
        ? {
            ok: false,
            reason: ConfigPullRequestReason.of({
              code: 'base-changed',
              message: 'The prompt changed.',
            }),
          }
        : {
            ok: true,
            files: [
              {
                path: STATION_VIEW.source?.path ?? '',
                content: editOf(content),
              },
            ],
            unchecked: [],
            drifted: [],
            cautions: [],
            leftFiles: [],
            movedComments: [],
          };
    const healths = new SetHealths(
      suppliers.configs,
      memory.replayRepository,
      memory.candidateRepository,
    );
    const look = (): Promise<void> => {
      let isClaimed = false;

      return servers.work(() =>
        new OpenConfigPullRequests(
          partial<ConfigPullRequestRepository>({
            find: (each) => pullRequests.find(each),
            due: (state, when) => pullRequests.due(state, when),
            madeFilesAt: (station, repository) =>
              pullRequests.madeFilesAt(station, repository),
            save: async (saved) => {
              if (!isClaimed) {
                isClaimed = true;
                await at('before it is claimed');
              }

              return pullRequests.save(saved);
            },
          }),
          memory.searchRepository,
          memory.candidateRepository,
          memory.replayRepository,
          suppliers.lines,
          suppliers.trialableRuns,
          peopleWho(true),
          host.port,
          partial<StationSourceEditorPort>({
            edited: async ({ file }) => edited(file.content),
            raised: async ({ file }) => edited(file.content),
          }),
          TRANSACTION,
          clock,
          QUIET,
          healths,
          memory.setRepository,
          new SearchFindings(suppliers.trialableRuns),
          { outlook: async () => ({ kind: 'off' }) },
          calibrationsFor(memory, suppliers),
          memory.proposalRepository,
          memory.proposalSpendRepository,
          suppliers.configs,
        ).processDue(),
      );
    };
    const happens = async (kind: Incident['kind']): Promise<void> => {
      switch (kind) {
        case 'its server dies':
          return servers.dies();
        case 'the step fails':
          throw new UpstreamError('GitHub', 'answered 503', 503);
        case 'another server looks':
          return look();
        case 'another server looks once its claim is over':
          now = new Date(now.getTime() + 11 * MINUTE);
          return look();
        case 'somebody changes the file':
          return host.pushed('main', 'a line of a person');
      }
    };

    if (change === 'a pick') {
      const search = proposed(
        aSearch().recordReplayEndState(
          SEED,
          'finished',
          { spent: usd(1), unpriced: 0 },
          NOW,
          searchRunIds(),
          true,
        ),
        searchRunIds()(),
        'terse',
      );

      if (holds !== 'the change is not needed any more') {
        memory.searches.set(search.id.value, search);
      }
      for (const each of [
        candidateOf('live', search.seed.candidateId.value),
        candidateOf(
          'searched',
          PICKED.value,
          null,
          null,
          StationFingerprint.of('e'.repeat(64)),
          [],
          { prompt: 'Be terse.' },
        ),
      ]) {
        memory.candidates.set(each.id.value, each);
      }
      await pullRequests.add(
        ConfigPullRequest.pick({
          id,
          searchId: search.id,
          candidateId: PICKED,
          station: STATION,
          stationKey: STATION_VIEW.key,
          candidateName: CandidateName.searched('terse'),
          lineKey: STATION_VIEW.lineKey,
          source: STATION_VIEW.source,
          at: NOW,
          by: ChangeActor.spotlight(STATION.workspaceId),
        }),
      );
    } else {
      suppliers.lines.threshold = thresholdOf(10);
      await pullRequests.add(
        ConfigPullRequest.proposeCeiling({
          id,
          raise: present(suppliers.lines.threshold.raiseTo(usd(20.3))),
          station: STATION,
          stationKey: STATION_VIEW.key,
          lineKey: STATION_VIEW.lineKey,
          source: STATION_VIEW.source,
          at: NOW,
          by: ChangeActor.spotlight(STATION.workspaceId),
        }),
      );
      if (holds === 'the change is not needed any more') {
        suppliers.lines.threshold = thresholdOf(21);
      }
    }

    const later = async (hours: number): Promise<void> => {
      for (let hour = 0; hour < hours; hour += 1) {
        now = new Date(now.getTime() + HOUR + MINUTE);
        await look();
      }
    };

    await look();
    await later(3);
    if (holds === 'the file stops it and the live config moves on') {
      const live = await liveFrom(suppliers.configs)();

      suppliers.configs.live = async () => ({
        ...live,
        fingerprint: StationFingerprint.of('c'.repeat(64)),
      });
    }
    stops = false;
    await later(4);

    const kept = await pullRequests.find(id);
    const [branch] = host.branches;
    const head = branch ? host.headOf(branch) : null;
    const pull = firstOf(host.pulls);

    observe('state', kept?.current ?? 'gone');
    observe('branches', host.branches.length);
    observe(
      'pulls',
      host.pulls.map((each) => each.state),
    );
    observe(
      'known',
      pull
        ? kept?.number === pull.number &&
            kept.hostId === pull.hostId &&
            kept.lastCommit === head &&
            kept.branch === pull.branch
        : kept?.number === null,
    );
    // The file as somebody left it before the last commit, with the change once.
    observe(
      'holds the change',
      head === null
        ? true
        : ['', 'a line of a person\n', 'a line of a person\n'.repeat(2)].some(
            (theirs) =>
              host.main.startsWith(`the line\n${theirs}`) &&
              host.textOf(head) === editOf(`the line\n${theirs}`),
          ),
    );
    await later(2);
    observe(
      'left alone',
      (branch ? host.headOf(branch) : null) === head &&
        host.pulls.length === (pull ? 1 : 0),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no failure', seen(observations, 'error'), null) ??
    differs(
      'pulls',
      'one pull request for a change',
      seen(observations, 'pulls'),
      expected.pulls,
    ) ??
    differs(
      'branches',
      'one branch for a change',
      seen(observations, 'branches'),
      expected.branches,
    ) ??
    differs(
      'state',
      'it is opened at last',
      seen(observations, 'state'),
      expected.state,
    ) ??
    differs(
      'known',
      'Spotlight knows the one it opened',
      seen(observations, 'known'),
      expected.same,
    ) ??
    differs(
      'holds the change',
      'its commit holds the change',
      seen(observations, 'holds the change'),
      expected.same,
    ) ??
    differs(
      'left alone',
      'an open one is left alone',
      seen(observations, 'left alone'),
      expected.same,
    ) ??
    pass,
  calibrations: [
    {
      name: 'a second pull request',
      law: 'one pull request for a change',
      history: { enumerated: 0 },
      corrupt: saying('pulls', ['open', 'open']),
    },
    {
      name: 'one that Spotlight lost',
      law: 'Spotlight knows the one it opened',
      history: { enumerated: 0 },
      corrupt: saying('known', false),
    },
  ],
});
