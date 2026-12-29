// Judge proposals that only remove a claim, read on no work people sent back: the ones Spotlight holds.
import { JudgeProposal } from '@replays/domain/aggregates/judge-proposal.aggregate';
import {
  candidateOf,
  FINGERPRINT,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { JudgeProposalId } from '@replays/domain/value-objects/judge-proposal-id.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';

export const DOES_THE_TASK = 'The change does what the task asks.';

export const NAMES_A_SIGNAL =
  'The note says how the team will know when it fails.';

// The rubric the live config with these claims is judged by.
const LIVE_RUBRIC = candidateOf(
  'live',
  'candidate_live',
  JudgeCriteria.of({ claims: [DOES_THE_TASK, NAMES_A_SIGNAL] }),
).scoring.rubricVersion;

const reading = (succeeded: number) =>
  figuresOf({
    runs: 24,
    succeeded,
    uncorrectedTasks: 12,
    pairedTasks: 12,
    discordantTasks: 0,
  });

export const aLooserJudge = (
  id: string,
  createdAt: Date,
  replayId = 'replay_live',
): JudgeProposal =>
  JudgeProposal.start({
    id: JudgeProposalId.of(id),
    station: STATION,
    stationKey: 'implementation',
    setId: ReplaySetId.of('set_1'),
    replayId: ReplayId.of(replayId),
    seedCandidateId: CandidateId.of('candidate_live'),
    fingerprint: FINGERPRINT,
    rubricVersion: LIVE_RUBRIC,
    evidence: id,
    claims: [DOES_THE_TASK, NAMES_A_SIGNAL],
    passThreshold: 1,
    mustHold: [],
    hardened: [],
    added: [],
    removed: [{ claim: NAMES_A_SIGNAL, failed: 24 }],
    tightened: [],
    kept: [],
    toMark: [],
    estimate: Money.of(3.75, 'USD'),
    before: reading(0),
    createdAt,
  });

export const held = (proving: JudgeProposal, at: Date): JudgeProposal =>
  proving.heldOn(
    { before: reading(0), after: reading(24) },
    [],
    CalibrationStandard.of({}),
    at,
  );
