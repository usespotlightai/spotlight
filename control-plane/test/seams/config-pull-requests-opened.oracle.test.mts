// A change to a station's config that Spotlight wants, on its way to the code host, while servers die or look at once.
//
//   its server dies once it is opened          // → a later look finds that one, and opens no other
//   another server looks once its claim is over  // → both write one branch, and one pull request is open
//   a person writes on the branch before Spotlight knows of the pull request  // → no canary starts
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
import { candidateOf, NOW, STATION } from '@replays/domain/replays.fake-spec';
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
import { pickedSearch } from './searches-in-memory';
import { Servers } from './servers';

const MINUTE = 60_000;

const HOUR = 60 * MINUTE;

const POINTS = [
  'before it is claimed',
  'before the file is read',
  'before the commit',
  'before its branch moves',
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
  'somebody commits on top of it',
  'somebody forces a changed commit onto it',
  'somebody closes it',
  'somebody merges it',
] as const;

// What Spotlight may not write over.
const TOUCHES: readonly (typeof KINDS)[number][] = [
  'somebody commits on top of it',
  'somebody forces a changed commit onto it',
];

const SETTLES: readonly (typeof KINDS)[number][] = [
  'somebody closes it',
  'somebody merges it',
];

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

// A server that stands still for longer than its claim within a step at the host, told in the limits.
const isOutOfReach = (
  { kind, point }: Incident,
  points: readonly Incident['point'][],
): boolean =>
  kind === 'another server looks once its claim is over' &&
  points.includes(point);

const INCIDENTS: readonly Incident[] = KINDS.flatMap((kind) =>
  POINTS.map((point) => ({ kind, point })),
).filter((each) => !isOutOfReach(each, ['before its branch moves']));

