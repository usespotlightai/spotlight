import type { StationTheme } from '@replays/application/ports/station-themes.port';
import { JudgeProposals } from '@replays/application/services/judge-proposals.service';
import { InMemoryChangeJudgings } from '@replays/application/services/judgings.fake-spec';
import {
  calibrationsFor,
  CLOCK,
  FakeSuppliers,
  IDS,
  InMemoryConfigPullRequests,
  InMemoryReplays,
  QUIET,
  TRANSACTION,
  withAcceptedChanges,
} from '@replays/application/services/replays.fake-spec';
import { UncorrectedRuns } from '@replays/application/services/uncorrected-runs.service';
import { OwnWorkJudgment } from '@replays/domain/aggregates/own-work-judgment.aggregate';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { NoJudgeDraftError } from '@replays/domain/exceptions/no-judge-draft.error';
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
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { beforeEach, describe, expect, it } from 'vitest';

const SET = aSet(12);

const REFUSING = CalibrationStandard.of({});

const WORKS = 'The change does what the task asks.';

const NOTE = 'The note says how the team will know when it fails.';

const LIVE = candidateOf(
  'live',
  'candidate_live',
  JudgeCriteria.of({ claims: [WORKS, NOTE] }),
);

// qa-tidepool's API station: a maintenance pattern names what people sent back the work the judge passed (R11-P2-93).
const SPEC: StationTheme = {
  id: 'pat_spec',
  key: 'api-spec-not-updated',
  summary:
    'The agent skipped updating the hand-written API spec file (openapi.yaml) for the changed endpoints.',
  surfaced: true,
  corrections: ['task_1', 'task_2', 'task_3'].map((taskId) => ({
    taskId,
    at: NOW,
  })),
};

// A replay of the whole set run twice, by the live config and its judge.
const liveReplay = () => {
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

  return started;
};

let memory: InMemoryReplays;
let suppliers: FakeSuppliers;
let pullRequests: InMemoryConfigPullRequests;
let themes: readonly StationTheme[];

const verdictOf = (met: boolean, reason = 'The note names no signal.') =>
  JudgeVerdict.of({
    reference: true,
    claimResults: [true, met],
    claims: [WORKS, NOTE],
    passThreshold: 1,
    model: 'judge/model',
    reasons: met ? [] : [{ text: reason, steps: [1], hunks: [], claim: 1 }],
    guidance: null,
  });

const proposals = () =>
  new JudgeProposals(
    memory.proposalRepository,
    memory.setRepository,
    memory.replayRepository,
    calibrationsFor(memory, suppliers, REFUSING),
    new UncorrectedRuns(suppliers.insights, suppliers.corrections),
    suppliers.configs,
    { at: async () => themes },
    {
      of: async () => {
        throw new Error('A draft reads no month');
      },
    },
    pullRequests,
    memory.searchRepository,
    new InMemoryChangeJudgings(),
    suppliers.lines,
    {
      notify: async () => {},
      advise: async () => {},
      adviseUntilEnded: async () => {},
      endAdvice: async () => {},
    },
    { sha256: (text: string) => text },
    IDS,
    CLOCK,
    TRANSACTION,
    QUIET,
    { judgeOf: async () => null },
    true,
    memory.ownWorkRepository,
    {
      atStation: async () => null,
      atLine: async () => [],
      record: async () => {},
      clearAtStation: async () => {},
      clearAtLine: async () => {},
      clearOfTeam: async () => {},
    },
  );

// The judge's verdict on the own work of first runs people sent back: it passes those named.
const ownWorkJudged = async (
  originals: readonly string[],
  passing: readonly string[],
) => {
  for (const each of originals) {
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
      }).judged(verdictOf(passing.includes(each))),
    );
  }
};

