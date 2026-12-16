import {
  CHANGE_JUDGE,
  type ChangeJudgePort,
} from '@replays/application/ports/change-judge.port';
import {
  JUDGES,
  type JudgesPort,
} from '@replays/application/ports/judges.port';
import { LINES, type LinesPort } from '@replays/application/ports/lines.port';
import { AcceptedChanges } from '@replays/application/services/accepted-changes.service';
import { StationConfigs } from '@replays/application/services/station-configs.service';
import { UncorrectedRuns } from '@replays/application/services/uncorrected-runs.service';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import type { ChangeJudgment } from '@replays/domain/value-objects/change-judgment';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { OWN_WORK_ATTEMPT } from '@replays/domain/value-objects/judging-attempt';
import { JudgingFailure } from '@replays/domain/value-objects/judging-failure.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

import type { JudgedRunFixture, Side } from './fixture';
import type { SemiLiveApp } from './semi-live-app';

/** What the product's judge said of one stored run, against the side its team put it on. */
export interface JudgedRunResult {
  readonly runId: string;
  readonly line: string;
  readonly station: string;
  readonly side: Side;
  // The side the product reads the run on today; a run that moved sides since the fixture was frozen is not judged.
  readonly readSide: Side | null;
  readonly judged: boolean;
  readonly failure: string | null;
  readonly passes: boolean | null;
  readonly reference: boolean | null;
  // The change people accepted is the run's own: a run accepted as it was is its own reference. The product never
  // judges a run against itself (a ChangeJudging refuses it), so such a pass says only that the judge does not fail
  // work against itself; a calibration reads the accepted side on replays.
  readonly selfReference: boolean | null;
  readonly claims: readonly {
    readonly claim: string;
    readonly met: boolean;
    readonly applies: boolean;
  }[];
  readonly reasonsAgainst: readonly string[];
  readonly model: string | null;
  // Tries the judging took: the product tries a failed judging again by its retry rule.
  readonly attempts: number;
}

export interface SideAgreement {
  readonly side: Side;
  readonly judged: number;
  readonly passing: number;
  readonly rate: number | null;
  // The product's calibration bar for the side: at least this share passing for accepted, at most for sent-back.
  readonly bar: number;
  readonly meetsBar: boolean | null;
  readonly unjudged: number;
  // At least half the side's runs it read were judged: a rate on fewer says little, however it reads.
  readonly enough: boolean;
  // Judged runs whose reference is their own change; see JudgedRunResult.selfReference.
  readonly selfReferenced: number;
}

const sideOf = (
  run: string,
  read: {
    readonly uncorrected: ReadonlySet<string>;
    readonly sentBack: ReadonlySet<string>;
  },
): Side | null =>
  read.sentBack.has(run)
    ? 'sent-back'
    : read.uncorrected.has(run)
      ? 'accepted'
      : null;

const unjudged = (
  run: JudgedRunFixture,
  side: Side,
  readSide: Side | null,
  failure: string,
): JudgedRunResult => ({
  runId: run.runId,
  line: run.line,
  station: run.station,
  side,
  readSide,
  judged: false,
  failure,
  passes: null,
  reference: null,
  selfReference: null,
  claims: [],
  reasonsAgainst: [],
  model: null,
  attempts: 0,
});

/**
 * Judges a stored run as a calibration judges the work people sent back (R11-P3-18): the product's change judge, its
 * criteria the station's live judge, on the run's own steps and change against the change people accepted for the task.
 */
