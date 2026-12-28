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
import { FollowConfigPullRequests } from '@replays/application/services/follow-config-pull-requests.service';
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
import type { ValidatedCandidate } from '@replays/application/services/station-configs.service';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { JudgeProposal } from '@replays/domain/aggregates/judge-proposal.aggregate';
import { ConfigPullRequestOpened } from '@replays/domain/events/config-pull-request-opened.event';
import { candidateOf, NOW, STATION } from '@replays/domain/replays.fake-spec';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import { JudgeProposalId } from '@replays/domain/value-objects/judge-proposal-id.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { firstOf, lastOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { ConfigHost, type HostPoint, SETTLED_AT } from './config-host';
import { noting, saying, seen } from './histories';
import { pickedSearch, SEED } from './searches-in-memory';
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

const CHANGES = [
  'a pick',
  'a raised ceiling',
  'a revert',
  'judge claims',
] as const;

const CONFIGS = [
  'the config stays',
  'the file stops the change from then on',
  'the live config moves on',
  'the live config has the change',
] as const;

const ON_HOST = [
  'nobody touches it',
  'somebody commits on it',
  'somebody closes it',
  'somebody merges it',
] as const;

interface Lost {
  readonly config: (typeof CONFIGS)[number];
  readonly onHost: (typeof ON_HOST)[number];
}

