import { JudgeProposals } from '@replays/application/services/judge-proposals.service';
// The looser judge a station holds until a person sends it: one at a time, wherever Spotlight stops.
//
//   A is held; B proves, and Spotlight stops before A ends  // → A is held and B still proves; the next look holds B alone
import { InMemoryChangeJudgings } from '@replays/application/services/judgings.fake-spec';
import {
  calibrationsFor,
  FakeSuppliers,
  IDS,
  InMemoryConfigPullRequests,
  InMemoryReplays,
  QUIET,
  withAcceptedChanges,
} from '@replays/application/services/replays.fake-spec';
import { UncorrectedRuns } from '@replays/application/services/uncorrected-runs.service';
import type { JudgeProposal } from '@replays/domain/aggregates/judge-proposal.aggregate';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import {
  aLooserJudge,
  DOES_THE_TASK,
  held,
  NAMES_A_SIGNAL,
} from '@replays/domain/judge-proposals.fake-spec';
import {
  aSet,
  BY,
  candidateOf,
  FINGERPRINT,
  LIVE_HASHES,
  NOW,
  replayedAs,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import { itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

type Parts = ConstructorParameters<typeof JudgeProposals>;

const SET = aSet(12);

const LIVE = candidateOf(
  'live',
  'candidate_live',
  JudgeCriteria.of({ claims: [DOES_THE_TASK, NAMES_A_SIGNAL] }),
);

// The judge fails every accepted run on the claim a looser judge removes.
const FAILED = JudgeVerdict.of({
  reference: true,
  claimResults: [true, false],
  claims: [DOES_THE_TASK, NAMES_A_SIGNAL],
  passThreshold: 1,
  model: 'judge/model',
  reasons: [
    { text: 'The note names no signal.', steps: [1], hunks: [], claim: 1 },
  ],
  guidance: null,
});

const liveReplay = (): Replay => {
  const started = Replay.start({
    judge: A_TEAM_JUDGE,
    id: ReplayId.of('replay_live'),
    set: SET.snapshot,
    candidate: LIVE.asReplayed,
    baseline: true,
    ceiling: Money.ceiling(100, 'USD'),
    at: NOW,
    by: BY,
    repeats: 2,
  });

  started.pullEvents();

  return replayedAs(
    started,
    () => 'completed',
    1,
    'USD',
    () => FAILED,
  );
};

// A looser judge starts to prove where none does; then Spotlight looks at the station, and may stop as it stores one of them.
const STEPS = {
  'one proves': { proves: true, stopsAt: null },
  'one proves, and Spotlight stops as it holds it': {
    proves: true,
    stopsAt: 'the newer',
  },
  'one proves, and Spotlight stops as it ends the oldest hold': {
    proves: true,
    stopsAt: 'the oldest',
  },
  'one proves on two servers at once': { proves: true, stopsAt: null },
  'the hourly sweep': { proves: false, stopsAt: null },
  'a person sends the newest': { fails: false },
  'a person sends the newest, and its pull request fails': { fails: true },
} as const;

type Step = keyof typeof STEPS;

const NAMES = [
  'one proves',
  'one proves, and Spotlight stops as it holds it',
  'one proves, and Spotlight stops as it ends the oldest hold',
  'one proves on two servers at once',
  'the hourly sweep',
  'a person sends the newest',
  'a person sends the newest, and its pull request fails',
] as const satisfies readonly Step[];

// How many are held at the start: two are from before one hold ended every other.
const STARTS = [0, 1, 2] as const;

const nameOf = (number: number): string => `proposal_${number}`;

const createdAt = (number: number): Date =>
  new Date(NOW.getTime() - (100 - number) * 60_000);

oracleProperty({
  id: 'replays-held-judge-proposals',
  law: {
    statement:
      'A station holds at most one looser judge. A newer hold and the end of every earlier one are stored together or not at all, so where Spotlight stops in between, the station is as it was and the next look finishes. When a person sends the newest, none is held any more; when that fails, all of them still are. Holds from before this rule stay until the next hold or send, which ends them all.',
    authority:
      "judge-proposal.aggregate.ts, supersededBy: 'the station waits on one hold at a time'. judge-claim-proposals.e2e-spec.ts: 'A later calibration that still reads no sent-back work holds the change afresh on it, in place of the earlier hold' (R11-P3-20).",
    limits:
      'Transactions run one after another here. That the database makes the next proof at a station wait for the hold before it: judge-proposal-repository.e2e-spec.ts. A reading of sent-back work, which releases a hold, and what the team is told are not here.',
  },
  owns: [
    'src/contexts/replays/application/services/judge-proposals.service.ts#JudgeProposals.heldInPlaceOfEarlier',
    'src/contexts/replays/application/services/judge-proposals.service.ts#JudgeProposals.sentByAPerson',
    'src/contexts/replays/application/services/judge-proposals.service.ts#JudgeProposals.superseded',
    'src/contexts/replays/domain/aggregates/judge-proposal.aggregate.ts#JudgeProposal.supersededBy',
  ],
  histories: STARTS.flatMap((start) =>
    sequences(NAMES, 3).map((steps) => ({ start, steps })),
  ),
  label: ({ start, steps }) => [`${start} held`, ...steps].join('; '),
  resolve: (history) => history,
  model: ({ start, steps }) => {
    let next = start;
    let waiting = [...Array(start).keys()].map(nameOf).reverse();
    let proving: string | null = null;
    let sent = false;

    return steps.map((name) => {
      const step = STEPS[name];

      if ('fails' in step) {
        // One pull request is open at a station at a time. What a person sends leaves no other to wait for.
        if (!sent && !step.fails && waiting.length > 0) {
          waiting = [];
          sent = true;
        }
      } else {
        if (step.proves && proving === null) {
          proving = nameOf(next);
          next += 1;
        }

        const stops =
          step.stopsAt === 'the newer' ||
          (step.stopsAt === 'the oldest' && waiting.length > 0);

        if (proving !== null && !stops) {
          waiting = [proving];
          proving = null;
        }
      }

      return { held: waiting, proving };
    });
  },
  driver: noting(async ({ start, steps }, observe) => {
    const memory = new InMemoryReplays();
    const suppliers = new FakeSuppliers();
    const judgings = new InMemoryChangeJudgings(memory.replayRepository);
    const pullRequests = new InMemoryConfigPullRequests();
    const transaction = memory.proposalTransactions();

    withAcceptedChanges(suppliers.insights, SET);
    await memory.setRepository.add(SET);
    await memory.candidateRepository.add(LIVE);
    suppliers.candidates.live = async () => ({
      lineKey: 'delivery',
      fingerprint: FINGERPRINT,
      agentFingerprint: FINGERPRINT,
      scoring: LIVE.scoring,
      hashes: LIVE_HASHES,
    });
    await memory.replayRepository.add(liveReplay());

    let next: number = start;

    for (const number of Array(start).keys()) {
      await memory.proposalRepository.add(
        held(aLooserJudge(nameOf(number), createdAt(number)), NOW),
      );
    }

    // A server that stops as it stores that proposal, or that cannot store a pull request.
    const server = (
      stopsAt: JudgeProposal | null,
      pullRequestFails = false,
    ): JudgeProposals =>
      new JudgeProposals(
        {
          ...memory.proposalRepository,
          save: async (each: JudgeProposal) => {
            if (stopsAt?.id.equals(each.id)) {
              throw new Error('Spotlight stopped');
            }
            await memory.proposalRepository.save(each);
          },
        },
        memory.setRepository,
        memory.replayRepository,
        calibrationsFor(memory, suppliers, CalibrationStandard.of({})),
        new UncorrectedRuns(suppliers.insights, suppliers.corrections),
        suppliers.configs,
        { at: async () => [] },
        partial<Parts[7]>({}),
        partial<Parts[8]>({
          openAtStation: (stationId) => pullRequests.openAtStation(stationId),
          add: async (each) => {
            if (pullRequestFails) {
              throw new Error('The pull request failed');
            }
            await pullRequests.add(each);
          },
        }),
        memory.searchRepository,
        judgings,
        suppliers.lines,
        partial<Parts[12]>({
          adviseUntilEnded: async () => undefined,
          endAdvice: async () => undefined,
        }),
        { sha256: (text: string) => text },
        IDS,
        { now: () => NOW, sleep: async () => undefined },
        transaction,
        QUIET,
        { judgeOf: async () => null },
        true,
        memory.ownWorkRepository,
        partial<Parts[21]>({
          record: async () => undefined,
          clearAtStation: async () => undefined,
        }),
        partial<Parts[22]>({}),
      );

    const after: unknown[] = [];

    for (const name of steps) {
      const step = STEPS[name];

      if ('fails' in step) {
        // With none held, or one sent before, a person is told so.
        await server(null, step.fails)
          .sentByAPerson(STATION.stationId, BY)
          .catch(() => undefined);
      } else {
        if (
          step.proves &&
          !(await memory.proposalRepository.provingAt(STATION.stationId))
        ) {
          await memory.proposalRepository.add(
            aLooserJudge(nameOf(next), createdAt(next)),
          );
          next += 1;
        }

        const waiting = await memory.proposalRepository.allHeldAt(
          STATION.stationId,
        );
        const stopsAt =
          step.stopsAt === 'the newer'
            ? await memory.proposalRepository.provingAt(STATION.stationId)
            : step.stopsAt === 'the oldest'
              ? (itemAt(waiting, waiting.length - 1) ?? null)
              : null;

        await Promise.all(
          (name === 'one proves on two servers at once' ? [1, 2] : [1]).map(
            () => server(stopsAt).lookedAgain(SET),
          ),
        );
      }

      after.push({
        held: (
          await memory.proposalRepository.allHeldAt(STATION.stationId)
        ).map((each) => each.id.value),
        proving:
          (await memory.proposalRepository.provingAt(STATION.stationId))?.id
            .value ?? null,
      });
    }

    observe('after each step', after);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'after each step',
      'one held at a time',
      seen(observations, 'after each step'),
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
      name: 'two are held',
      law: 'one held at a time',
      history: { enumerated: 1 },
      corrupt: saying('after each step', [
        { held: ['proposal_1', 'proposal_0'], proving: null },
      ]),
    },
  ],
});