// With something else that comes between, also one that is about to open it.
const PAIRED = INCIDENTS.filter(
  (each) => !isOutOfReach(each, ['before it is opened']),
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

const has = (
  { incidents }: History,
  kinds: readonly (typeof KINDS)[number][],
): boolean => incidents.some(({ kind }) => kinds.includes(kind));

const histories: readonly History[] = (
  ['a pick', 'a raised ceiling'] as const
).flatMap((change) =>
  HOLDS.flatMap((holds) =>
    (holds === 'nothing'
      ? [
          ...ONE,
          ...PAIRED.flatMap((first) => PAIRED.map((second) => [first, second])),
        ]
      : ONE
    ).map((incidents) => ({ change, holds, incidents })),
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
      'A change to the config of a station that Spotlight wants has one branch and one pull request on the code host, whatever comes between: a server that dies at any step, also once its commit is on the host and before Spotlight kept which it is, a host that fails, an answer that is lost, another server that looks at once or after the claim of the first is over, a file that somebody else changes, a person who closes or merges the pull request before Spotlight knows of it. Within a day it is open, Spotlight knows its number, its id and its last commit, and that commit holds the change on the file as it was read. From then on nothing is written to it. What a person writes on the branch is never written over, also when it repeats the message of the commit of Spotlight, on top of it or in its place: Spotlight then gives the change up, or knows the pull request that is open from it. One that a person closed or merged is known as that, and no other is opened. A canary tests what the pull request holds: a pick that is meant for one gets it, unless a person wrote on the branch, or settled the pull request, before Spotlight took up the one that an earlier try had opened. A pick that the file stops waits and is opened once the file lets it, unless the live config moved on. A ceiling that the line already pays for, and a pick whose search is gone, open nothing.',
    authority:
      "open-config-pull-requests.service.ts, at CLAIM_MS and at committed; config-pull-requests.spec.ts: 'opens one pull request as Spotlight however often the pick is heard', 'records the pull request a lost answer already opened when it tries again', 'opens a blocked pick once the line is applied or a pull request merges into its repository and the file lets it', 'fails a blocked pick once the live config moved on from the one it was tested against', 'opens nothing once the live ceiling already pays for the start'.",
    limits:
      'One pick or one raise of the replay_check ceiling, at one station, of one repository, with at most two things between. The text of the edit is made up here; the edit itself is in the specs of the editor. What a person writes on the branch while the very step that opens the pull request runs, or after it, stops no canary. A canary starts from the route that is kept here, in canary-starts. Pull requests of judge claims and of reverts go the same way through committed and opened and are not here. That Spotlight hears of a close or a merge later is in replays-config-pull-requests. How long a claim lasts is not held: a much shorter one would pass too. Spotlight looks whether its claim still holds before it moves the branch and before it opens the pull request. Not here is a server that then stands still for longer than its claim, before GitHub has done the one step: once another one opened the pull request, the first still moves its branch to a commit with the same change; and when a person closed that pull request meanwhile, or the change was given up for what a person wrote, it opens one that Spotlight does not know. GitHub cannot be asked to do either only while the claim holds.',
  },
  owns: [
    'src/contexts/replays/application/services/open-config-pull-requests.service.ts#OpenConfigPullRequests.processDue',
    'src/contexts/replays/domain/aggregates/config-pull-request.aggregate.ts#ConfigPullRequest.claimed',
    'src/contexts/replays/domain/aggregates/config-pull-request.aggregate.ts#ConfigPullRequest.commit',
    'src/contexts/replays/domain/aggregates/config-pull-request.aggregate.ts#ConfigPullRequest.isAtItsCommit',
    'src/contexts/replays/domain/services/canary-route.ts#testingWhatItHolds',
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
      ? {
          mayBeGivenUp: has(history, TOUCHES),
          branches: 1,
          pulls: ['open'],
          isSettled: has(history, SETTLES),
          isForCanary: history.change === 'a pick',
          same: true,
        }
      : {
          mayBeGivenUp: false,
          branches: 0,
          pulls: [],
          isSettled: false,
          isForCanary: false,
          same: true,
        },
  driver: noting(async ({ change, holds, incidents }: History, observe) => {
    const memory = new InMemoryReplays();
    const suppliers = new FakeSuppliers();
    const pullRequests = new InMemoryConfigPullRequests();
    const servers = new Servers();
    const left = [...incidents];
    const id = ConfigPullRequestId.of('pr_wanted');
    let isSettledUnseen = false;
    let holdsTheirs = false;
    let now = NOW;
    let stops = holds.startsWith('the file stops it');
    const clock = { now: () => now, sleep: async () => {} };
    const at = async (point: Incident['point'] | HostPoint): Promise<void> => {
      if (left.length > 0 && left[0].point === point) {
        const [{ kind }] = left.splice(0, 1);

        // Nobody has looked at the host since, nor waits for its answer.
        isSettledUnseen ||=
          SETTLES.includes(kind) &&
          point === 'before it is claimed' &&
          host.pulls.some((each) => each.state === 'open') &&
          (await pullRequests.find(id))?.current !== 'opened';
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
      const before = host.pulls.length;

      return servers.work(() =>
        new OpenConfigPullRequests(
          partial<ConfigPullRequestRepository>({
            find: (each) => pullRequests.find(each),
            due: (state, when) => pullRequests.due(state, when),
            save: async (saved) => {
              if (!isClaimed) {
                isClaimed = true;
                await at('before it is claimed');
              }

              await pullRequests.save(saved);

              // The one that an earlier try opened, as it stands when Spotlight takes it up.
              if (saved.current === 'opened' && before > 0) {
                const head = host.headOf(saved.branch);

                holdsTheirs = head !== null && host.isTheirs(head);
              }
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
          {
            outlook: async () => ({
              kind: 'decidable',
              days: 9,
              onPass: 'suggest',
            }),
          },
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
        case 'somebody commits on top of it':
          return host.branches.forEach((each) => host.repeated(each));
        case 'somebody forces a changed commit onto it':
          return host.branches.forEach((each) => host.amended(each));
        case 'somebody closes it':
          return host.branches.forEach((each) => host.settled(each, 'closed'));
        case 'somebody merges it':
          return host.branches.forEach((each) => host.settled(each, 'merged'));
      }
    };

    if (change === 'a pick') {
      const search = pickedSearch({
        id: 'search_picked',
        candidateId: PICKED,
        name: 'terse',
      });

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
    observe('settled unseen', isSettledUnseen);
    observe('canary', kept?.canaryRoute?.kind === 'canary');
    observe('held theirs', holdsTheirs);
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
            (head === null ||
              host.isTheirs(head) ||
              kept.lastCommit === head) &&
            kept.branch === pull.branch
        : kept?.number === null,
    );
    observe('head is theirs', head !== null && host.isTheirs(head));
    observe('written over', host.overwritten.length);
    // The file as somebody left it before the last commit, with the change once.
    observe(
      'holds the change',
      head === null || host.isTheirs(head)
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
  check: (_history, observations, expected): Verdict => {
    const pulls = seen(observations, 'pulls');
    const all: readonly unknown[] = Array.isArray(pulls) ? pulls : [];
    const pull = firstOf(all);
    const state = seen(observations, 'state');
    const isGivenUp =
      expected.mayBeGivenUp &&
      seen(observations, 'head is theirs') === true &&
      pull === undefined;

    return (
      differs('error', 'no failure', seen(observations, 'error'), null) ??
      differs(
        'written over',
        'what a person wrote stays',
        seen(observations, 'written over'),
        0,
      ) ??
      differs(
        'pulls',
        'one pull request for a change',
        pulls,
        isGivenUp
          ? []
          : expected.isSettled && ['closed', 'merged'].includes(String(pull))
            ? [pull]
            : expected.pulls,
      ) ??
      differs(
        'branches',
        'one branch for a change',
        seen(observations, 'branches'),
        expected.branches,
      ) ??
      // One that a person settled after Spotlight saw it open is heard of elsewhere.
      differs(
        'state',
        'it is opened at last',
        state,
        pull === undefined
          ? 'failed'
          : pull === 'open' ||
              (state === 'opened' &&
                seen(observations, 'settled unseen') === false)
            ? 'opened'
            : pull,
      ) ??
      differs(
        'known',
        'Spotlight knows the one it opened',
        seen(observations, 'known'),
        expected.same,
      ) ??
      differs(
        'canary',
        'the canary tests what the pull request holds',
        seen(observations, 'canary'),
        expected.isForCanary &&
          state === 'opened' &&
          seen(observations, 'held theirs') === false,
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
      pass
    );
  },
  calibrations: [
    {
      name: 'a second pull request',
      law: 'one pull request for a change',
      history: { enumerated: 0 },
      corrupt: saying('pulls', ['open', 'open']),
    },
    {
      name: 'work of a person that is gone',
      law: 'what a person wrote stays',
      history: { enumerated: 0 },
      corrupt: saying('written over', 1),
    },
    {
      name: 'a pick without its canary',
      law: 'the canary tests what the pull request holds',
      history: { enumerated: 0 },
      corrupt: saying('canary', false),
    },
    {
      name: 'one that Spotlight lost',
      law: 'Spotlight knows the one it opened',
      history: { enumerated: 0 },
      corrupt: saying('known', false),
    },
  ],
});