interface History {
  readonly change: (typeof CHANGES)[number];
  readonly holds: (typeof HOLDS)[number];
  // It was opened, and its number was lost; what comes before Spotlight looks again.
  readonly lost: Lost | null;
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

// A ceiling is raised from whatever is live; the others are for the live config they were proved on. A revert whose fields somebody changed does not wait.
const isOpenedAtLast = ({ change, holds }: History): boolean => {
  switch (holds) {
    case 'nothing':
      return true;
    case 'the file stops it at first':
      return change !== 'a revert';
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

const LOST: readonly History[] = CHANGES.flatMap((change) =>
  CONFIGS.flatMap((config) =>
    ON_HOST.map((onHost) => ({
      change,
      holds: 'nothing' as const,
      lost: { config, onHost },
      incidents: [
        {
          kind: 'its server dies' as const,
          point: 'once it is opened' as const,
        },
      ],
    })),
  ),
);

// Another server kept a commit of its own and died, while the first was about to open the pull request with the commit before it.
const OPENED_WITH_THE_FIRST: History = {
  change: 'a pick',
  holds: 'nothing',
  lost: null,
  incidents: [
    {
      kind: 'another server looks once its claim is over',
      point: 'before it is opened',
    },
    { kind: 'its server dies', point: 'before its branch moves' },
  ],
};

const WITH_INCIDENTS: readonly History[] = CHANGES.flatMap((change) =>
  HOLDS.flatMap((holds) =>
    (holds === 'nothing'
      ? [
          ...ONE,
          ...PAIRED.flatMap((first) => PAIRED.map((second) => [first, second])),
        ]
      : ONE
    ).map((incidents) => ({ change, holds, lost: null, incidents })),
  ),
);

const histories: readonly History[] = [
  ...WITH_INCIDENTS,
  ...LOST,
  OPENED_WITH_THE_FIRST,
];

const PICKED = CandidateId.of('candidate_terse');

const LIVE = StationFingerprint.of('a'.repeat(64));

const TERSE = StationFingerprint.of('e'.repeat(64));

const CLAIMED = StationFingerprint.of('d'.repeat(64));

const MOVED_ON = StationFingerprint.of('c'.repeat(64));

// What the station is told in the configs that differ in that.
const PROMPTS: ReadonlyMap<StationFingerprint, { readonly prompt: string }> =
  new Map([
    [TERSE, { prompt: 'Be terse.' }],
    [MOVED_ON, { prompt: 'Be brief.' }],
  ]);

const LINE = {
  station: STATION,
  stationKey: STATION_VIEW.key,
  lineKey: STATION_VIEW.lineKey,
  source: STATION_VIEW.source,
  at: NOW,
  by: ChangeActor.spotlight(STATION.workspaceId),
};

// What the config is before and after each change; a raised ceiling is no part of it.
const CONFIGS_OF = {
  'a pick': [LIVE, TERSE],
  'a raised ceiling': null,
  'a revert': [TERSE, LIVE],
  'judge claims': [LIVE, CLAIMED],
} as const satisfies Record<
  History['change'],
  readonly [StationFingerprint, StationFingerprint] | null
>;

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

// As one that somebody took back on the code host.
const undone = (merged: ConfigPullRequest): ConfigPullRequest =>
  merged.reverted({ at: NOW, by: null, reason: null });

const isOf = (change: History['change'], kept: ConfigPullRequest): boolean => {
  const configs = CONFIGS_OF[change];

  return configs === null
    ? kept.basedOn !== null && kept.proposing?.equals(kept.basedOn) === true
    : kept.basedOn?.equals(configs[0]) === true &&
        kept.proposing?.equals(configs[1]) === true;
};

oracleProperty({
  id: 'config-pull-requests-opened',
  law: {
    statement:
      'A change to the config of a station that Spotlight wants has one branch and one pull request on the code host, whatever comes between: a server that dies at any step, also once its commit is on the host and before Spotlight kept which it is, a host that fails, an answer that is lost, another server that looks at once or after the claim of the first is over, a file that somebody else changes, a person who closes or merges the pull request before Spotlight knows of it. Within a day it is open, Spotlight knows its number, its id and its last commit, and that commit holds the change on the file as it was read. From then on nothing is written to it. What a person writes on the branch is never written over, also when it repeats the message of the commit of Spotlight, on top of it or in its place: Spotlight then gives the change up, or knows the pull request that is open from it. One that an earlier try opened is known whatever came of the change since: a file that takes it no more, a live config that moved on or has it already, a change that is not needed any more. One that a person closed or merged is known as that, of the time the code host names; no other is opened, nobody is told that it opened, and a merged one is in effect once the live config has it. The files that its commit made count as its own only where the pull request of an earlier try holds the commit that Spotlight kept. A canary tests what the pull request holds: a pick that is meant for one gets it, unless a person wrote on the branch, or settled the pull request, before Spotlight took up the one that an earlier try had opened. A pick that the file stops waits and is opened once the file lets it, unless the live config moved on. A ceiling that the line already pays for, and a pick whose search is gone, open nothing.',
    authority:
      "open-config-pull-requests.service.ts, at CLAIM_MS and at committed; config-pull-requests.spec.ts: 'opens one pull request as Spotlight however often the pick is heard', 'records the pull request a lost answer already opened when it tries again', 'opens a blocked pick once the line is applied or a pull request merges into its repository and the file lets it', 'fails a blocked pick once the live config moved on from the one it was tested against', 'opens nothing once the live ceiling already pays for the start'.",
    limits:
      'One pick, one raise of the replay_check ceiling, one revert or one proposal of judge claims, at one station, of one repository, with at most two things between. The text of the edit is made up here; the edit itself is in the specs of the editor. What a person writes on the branch while the very step that opens the pull request runs, or after it, stops no canary. A canary starts from the route that is kept here, in canary-starts. A raised ceiling is no part of the config of a station, so a merged one counts as in effect at once. A commit from before commits had marks is in the specs. What the next change does with a file that is not known as made is in config-files-prompt-file. A pick whose search, a revert whose pick or judge claims whose proposal were deleted meanwhile are not here: nothing says then what the pull request changes, and it is given up. That Spotlight hears of a close or a merge later is in replays-config-pull-requests. How long a claim lasts is not held: a much shorter one would pass too. Spotlight looks whether its claim still holds before it moves the branch and before it opens the pull request. Not here is a server that then stands still for longer than its claim, before GitHub has done the one step: once another one opened the pull request, the first still moves its branch to a commit with the same change; and when a person closed that pull request meanwhile, or the change was given up for what a person wrote, it opens one that Spotlight does not know. GitHub cannot be asked to do either only while the claim holds.',
  },
  owns: [
    'src/contexts/replays/application/services/open-config-pull-requests.service.ts#OpenConfigPullRequests.processDue',
    'src/contexts/replays/domain/aggregates/config-pull-request.aggregate.ts#ConfigPullRequest.claimed',
    'src/contexts/replays/domain/aggregates/config-pull-request.aggregate.ts#ConfigPullRequest.commit',
    'src/contexts/replays/domain/aggregates/config-pull-request.aggregate.ts#ConfigPullRequest.isStillClaimed',
    'src/contexts/replays/domain/aggregates/config-pull-request.aggregate.ts#ConfigPullRequest.openedAndSettled',
    'src/contexts/replays/domain/aggregates/config-pull-request.aggregate.ts#ConfigPullRequest.holding',
    'src/contexts/replays/domain/aggregates/config-pull-request.aggregate.ts#ConfigPullRequest.withoutMadeFiles',
    'src/contexts/replays/domain/services/canary-route.ts#testingWhatItHolds',
  ],
  histories,
  label: ({ change, holds, lost, incidents }) =>
    [
      change,
      ...(holds === 'nothing' ? [] : [holds]),
      ...incidents.map(({ kind, point }) => `${kind} ${point}`),
      ...(lost ? [lost.config, lost.onHost] : []),
    ].join('; '),
  model: (history) =>
    history.lost
      ? {
          mayBeGivenUp: false,
          branches: 1,
          pulls: [
            history.lost.onHost === 'somebody closes it'
              ? 'closed'
              : history.lost.onHost === 'somebody merges it'
                ? 'merged'
                : 'open',
          ],
          isSettled: false,
          isForCanary: history.change === 'a pick',
          // A ceiling is no part of the config, so nothing of it is waited for.
          isInEffectOnceMerged:
            history.change === 'a raised ceiling' ||
            history.lost.config === 'the live config has the change',
          same: true,
        }
      : isOpenedAtLast(history)
        ? {
            mayBeGivenUp: has(history, TOUCHES),
            branches: 1,
            pulls: ['open'],
            isSettled: has(history, SETTLES),
            isForCanary: history.change === 'a pick',
            isInEffectOnceMerged: history.change === 'a raised ceiling',
            same: true,
          }
        : {
            mayBeGivenUp: false,
            branches: 0,
            pulls: [],
            isSettled: false,
            isForCanary: false,
            isInEffectOnceMerged: false,
            same: true,
          },
  driver: noting(
    async ({ change, holds, lost, incidents }: History, observe) => {
      const memory = new InMemoryReplays();
      const suppliers = new FakeSuppliers();
      const pullRequests = new InMemoryConfigPullRequests();
      const servers = new Servers();
      const left = [...incidents];
      const id = ConfigPullRequestId.of('pr_wanted');
      let isSettledUnseen = false;
      let holdsTheirs = false;
      const keptCommits: (string | null)[] = [];
      let now = NOW;
      let stops = holds.startsWith('the file stops it');
      let stopsForGood = false;
      const clock = { now: () => now, sleep: async () => {} };
      const at = async (
        point: Incident['point'] | HostPoint,
      ): Promise<void> => {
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
      // Each edit puts what it changes in a new file, which no other makes.
      let edits = 0;
      const edited = (content: string): StationSourceEdited => {
        edits += 1;

        const made = `teams/core/prompts/build-${edits}.md`;

        return stops || stopsForGood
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
                { path: made, content: 'As it is told now.' },
              ],
              unchecked: [],
              drifted: [],
              cautions: [],
              leftFiles: [
                {
                  field: 'prompt',
                  path: 'teams/core/prompts/build.md',
                  instead: made,
                },
              ],
              movedComments: [],
            };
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
              madeFilesAt: (station, repository) =>
                pullRequests.madeFilesAt(station, repository),
              save: async (saved) => {
                if (!isClaimed) {
                  isClaimed = true;
                  await at('before it is claimed');
                }

                await pullRequests.save(saved);

                // The one that an earlier try opened, as it stands when Spotlight takes it up.
                if (['opening', 'blocked'].includes(saved.current)) {
                  keptCommits.push(saved.lastCommit);
                }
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
            new FollowConfigPullRequests(
              pullRequests,
              suppliers.configs,
              memory.searchRepository,
              memory.candidateRepository,
              TRANSACTION,
              clock,
            ),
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
            return host.branches.forEach((each) =>
              host.settled(each, 'closed'),
            );
          case 'somebody merges it':
            return host.branches.forEach((each) =>
              host.settled(each, 'merged'),
            );
        }
      };

      const liveIs = async (fingerprint: StationFingerprint): Promise<void> => {
        const live = await liveFrom(suppliers.configs)();

        const { prompt: _prompt, ...others } = live.block.value;

        suppliers.configs.live = async () => ({
          ...live,
          fingerprint,
          block: StationBlock.of({ ...others, ...PROMPTS.get(fingerprint) }),
        });
      };

      suppliers.configs.validate = async () =>
        partial<Extract<ValidatedCandidate, { ok: true }>>({
          ok: true,
          fingerprint: CLAIMED,
        });
      if (change === 'a pick' || change === 'a revert') {
        const search = pickedSearch({
          id: 'search_picked',
          candidateId: PICKED,
          name: 'terse',
        });

        if (
          change === 'a revert' ||
          holds !== 'the change is not needed any more'
        ) {
          memory.searches.set(search.id.value, search);
        }
        for (const each of [
          candidateOf('live', search.seed.candidateId.value),
          candidateOf('searched', PICKED.value, null, null, TERSE, [], {
            prompt: 'Be terse.',
          }),
        ]) {
          memory.candidates.set(each.id.value, each);
        }
        const pick = ConfigPullRequest.pick({
          ...LINE,
          id: change === 'a pick' ? id : ConfigPullRequestId.of('pr_reverted'),
          searchId: search.id,
          candidateId: PICKED,
          candidateName: CandidateName.searched('terse'),
        });

        if (change === 'a pick') {
          await pullRequests.add(pick);
        } else {
          const merged = pick
            .open(
              {
                url: PullRequestUrl.of(
                  'https://github.com/acme/platform/pull/900',
                ),
                number: 900,
                hostId: 1_900,
                repository: Repository.of('acme/platform'),
                basedOn: LIVE,
                proposing: TERSE,
              },
              NOW,
            )
            .recordHostClose({ merged: true, at: NOW })
            .liveSeen({ fingerprint: TERSE, status: null }, NOW);

          await liveIs(TERSE);
          await pullRequests.add(
            ConfigPullRequest.proposeRevert({ ...LINE, id, of: merged }),
          );
          await pullRequests.add(
            holds === 'the change is not needed any more'
              ? undone(merged)
              : merged,
          );
        }
      } else if (change === 'judge claims') {
        const live = await liveFrom(suppliers.configs)();
        const proposal = JudgeProposal.draft({
          id: JudgeProposalId.of('proposal_1'),
          station: STATION,
          stationKey: STATION_VIEW.key,
          setId: ReplaySetId.of('set_1'),
          replayId: SEED,
          seedCandidateId: CandidateId.of('candidate_live'),
          fingerprint: LIVE,
          rubricVersion: live.scoring.rubricVersion,
          evidence: 'draft_1',
          claims: live.scoring.judge.claims,
          passThreshold: live.scoring.judge.passThreshold,
          mustHold: [],
          added: [
            {
              claim: 'The change says why it was made.',
              themes: [
                {
                  key: 'no-reason',
                  summary: 'The change did not say why it was made.',
                  corrections: 6,
                  tasks: 6,
                },
              ],
              mustHold: true,
            },
          ],
          loosened: [],
          before: figuresOf({
            runs: 12,
            succeeded: 12,
            uncorrectedTasks: 6,
            pairedTasks: 12,
            discordantTasks: 0,
          }),
          pullRequestId: id,
          currency: 'USD',
          at: NOW,
        });

        await liveIs(LIVE);
        if (holds !== 'the change is not needed any more') {
          await memory.proposalRepository.add(proposal);
        }
        await pullRequests.add(
          ConfigPullRequest.proposeJudge({
            ...LINE,
            id,
            proposalId: proposal.id,
          }),
        );
      } else {
        suppliers.lines.threshold = thresholdOf(10);
        await pullRequests.add(
          ConfigPullRequest.proposeCeiling({
            id,
            ...LINE,
            raise: present(suppliers.lines.threshold.raiseTo(usd(20.3))),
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
      if (lost) {
        const [branch] = host.branches;

        switch (lost.config) {
          case 'the config stays':
            break;
          case 'the file stops the change from then on':
            stopsForGood = true;
            break;
          case 'the live config moves on':
            await liveIs(MOVED_ON);
            break;
          case 'the live config has the change': {
            const reverted = await pullRequests.find(
              ConfigPullRequestId.of('pr_reverted'),
            );

            suppliers.lines.threshold = thresholdOf(21);
            await liveIs(CONFIGS_OF[change]?.[1] ?? MOVED_ON);
            if (reverted) {
              await pullRequests.save(undone(reverted));
            }
          }
        }
        switch (lost.onHost) {
          case 'nobody touches it':
            break;
          case 'somebody commits on it':
            host.repeated(branch);
            break;
          case 'somebody closes it':
            host.settled(branch, 'closed');
            break;
          case 'somebody merges it':
            host.settled(branch, 'merged');
        }
      }
      await later(3);
      if (holds === 'the file stops it and the live config moves on') {
        await liveIs(MOVED_ON);
      }
      stops = false;
      await later(4);

      const kept = await pullRequests.find(id);
      const [branch] = host.branches;
      const head = branch ? host.headOf(branch) : null;
      const pull = firstOf(host.pulls);

      observe('state', kept?.current ?? 'gone');
      observe('settled unseen', lost !== null || isSettledUnseen);
      observe(
        'settled when',
        kept?.current === 'merged'
          ? kept.mergedAt?.getTime() === SETTLED_AT.getTime()
          : kept?.current !== 'closed' ||
              kept.stateAt?.getTime() === SETTLED_AT.getTime(),
      );
      observe('in effect', kept?.appliedAt instanceof Date);
      observe(
        'told open',
        pullRequests.events.some(
          (each) =>
            each instanceof ConfigPullRequestOpened &&
            each.pullRequestId.equals(id),
        ),
      );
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
              kept.branch === pull.branch &&
              isOf(change, kept)
          : kept?.number === null,
      );
      observe(
        'made files',
        kept === null || kept.madeFiles.length === 0
          ? 'none'
          : head !== null &&
              kept.madeFiles.join(' ') === host.madeBy(head).join(' ')
            ? 'those of its commit'
            : 'those of another commit',
      );
      observe(
        'holds the last kept',
        head !== null && head === lastOf(keptCommits),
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
    },
  ),
  check: ({ lost }, observations, expected): Verdict => {
    const pulls = seen(observations, 'pulls');
    const all: readonly unknown[] = Array.isArray(pulls) ? pulls : [];
    const pull = firstOf(all);
    const state = seen(observations, 'state');
    const made = seen(observations, 'made files');
    const isTheirsMeanwhile =
      lost === null && seen(observations, 'head is theirs') === true;
    const owedFiles =
      seen(observations, 'holds the last kept') === true
        ? 'those of its commit'
        : // Only one that merged counts; and what a person writes while it is being opened leaves the files as they were.
          state === 'failed' || (isTheirsMeanwhile && made !== 'none')
          ? 'those of its commit'
          : 'none';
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
        'settled when',
        'one that a person settled early was settled when GitHub says',
        seen(observations, 'settled when'),
        expected.same,
      ) ??
      differs(
        'told open',
        'only one that is open is told as opened',
        seen(observations, 'told open'),
        state === 'opened',
      ) ??
      differs(
        'in effect',
        'one that merged early is in effect when the live config has it',
        seen(observations, 'in effect'),
        expected.isInEffectOnceMerged && state === 'merged',
      ) ??
      differs(
        'made files',
        'it counts the files of the commit that is in its pull request, and of no other',
        state === 'failed' ? owedFiles : made,
        owedFiles,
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
    {
      name: 'files of a commit that is not in it',
      law: 'it counts the files of the commit that is in its pull request, and of no other',
      history: { enumerated: 0 },
      corrupt: saying('made files', 'those of another commit'),
    },
    {
      name: 'one that is in effect before it merged',
      law: 'one that merged early is in effect when the live config has it',
      history: { enumerated: 0 },
      corrupt: saying('in effect', true),
    },
    {
      name: 'one that is open and nobody hears of',
      law: 'only one that is open is told as opened',
      history: { enumerated: 0 },
      corrupt: saying('told open', false),
    },
  ],
});