export const judgeStoredRun = async (
  app: SemiLiveApp,
  run: JudgedRunFixture,
  side: Side,
): Promise<JudgedRunResult> => {
  const runId = RunId.of(run.runId);
  const uncorrected = app.get<UncorrectedRuns>(UncorrectedRuns);
  const accepted = app.get<AcceptedChanges>(AcceptedChanges);
  const configs = app.get<StationConfigs>(StationConfigs);
  const judge = app.get<ChangeJudgePort>(CHANGE_JUDGE);
  const readSide = sideOf(run.runId, await uncorrected.among([runId]));

  if (readSide !== side) {
    return unjudged(run, side, readSide, 'side-changed');
  }

  const reference = (await accepted.referencesOf([runId])).get(run.runId);
  const live = await configs.live(
    LineId.of(run.lineId),
    StationId.of(run.stationId),
  );

  if (!reference) {
    return unjudged(run, side, readSide, 'no-reference');
  }
  if (!live) {
    return unjudged(run, side, readSide, 'no-station');
  }

  const station = await app
    .get<LinesPort>(LINES)
    .station(LineId.of(run.lineId), StationId.of(run.stationId));
  const reading = station
    ? await app.get<JudgesPort>(JUDGES).of(station.teamId)
    : null;

  if (reading?.status !== 'set') {
    return unjudged(run, side, readSide, 'no-judge');
  }

  const criteria = live.scoring.judge;
  const judged = async (
    attempt: number,
  ): Promise<{ judgment: ChangeJudgment | null; attempts: number }> => {
    const judgment = await judge.judge({
      workspaceId: run.workspaceId,
      judge: reading.judge,
      judgeProfile: reading.profile,
      round: ChangeJudgingRound.of({
        runId,
        judging: OWN_WORK_ATTEMPT,
        attempt,
      }),
      criteria,
      reference: reference.run,
      referenceStacks: reference.stacks,
      guidanceRequested: false,
    });

    if ('status' in judgment) {
      return { judgment: null, attempts: attempt };
    }

    const now = new Date();

    return !judgment.judged &&
      JudgingFailure.of(judgment.failure, now).retry.nextAttemptAt(
        attempt,
        now,
      ) !== null
      ? judged(attempt + 1)
      : { judgment, attempts: attempt };
  };
  const { judgment, attempts } = await judged(1);

  if (!judgment) {
    return unjudged(run, side, readSide, 'waiting');
  }
  if (!judgment.judged) {
    return { ...unjudged(run, side, readSide, judgment.failure), attempts };
  }

  const verdict = JudgeVerdict.of({
    reference: judgment.reference,
    claimResults: judgment.claimResults,
    inapplicable: judgment.inapplicable,
    claims: criteria.claims,
    passThreshold: criteria.passThreshold,
    mustHold: criteria.mustHold,
    model: judgment.model,
    reasons: judgment.reasons,
    guidance: null,
    question: judgment.question,
  });

  return {
    runId: run.runId,
    line: run.line,
    station: run.station,
    side,
    readSide,
    judged: true,
    failure: null,
    passes: verdict.passes,
    reference: verdict.reference,
    selfReference: reference.run.equals(runId),
    claims: criteria.claims.map((claim, at) => ({
      claim,
      met: verdict.claimResults[at] ?? false,
      applies: !verdict.inapplicable.includes(at),
    })),
    reasonsAgainst: verdict.reasonsAgainst.map((each) => each.text),
    model: verdict.model,
    attempts,
  };
};

/** Agreement on one side, read against the product's own calibration bars. */
export const agreementOf = (
  side: Side,
  results: readonly JudgedRunResult[],
): SideAgreement => {
  const standard = CalibrationStandard.of({});
  const judged = results.filter((each) => each.side === side && each.judged);
  const passing = judged.filter((each) => each.passes === true).length;
  const rate = judged.length === 0 ? null : passing / judged.length;
  const bar =
    side === 'accepted' ? standard.minSuccess : standard.maxSentBackSuccess;

  return {
    side,
    judged: judged.length,
    passing,
    rate,
    bar,
    meetsBar:
      rate === null ? null : side === 'accepted' ? rate >= bar : rate <= bar,
    unjudged: results.filter((each) => each.side === side && !each.judged)
      .length,
    selfReferenced: judged.filter((each) => each.selfReference === true).length,
    enough:
      judged.length > 0 &&
      judged.length * 2 >= results.filter((each) => each.side === side).length,
  };
};
