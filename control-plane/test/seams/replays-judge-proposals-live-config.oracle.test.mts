import { JudgeProposals } from '@replays/application/services/judge-proposals.service';
// A judge proposal is about the config it was proved against: what becomes of it when another config goes live first.
//
//   One is held; another config goes live; a person sends the hold  // → refused, and still held; once the config is back, it can be sent
import { InMemoryChangeJudgings } from '@replays/application/services/judgings.fake-spec';
import {
  calibrationsFor,
  FakeSuppliers,
  IDS,
  InMemoryReplays,
  QUIET,
  withAcceptedChanges,
} from '@replays/application/services/replays.fake-spec';
import { UncorrectedRuns } from '@replays/application/services/uncorrected-runs.service';
import { OwnWorkJudgment } from '@replays/domain/aggregates/own-work-judgment.aggregate';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { ConfigPullRequestRequested } from '@replays/domain/events/config-pull-request-requested.event';
import { HeldJudgeProposalOutdatedError } from '@replays/domain/exceptions/held-judge-proposal-outdated.error';
import { NoHeldJudgeProposalError } from '@replays/domain/exceptions/no-held-judge-proposal.error';
import { PullRequestOpenAtStationError } from '@replays/domain/exceptions/pull-request-open-at-station.error';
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
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, upToFourSteps } from './histories';

type Parts = ConstructorParameters<typeof JudgeProposals>;

const SET = aSet(20);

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

// Work people sent back that the judge fails too, with or without the claim a looser judge removes.
const SENT_BACK = [...Array(10).keys()].map((each) => `original_${each}`);

const FAILS_ALL = JudgeVerdict.of({
  reference: true,
  claimResults: [false, false],
  claims: [DOES_THE_TASK, NAMES_A_SIGNAL],
  passThreshold: 1,
  model: 'judge/model',
  reasons: [],
  guidance: null,
});

// What the station is judged by once its rubric changed.
const OTHERWISE_JUDGED = candidateOf(
  'live',
  'candidate_live',
  JudgeCriteria.of({ claims: [DOES_THE_TASK] }),
).scoring;

const ELSEWHERE = StationFingerprint.of('9'.repeat(64));

const STEPS = [
  'another config goes live',
  'another rubric goes live',
  'the config goes live again',
  'one proves',
  'the hourly look',
  'a person sends the hold',
  'somebody else opens a config pull request',
  'the open config pull request closes',
] as const;

type Step = (typeof STEPS)[number];

// The steps in which Spotlight does something. Every step is checked, so a history that goes on after the last of them shows nothing more.
const ACTS: ReadonlySet<Step | undefined> = new Set([
  'the hourly look',
  'a person sends the hold',
]);

// One step longer than the others.
const TWO_PROPOSALS: readonly Step[] = [
  'one proves',
  'the hourly look',
  'the open config pull request closes',
  'one proves',
  'the hourly look',
];

const READINGS = ['no sent-back work', 'sent-back work'] as const;

// What a person who sends is told.
type Answer =
  | 'sent'
  | 'none is held'
  | 'a pull request is open'
  | 'the config changed';

interface State {
  readonly live: boolean;
  readonly held: string | null;
  readonly proving: string | null;
  readonly open: boolean;
  // Who opened each config pull request of a judge proposal.
  readonly opened: readonly string[];
  // The advice that Spotlight holds a looser judge.
  readonly told: boolean;
  readonly proved: number;
  readonly answer: Answer | null;
}

const BEGUN: State = {
  live: true,
  held: 'held_before',
  proving: null,
  open: false,
  opened: [],
  told: true,
  proved: 0,
  answer: null,
};

const looked = (state: State, readsSentBack: boolean): State => {
  const { proving } = state;

  if (proving === null) {
    // A reading is about the live config, so it releases a hold only while that is the one it read.
    return readsSentBack && state.live && state.held !== null
      ? { ...state, held: null, told: false }
      : state;
  }
  if (!state.live) {
    return { ...state, proving: null };
  }
  if (!readsSentBack) {
    return { ...state, proving: null, held: proving, told: true };
  }

  // One config pull request is open at a station at a time, so this one waits.
  return state.open
    ? state
    : {
        ...state,
        proving: null,
        open: true,
        opened: [...state.opened, 'Spotlight'],
      };
};

const answerOf = (state: State): Answer => {
  if (state.held === null) {
    return 'none is held';
  }
  if (state.open) {
    return 'a pull request is open';
  }

  return state.live ? 'sent' : 'the config changed';
};