beforeEach(async () => {
  memory = new InMemoryReplays();
  suppliers = new FakeSuppliers();
  pullRequests = new InMemoryConfigPullRequests();
  themes = [];
  withAcceptedChanges(suppliers.insights, SET);
  suppliers.lines.threshold = ReplayThreshold.of({
    maxRegressions: 0,
    ceiling: 50,
    currency: 'USD',
    minGain: 0.05,
  });
  await memory.setRepository.add(SET);
  await memory.candidateRepository.add(LIVE);
  suppliers.candidates.live = async () => ({
    lineKey: 'delivery',
    fingerprint: FINGERPRINT,
    agentFingerprint: FINGERPRINT,
    scoring: LIVE.scoring,
    hashes: LIVE_HASHES,
  });
});

describe('JudgeProposals drafts what a person can take instead of a judge search (R11-P2-93, R11-P2-97)', () => {
  it('names the sent-back runs the judge passed and the pattern people sent them back for, and drafts its claim', async () => {
    const sentBack = [...Array(9).keys()].map((each) => `original_${each}`);

    for (const each of sentBack) {
      suppliers.corrections.corrected.add(each);
    }
    themes = [SPEC];
    await memory.replayRepository.add(
      replayedAs(liveReplay(), () => 'completed'),
    );
    await ownWorkJudged(sentBack, sentBack.slice(1));

    const drafted = await proposals().draftAt(SET);

    expect(drafted?.taken).toBeNull();
    expect(drafted?.draft.accepted).toBeNull();
    expect(drafted?.draft.sentBack).toMatchObject({
      theme: { id: 'pat_spec' },
      corrected: 3,
      claim:
        'The change updates the hand-written API spec file (openapi.yaml) for the changed endpoints.',
    });
    expect(
      drafted?.draft.sentBack?.passed.map((each) => each.value).sort(),
    ).toEqual(sentBack.slice(1).sort());
  });

  it('rewords the claim the judge fails accepted work on, from its own reasons, with no proof to fund', async () => {
    await memory.replayRepository.add(
      replayedAs(
        liveReplay(),
        () => 'completed',
        1,
        'USD',
        (original) =>
          Number(original.split('_')[1]) < 6
            ? verdictOf(false, 'The task fixes a typo; nothing to monitor.')
            : verdictOf(true),
      ),
    );

    const drafted = await proposals().draftAt(SET);

    expect(drafted?.draft.sentBack).toBeNull();
    expect(drafted?.draft.accepted).toMatchObject({
      claim: NOTE,
      rewrite:
        'The note says how the team will know when it fails, where the task asks for it.',
      reasons: ['The task fixes a typo; nothing to monitor.'],
    });
    expect(drafted?.draft.accepted?.failed).toHaveLength(6);
  });

  it('opens the draft as a config pull request in the person’s name once, and finds it again', async () => {
    await memory.replayRepository.add(
      replayedAs(
        liveReplay(),
        () => 'completed',
        1,
        'USD',
        (original) =>
          verdictOf(Number(original.split('_')[1]) >= 6, 'No signal named.'),
      ),
    );

    const sent = await proposals().draftSentByAPerson(SET, BY);
    const again = await proposals().draftSentByAPerson(SET, BY);

    expect(sent.isDraft).toBe(true);
    expect(sent.proposedClaims).toEqual([
      WORKS,
      'The note says how the team will know when it fails, where the task asks for it.',
    ]);
    expect(sent.estimate.amount).toBe(0);
    expect(again.id.equals(sent.id)).toBe(true);
    expect(pullRequests.stored.size).toBe(1);
    expect(
      [...pullRequests.stored.values()][0]?.judgeProposalId?.equals(sent.id),
    ).toBe(true);
    expect((await proposals().draftAt(SET))?.taken?.id.equals(sent.id)).toBe(
      true,
    );
  });

  it('drafts nothing while replays track live runs', async () => {
    await memory.replayRepository.add(
      replayedAs(
        liveReplay(),
        () => 'completed',
        1,
        'USD',
        () => verdictOf(true),
      ),
    );

    expect(await proposals().draftAt(SET)).toBeNull();
    await expect(proposals().draftSentByAPerson(SET, BY)).rejects.toThrow(
      NoJudgeDraftError,
    );
  });
});
