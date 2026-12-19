import { ProposeJudgeDraftHandler } from '@replays/application/commands/handlers/propose-judge-draft.handler';
import { ProposeJudgeDraftCommand } from '@replays/application/commands/propose-judge-draft.command';
import {
  ACTOR,
  accessFor,
  FakeSuppliers,
  InMemoryReplays,
  STATION_VIEW,
} from '@replays/application/services/replays.fake-spec';
import { JudgeProposal } from '@replays/domain/aggregates/judge-proposal.aggregate';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import { NoJudgeDraftError } from '@replays/domain/exceptions/no-judge-draft.error';
import { PullRequestOpenAtStationError } from '@replays/domain/exceptions/pull-request-open-at-station.error';
import { aSet, NOW, STATION } from '@replays/domain/replays.fake-spec';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { JudgeProposalId } from '@replays/domain/value-objects/judge-proposal-id.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { beforeEach, describe, expect, it } from 'vitest';

let memory: InMemoryReplays;
let suppliers: FakeSuppliers;
let taken: { set: ReplaySet; by: ChangeActor }[];

const DRAFT = JudgeProposal.draft({
  id: JudgeProposalId.of('proposal_draft'),
  station: STATION,
  stationKey: 'build',
  setId: aSet().id,
  replayId: ReplayId.of('replay_1'),
  seedCandidateId: CandidateId.of('candidate_live'),
  fingerprint: StationFingerprint.of('a'.repeat(64)),
  rubricVersion: null,
  evidence: 'draft_1',
  claims: ['Adds a test.'],
  passThreshold: 1,
  mustHold: [],
  added: [],
  loosened: [
    {
      claim: 'Adds a test.',
      rewrite: 'Adds a test, where the task asks for it.',
      failed: 4,
      reasons: [],
    },
  ],
  before: figuresOf({
    runs: 10,
    succeeded: 4,
    uncorrectedTasks: 5,
    pairedTasks: 5,
    discordantTasks: 0,
  }),
  pullRequestId: ConfigPullRequestId.of('pr_draft'),
  currency: 'USD',
  at: NOW,
});

const propose = (
  mayPlan = true,
  proposeDraft = async (set: ReplaySet, by: ChangeActor) => {
    taken.push({ set, by });
    return DRAFT;
  },
) =>
  new ProposeJudgeDraftHandler(accessFor(memory, suppliers, mayPlan), {
    proposeDraft,
  }).execute(
    new ProposeJudgeDraftCommand(
      STATION_VIEW.teamId.value,
      STATION.stationId.value,
      ACTOR,
    ),
  );

beforeEach(async () => {
  memory = new InMemoryReplays();
  suppliers = new FakeSuppliers();
  taken = [];
  await memory.setRepository.add(aSet(3));
});

describe('ProposeJudgeDraftHandler (R11-P2-93, R11-P2-97)', () => {
  it('opens the draft in the caller’s name and returns its pull request', async () => {
    expect(await propose()).toEqual({
      outcome: 'proposed',
      pullRequestId: 'pr_draft',
    });
    expect(taken[0]?.set.station.stationId.equals(STATION.stationId)).toBe(
      true,
    );
    expect(taken[0]?.by.actor).toBe(ACTOR);
  });

  it('refuses a caller who may not plan', async () => {
    expect(await propose(false)).toEqual({
      outcome: 'forbidden',
      act: 'plan',
    });
    expect(taken).toEqual([]);
  });

  it('says so when nothing is drafted', async () => {
    await expect(
      propose(true, async () => {
        throw new NoJudgeDraftError(STATION.stationId);
      }),
    ).rejects.toMatchObject({ kind: 'conflict' });
  });

  it('says the line has no source repository, and takes nothing', async () => {
    suppliers.lines.findStation = async () => ({
      ...STATION_VIEW,
      source: null,
    });

    expect(await propose()).toEqual({ outcome: 'no-source' });
    expect(taken).toEqual([]);
  });

  it('says another config pull request is open at the station, in place of a raw error', async () => {
    expect(
      await propose(true, async () => {
        throw new PullRequestOpenAtStationError(STATION.stationId);
      }),
    ).toEqual({ outcome: 'pull-request-open' });
  });
});
