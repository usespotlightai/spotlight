import type { ReplayedStation } from '@replays/domain/aggregates/replay-set.aggregate';
import { StationCalibrationChanged } from '@replays/domain/events/station-calibration-changed.event';
import type { PassRule } from '@replays/domain/services/accepted-pass-rule';
import {
  type CalibrationFigures,
  isEnoughToCalibrate,
  readsEitherSide,
} from '@replays/domain/services/replay-calibration';
import type { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import type { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';

interface State {
  readonly station: ReplayedStation;
  readonly setId: ReplaySetId;
  readonly fingerprint: StationFingerprint;
  // The config without its judge; null on readings from before it was kept.
  readonly agentFingerprint: StationFingerprint | null;
  readonly rubricVersion: RubricVersion | null;
  readonly replayId: ReplayId;
  readonly figures: CalibrationFigures;
  readonly passRule: PassRule | null;
  readonly measuredAt: Date;
  readonly version: number;
}

export interface CalibrationMeasure {
  readonly replayId: ReplayId;
  readonly figures: CalibrationFigures;
  readonly passRule?: PassRule | null;
  readonly at: Date;
}

const isCount = (value: number): boolean =>
  Number.isInteger(value) && value >= 0;

// How replay of a station's live config tracked live acceptance, for one
// config and rubric: refreshed by each replay that measures it.
export class StationCalibration extends EventRecorder {
  private constructor(
    private readonly state: State,
    readonly isDeleted = false,
  ) {
    super();
  }

  static measured(
    input: Omit<
      State,
      | 'agentFingerprint'
      | 'replayId'
      | 'figures'
      | 'passRule'
      | 'measuredAt'
      | 'version'
    > &
      CalibrationMeasure & {
        readonly agentFingerprint?: StationFingerprint | null;
      },
  ): StationCalibration {
    return StationCalibration.rehydrate({
      station: input.station,
      setId: input.setId,
      fingerprint: input.fingerprint,
      agentFingerprint: input.agentFingerprint ?? null,
      rubricVersion: input.rubricVersion,
      replayId: input.replayId,
      figures: input.figures,
      passRule: input.passRule ?? null,
      measuredAt: input.at,
      version: 0,
    }).changed();
  }

  static rehydrate(state: State): StationCalibration {
    const { figures } = state;

    if (
      ![
        figures.runs,
        figures.succeeded,
        figures.pairedTasks,
        figures.discordantTasks,
        figures.distinctPairedTasks,
        figures.uncorrectedTasks,
        figures.sentBackRuns,
        figures.sentBackSucceeded,
        figures.sentBackTasks,
        figures.referenceMisses,
        figures.unreachedRuns,
        figures.conflictOnlyRuns,
        ...figures.missedClaims.map((each) => each.failed),
      ].every(isCount) ||
      figures.succeeded > figures.runs ||
      figures.uncorrectedTasks > figures.runs ||
      figures.sentBackSucceeded > figures.sentBackRuns ||
      figures.sentBackTasks > figures.sentBackRuns ||
      figures.missedClaims.some(
        (each) => each.failed > figures.runs - figures.succeeded,
      ) ||
      figures.referenceMisses > figures.runs - figures.succeeded ||
      figures.discordantTasks > figures.pairedTasks ||
      figures.distinctPairedTasks > figures.pairedTasks ||
      (figures.distinctPairedTasks === 0 && figures.pairedTasks > 0)
    ) {
      throw new InconsistentStateError(
        'station calibration',
        'counts more successes, tasks, missed claims, reference misses or discordant tasks than it measured',
      );
    }

    if (state.passRule && !fitsFigures(state.passRule, figures)) {
      throw new InconsistentStateError(
        'station calibration',
        'derives its pass rule from runs it did not score',
      );
    }

    return new StationCalibration(state);
  }

  get station(): ReplayedStation {
    return this.state.station;
  }

  get setId(): ReplaySetId {
    return this.state.setId;
  }

  get fingerprint(): StationFingerprint {
    return this.state.fingerprint;
  }

  get agentFingerprint(): StationFingerprint | null {
    return this.state.agentFingerprint;
  }

  // Read under the same agent as a config whose judge alone differs from the one it read.
  isUnderPreviousJudgeOf(live: {
    readonly fingerprint: StationFingerprint;
    readonly agentFingerprint: StationFingerprint;
  }): boolean {
    return (
      !this.state.fingerprint.equals(live.fingerprint) &&
      this.state.agentFingerprint?.equals(live.agentFingerprint) === true
    );
  }

  get rubricVersion(): RubricVersion | null {
    return this.state.rubricVersion;
  }

  get replayId(): ReplayId {
    return this.state.replayId;
  }

  get figures(): CalibrationFigures {
    return this.state.figures;
  }

  // The pass threshold replays of the accepted tasks point to, beside the
  // one the station's judge holds now.
  get passRule(): PassRule | null {
    return this.state.passRule;
  }

  get measuredAt(): Date {
    return this.state.measuredAt;
  }

  get version(): number {
    return this.state.version;
  }

  delete(): StationCalibration {
    return new StationCalibration(this.state, true).changed();
  }

  // A newer reading replaces this one, unless it paired too few tasks, or
  // read too few on either side, to say anything and this one did not. A
  // reading pools every replay of the config, growths with what they grow.
  remeasured(
    measure: CalibrationMeasure,
    standard: CalibrationStandard,
  ): StationCalibration {
    if (
      measure.replayId.equals(this.state.replayId)
        ? sameFigures(measure.figures, this.state.figures) &&
          samePassRule(measure.passRule ?? null, this.state.passRule)
        : measure.at < this.state.measuredAt ||
          (!readsAnything(measure.figures, standard) &&
            readsAnything(this.state.figures, standard))
    ) {
      return this;
    }

    return StationCalibration.rehydrate({
      ...this.state,
      replayId: measure.replayId,
      figures: measure.figures,
      passRule: measure.passRule ?? null,
      measuredAt: measure.at,
    }).changed();
  }

  private changed(): StationCalibration {
    this.record(
      new StationCalibrationChanged(
        this.state.station.workspaceId,
        this.state.station.lineId,
        this.state.station.stationId,
      ),
    );

    return this;
  }
}

const readsAnything = (
  figures: CalibrationFigures,
  standard: CalibrationStandard,
): boolean =>
  isEnoughToCalibrate(figures, standard) && readsEitherSide(figures, standard);

const fitsFigures = (rule: PassRule, figures: CalibrationFigures) =>
  [rule.matchedRuns, ...rule.claimsMet, rule.succeededAtThreshold ?? 0].every(
    isCount,
  ) &&
  rule.claimsMet.length === rule.claims &&
  rule.matchedRuns <= figures.runs &&
  rule.claimsMet.every((met) => met <= rule.matchedRuns) &&
  (rule.succeededAtThreshold ?? 0) <= figures.runs &&
  (rule.passThreshold === null) === (rule.succeededAtThreshold === null);

const samePassRule = (one: PassRule | null, other: PassRule | null) =>
  one === null || other === null
    ? one === other
    : one.claims === other.claims &&
      one.matchedRuns === other.matchedRuns &&
      one.passThreshold === other.passThreshold &&
      one.succeededAtThreshold === other.succeededAtThreshold &&
      one.claimsMet.length === other.claimsMet.length &&
      one.claimsMet.every((met, at) => met === other.claimsMet[at]);

const sameFigures = (one: CalibrationFigures, other: CalibrationFigures) =>
  one.runs === other.runs &&
  one.succeeded === other.succeeded &&
  one.uncorrectedTasks === other.uncorrectedTasks &&
  one.pairedTasks === other.pairedTasks &&
  one.distinctPairedTasks === other.distinctPairedTasks &&
  one.discordantTasks === other.discordantTasks &&
  one.sentBackRuns === other.sentBackRuns &&
  one.sentBackSucceeded === other.sentBackSucceeded &&
  one.sentBackTasks === other.sentBackTasks &&
  one.sentBackMeasure === other.sentBackMeasure &&
  one.referenceMisses === other.referenceMisses &&
  one.unreachedRuns === other.unreachedRuns &&
  one.conflictOnlyRuns === other.conflictOnlyRuns &&
  one.missedClaims.length === other.missedClaims.length &&
  one.missedClaims.every(
    (each, at) =>
      each.claim === other.missedClaims[at]?.claim &&
      each.failed === other.missedClaims[at]?.failed &&
      each.mustHold === other.missedClaims[at]?.mustHold,
  );