const after = (from: State, step: Step, readsSentBack: boolean): State => {
  const state = { ...from, answer: null };

  switch (step) {
    case 'another config goes live':
    case 'another rubric goes live':
      return { ...state, live: false };
    case 'the config goes live again':
      return { ...state, live: true };
    case 'one proves':
      return state.proving === null
        ? {
            ...state,
            proving: `proof_${state.proved}`,
            proved: state.proved + 1,
          }
        : state;
    case 'the hourly look':
      return looked(state, readsSentBack);
    case 'a person sends the hold': {
      const answer = answerOf(state);

      return answer === 'sent'
        ? {
            ...state,
            answer,
            held: null,
            told: false,
            open: true,
            opened: [...state.opened, 'a person'],
          }
        : { ...state, answer };
    }
    case 'somebody else opens a config pull request':
      return { ...state, open: true };
    case 'the open config pull request closes':
      return { ...state, open: false };
  }
};

// The team hears once of each proposal that Spotlight opens a pull request for, also at a station that had one before.
const shown = ({ held, proving, opened, told, answer }: State) => ({
  held: held === null ? [] : [held],
  proving,
  opened,
  heard: opened.filter((each) => each === 'Spotlight').length,
  told,
  answer,
});

const refusalOf = (error: unknown): Answer => {
  if (error instanceof NoHeldJudgeProposalError) {
    return 'none is held';
  }
  if (error instanceof PullRequestOpenAtStationError) {
    return 'a pull request is open';
  }
  if (error instanceof HeldJudgeProposalOutdatedError) {
    return 'the config changed';
  }
  throw error;
};

const createdAt = (number: number): Date =>
  new Date(NOW.getTime() - (100 - number) * 60_000);

