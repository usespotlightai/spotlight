import { InvalidPatternError } from '@maintenance/domain/exceptions/invalid-pattern.error';
import {
  USAGE_DETECTOR_RULES,
  type UsageDetector,
  type UsageSubject,
} from '@maintenance/domain/value-objects/usage-detector';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export const MAX_FINDING_EXAMPLES = 3;

const MAX_FINDING_FACTS = 12;

export interface UsageMeasure {
  readonly value: number;
  readonly threshold: number;
  readonly unit: string;
  readonly currency: string | null;
}

export interface UsageFact {
  readonly label: string;
  readonly value: string;
}

export interface UsageExample {
  readonly runId: RunId;
  readonly taskId: TaskId;
  readonly note: string;
}

interface UsageFindingAbout {
  readonly kind: Exclude<UsageSubject, 'none'>;
  readonly name: string;
}

export interface UsageFindingParts {
  readonly detector: UsageDetector;
  readonly stationId: StationId;
  readonly subject: string | null;
  readonly summary: string;
  readonly proposal: string | null;
  readonly measure: UsageMeasure;
  readonly runs: number;
  readonly tasks: number;
  readonly from: Date;
  readonly to: Date;
  readonly agentFingerprint: string | null;
  readonly facts: readonly UsageFact[];
  readonly examples: readonly UsageExample[];
}

export const usageKeyOf = (
  detector: UsageDetector,
  stationId: StationId,
  subject: string | null,
): string =>
  subject === null
    ? `usage:${detector}:${stationId.value}`
    : `usage:${detector}:${stationId.value}:${subject}`;

const namedOrNone = (text: string | null): boolean =>
  text === null || nonEmpty(text.trim());

const subjectFits = (parts: UsageFindingParts): boolean => {
  switch (USAGE_DETECTOR_RULES[parts.detector].subject) {
    case 'none':
      return parts.subject === null;
    case 'skill':
      return parts.subject !== null;
    case 'station':
      return parts.subject !== null && parts.subject !== parts.stationId.value;
  }
};

const counted = (count: number): boolean =>
  Number.isSafeInteger(count) && count >= 0;

const sameExamples = (
  a: readonly UsageExample[],
  b: readonly UsageExample[],
): boolean =>
  a.length === b.length &&
  a.every(
    (each, index) =>
      each.runId.equals(b[index].runId) &&
      each.taskId.equals(b[index].taskId) &&
      each.note === b[index].note,
  );

const sameFacts = (a: readonly UsageFact[], b: readonly UsageFact[]): boolean =>
  a.length === b.length &&
  a.every(
    (each, index) =>
      each.label === b[index].label && each.value === b[index].value,
  );

export class UsageFinding implements UsageFindingParts {
  private constructor(
    readonly detector: UsageDetector,
    readonly stationId: StationId,
    readonly subject: string | null,
    readonly summary: string,
    readonly proposal: string | null,
    readonly measure: UsageMeasure,
    readonly runs: number,
    readonly tasks: number,
    readonly from: Date,
    readonly to: Date,
    readonly agentFingerprint: string | null,
    readonly facts: readonly UsageFact[],
    readonly examples: readonly UsageExample[],
  ) {}

  static of(parts: UsageFindingParts): UsageFinding {
    const { measure } = parts;

    if (!nonEmpty(parts.summary.trim())) {
      throw new InvalidPatternError('finding says what it found');
    }

    if (!namedOrNone(parts.subject) || !namedOrNone(parts.proposal)) {
      throw new InvalidPatternError(
        'finding names its subject and its proposed change, or none at all',
      );
    }

    if (!subjectFits(parts)) {
      throw new InvalidPatternError(
        'finding names a subject, such as a skill or a station, exactly when its detector finds one, and never its own station',
      );
    }

    if (
      !Number.isFinite(measure.value) ||
      !Number.isFinite(measure.threshold) ||
      measure.threshold <= 0 ||
      !nonEmpty(measure.unit.trim()) ||
      (measure.currency !== null && !nonEmpty(measure.currency.trim()))
    ) {
      throw new InvalidPatternError(
        'finding measures a number against a positive threshold in a named unit, and names its currency or none at all',
      );
    }

    if (measure.value < measure.threshold) {
      throw new InvalidPatternError(
        'finding is made only when its measure reaches the threshold',
      );
    }

    if (
      ![parts.runs, parts.tasks].every(counted) ||
      parts.tasks < 1 ||
      parts.tasks > parts.runs
    ) {
      throw new InvalidPatternError(
        'finding counts at least one task, and no more tasks than runs',
      );
    }

    if (parts.from.getTime() > parts.to.getTime()) {
      throw new InvalidPatternError('finding starts before it ends');
    }

    if (
      parts.agentFingerprint !== null &&
      !nonEmpty(parts.agentFingerprint.trim())
    ) {
      throw new InvalidPatternError(
        'finding names the agent config of its runs, or none at all',
      );
    }

    if (
      parts.facts.some(
        (each) => !nonEmpty(each.label.trim()) || !nonEmpty(each.value.trim()),
      )
    ) {
      throw new InvalidPatternError(
        'finding gives each fact a label and a value',
      );
    }

    return new UsageFinding(
      parts.detector,
      parts.stationId,
      parts.subject,
      parts.summary,
      parts.proposal,
      { ...measure },
      parts.runs,
      parts.tasks,
      parts.from,
      parts.to,
      parts.agentFingerprint,
      parts.facts.map((each) => ({ ...each })),
      parts.examples.map((each) => ({ ...each })),
    );
  }

  static found(parts: UsageFindingParts): UsageFinding {
    if (parts.facts.length > MAX_FINDING_FACTS) {
      throw new InvalidPatternError(
        `finding lists at most ${MAX_FINDING_FACTS} facts`,
      );
    }

    if (parts.examples.length > MAX_FINDING_EXAMPLES) {
      throw new InvalidPatternError(
        `finding shows at most ${MAX_FINDING_EXAMPLES} example runs`,
      );
    }

    return UsageFinding.of(parts);
  }

  get about(): UsageFindingAbout | null {
    const kind = USAGE_DETECTOR_RULES[this.detector].subject;

    return kind === 'none' || this.subject === null
      ? null
      : { kind, name: this.subject };
  }

  get key(): string {
    return usageKeyOf(this.detector, this.stationId, this.subject);
  }

  withoutTask(taskId: TaskId): UsageFinding {
    const kept = this.examples.filter((each) => !each.taskId.equals(taskId));

    return kept.length === this.examples.length
      ? this
      : UsageFinding.of({
          detector: this.detector,
          stationId: this.stationId,
          subject: this.subject,
          summary: this.summary,
          proposal: this.proposal,
          measure: this.measure,
          runs: this.runs,
          tasks: this.tasks,
          from: this.from,
          to: this.to,
          agentFingerprint: this.agentFingerprint,
          facts: this.facts,
          examples: kept,
        });
  }

  equals(other: UsageFinding): boolean {
    return (
      this.key === other.key &&
      this.summary === other.summary &&
      this.proposal === other.proposal &&
      this.measure.value === other.measure.value &&
      this.measure.threshold === other.measure.threshold &&
      this.measure.unit === other.measure.unit &&
      this.measure.currency === other.measure.currency &&
      this.runs === other.runs &&
      this.tasks === other.tasks &&
      this.from.getTime() === other.from.getTime() &&
      this.to.getTime() === other.to.getTime() &&
      this.agentFingerprint === other.agentFingerprint &&
      sameFacts(this.facts, other.facts) &&
      sameExamples(this.examples, other.examples)
    );
  }
}