oracleProperty({
  id: 'replays-judge-proposals-live-config',
  law: {
    statement:
      'Spotlight holds, sends or opens a judge proposal only while the station runs the config it was proved against and judges by the same rubric. One that finishes proving after another config went live is declined and changes nothing else: an earlier hold stays. A person who sends a hold for a config that is not live is refused and told why, and can send it once that config is live again. A reading of work people sent back releases the hold. The team is told that one is held for exactly as long as one is, and hears once of each proposal that Spotlight opens a pull request for.',
    authority:
      "judge-proposals.service.spec.ts: 'releases every hold once a later reading reads work people sent back, and then tells the team none is held'. config-pull-requests.spec.ts: 'stops when the live config moved on from the one the proposal was proved against'. That a hold is refused and a late proof declined is the code's own rule.",
    limits:
      'Steps come one after another, and the live config never changes in the middle of one: a config that goes live between the look and the store, or after a hold was sent and before its pull request opens, is not stopped, and no oracle covers it. A hold for a config that is gone for good stays, and so does the notice about it, until the next hold or a reading of sent-back work. What a stop between a change and its notice leaves behind is not here, nor is what GitHub makes of the pull request.',
  },
  owns: [
    'src/contexts/replays/application/services/judge-proposals.service.ts#JudgeProposals.conclusionOf',
    'src/contexts/replays/application/services/judge-proposals.service.ts#JudgeProposals.isForLive',
    'src/contexts/replays/application/services/judge-proposals.service.ts#JudgeProposals.released',
    'src/contexts/replays/domain/aggregates/judge-proposal.aggregate.ts#JudgeProposal.isFor',
    'src/contexts/replays/domain/aggregates/judge-proposal.aggregate.ts#JudgeProposal.releasedBy',
  ],
  histories: READINGS.flatMap((reading) =>
    upToFourSteps(STEPS, BEGUN, (state, step) =>
      after(state, step, reading === 'sent-back work'),
    )
      .concat([TWO_PROPOSALS])
      .filter(
        (steps) => steps.length === 0 || ACTS.has(steps[steps.length - 1]),
      )
      .map((steps) => ({ reading, steps })),
  ),
  label: ({ reading, steps }) => [`reads ${reading}`, ...steps].join('; '),
  resolve: (history) => history,
  model: ({ reading, steps }) => {
    let state = BEGUN;

    return steps.map((step) => {
      state = after(state, step, reading === 'sent-back work');

      return shown(state);
    });
  },
  driver: noting(async ({ reading, steps }, observe) => {
    let fingerprint = FINGERPRINT;
    let scoring = LIVE.scoring;
    let open = false;
    let told = true;
    let proved = 0;
    const opened: string[] = [];
    // A notice about what the team already heard of is not sent.
    const heard = new Set<string>();
    const memory = new InMemoryReplays();
    const suppliers = new FakeSuppliers();
    const judgings = new InMemoryChangeJudgings(memory.replayRepository);
    const transaction = memory.proposalTransactions();

    withAcceptedChanges(suppliers.insights, SET);
    await memory.setRepository.add(SET);
    await memory.candidateRepository.add(LIVE);
    suppliers.candidates.live = async () => ({
      lineKey: 'delivery',
      fingerprint,
      agentFingerprint: FINGERPRINT,
      scoring,
      hashes: LIVE_HASHES,
    });
    await memory.replayRepository.add(liveReplay());
    if (reading === 'sent-back work') {
      for (const each of SENT_BACK) {
        suppliers.corrections.corrected.add(each);
        await memory.ownWorkRepository.add(
          OwnWorkJudgment.requested({
            replayId: ReplayId.of('replay_live'),
            workspaceId: STATION.workspaceId,
            original: RunId.of(each),
            taskId: TaskId.of(each.replace('original_', 'task_')),
            reference: AcceptedReference.of({
              run: RunId.of(`accepted_${each}`),
              stacks: [],
            }),
            checks: null,
            at: NOW,
          }).judged(FAILS_ALL),
        );
      }
    }

    await memory.proposalRepository.add(
      held(
        aLooserJudge('held_before', createdAt(0), 'replay_before'),
        createdAt(0),
      ),
    );

    const proposals = new JudgeProposals(
      memory.proposalRepository,
      memory.setRepository,
      memory.replayRepository,
      calibrationsFor(memory, suppliers, CalibrationStandard.of({})),
      new UncorrectedRuns(suppliers.insights, suppliers.corrections),
      suppliers.configs,
      { at: async () => [] },
      partial<Parts[7]>({}),
      partial<Parts[8]>({
        openAtStation: async () => open,
        add: async (each) => {
          // As the database keeps one open at a station.
          if (open) {
            throw new PullRequestOpenAtStationError(STATION.stationId);
          }
          open = true;
          opened.push(
            each
              .pullEvents()
              .some(
                (event) =>
                  event instanceof ConfigPullRequestRequested &&
                  event.change.by.actor !== null,
              )
              ? 'a person'
              : 'Spotlight',
          );
        },
      }),
      memory.searchRepository,
      judgings,
      suppliers.lines,
      partial<Parts[12]>({
        advise: async ({ about }) => {
          heard.add(about);
        },
        adviseUntilEnded: async () => {
          told = true;
        },
        endAdvice: async () => {
          told = false;
        },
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

    const states: unknown[] = [];

    for (const step of steps) {
      let answer: Answer | null = null;

      switch (step) {
        case 'another config goes live':
          fingerprint = ELSEWHERE;
          break;
        case 'another rubric goes live':
          scoring = OTHERWISE_JUDGED;
          break;
        case 'the config goes live again':
          fingerprint = FINGERPRINT;
          scoring = LIVE.scoring;
          break;
        case 'one proves':
          if (!(await memory.proposalRepository.provingAt(STATION.stationId))) {
            await memory.proposalRepository.add(
              aLooserJudge(`proof_${proved}`, createdAt(proved + 1)),
            );
            proved += 1;
          }
          break;
        case 'the hourly look':
          await proposals.lookedAgain(SET);
          break;
        case 'a person sends the hold':
          answer = await proposals
            .sentByAPerson(STATION.stationId, BY)
            .then(() => 'sent' as const, refusalOf);
          break;
        case 'somebody else opens a config pull request':
          open = true;
          break;
        case 'the open config pull request closes':
          open = false;
          break;
      }

      states.push({
        held: (
          await memory.proposalRepository.allHeldAt(STATION.stationId)
        ).map((each) => each.id.value),
        proving:
          (await memory.proposalRepository.provingAt(STATION.stationId))?.id
            .value ?? null,
        opened: [...opened],
        heard: heard.size,
        told,
        answer,
      });
    }

    observe('after each step', states);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'after each step',
      'only for the live config',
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
      name: 'a hold is gone',
      law: 'only for the live config',
      history: { enumerated: 1 },
      corrupt: saying('after each step', [
        {
          held: [],
          proving: null,
          opened: [],
          heard: 0,
          told: false,
          answer: null,
        },
      ]),
    },
  ],
});
