import { InvalidPatternError } from '@maintenance/domain/exceptions/invalid-pattern.error';
import {
  type ConfigCause,
  configCauseFactOf,
  sameConfigCause,
} from '@maintenance/domain/value-objects/config-cause';
import {
  type ConfigPart,
  partOfSubject,
} from '@maintenance/domain/value-objects/config-part';
import {
  cleanedProse,
  keptProse,
  type FindingProse,
  sameProse,
} from '@maintenance/domain/value-objects/finding-prose';
import { withoutHarnessTags } from '@maintenance/domain/value-objects/harness-tags';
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

export const MAX_NAMED_TASKS = 10;

export const MAX_EXAMPLE_STEPS = 20;

export const MAX_FINDING_TARGETS = 30;

const MAX_EXAMPLE_TESTS = 10;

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
  readonly beganAt: Date;
  readonly note: string;
  readonly output: string | null;
  readonly steps: readonly number[];
  readonly failedTests?: readonly string[];
}

export interface NamedTask {
  readonly taskId: TaskId;
  readonly name: string;
}

interface UsageFindingAbout {
  readonly kind:
    | Exclude<UsageSubject, 'none' | 'config-part'>
    | ConfigPart['kind'];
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
  readonly namedTasks: readonly NamedTask[];
  readonly targets?: readonly string[];
  readonly configCause?: ConfigCause | null;
  readonly prose?: FindingProse | null;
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
    case 'config-part':
    case 'check':
    case 'tool':
    case 'memory':
    case 'sequence':
      return parts.subject !== null;
    case 'station':
      return parts.subject !== null && parts.subject !== parts.stationId.value;
  }
};

const counted = (count: number): boolean =>
  Number.isSafeInteger(count) && count >= 0;

const testsOf = (example: UsageExample): readonly string[] =>
  example.failedTests ?? [];

const exampleOf = (example: UsageExample): UsageExample => {
  const { failedTests, ...rest } = example;
  const copied = { ...rest, steps: [...example.steps] };

  return failedTests === undefined || failedTests.length === 0
    ? copied
    : { ...copied, failedTests: [...failedTests] };
};

const sameExamples = (
  a: readonly UsageExample[],
  b: readonly UsageExample[],
): boolean =>
  a.length === b.length &&
  a.every(
    (each, index) =>
      each.runId.equals(b[index].runId) &&
      each.taskId.equals(b[index].taskId) &&
      each.beganAt.getTime() === b[index].beganAt.getTime() &&
      each.note === b[index].note &&
      each.output === b[index].output &&
      each.steps.join() === b[index].steps.join() &&
      testsOf(each).join('\n') === testsOf(b[index]).join('\n'),
  );

const sameFacts = (a: readonly UsageFact[], b: readonly UsageFact[]): boolean =>
  a.length === b.length &&
  a.every(
    (each, index) =>
      each.label === b[index].label && each.value === b[index].value,
  );

const sameNamedTasks = (
  a: readonly NamedTask[],
  b: readonly NamedTask[],
): boolean =>
  a.length === b.length &&
  a.every(
    (each, index) =>
      each.taskId.equals(b[index].taskId) && each.name === b[index].name,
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
    readonly namedTasks: readonly NamedTask[],
    readonly targets: readonly string[],
    readonly configCause: ConfigCause | null,
    readonly prose: FindingProse | null,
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

    if (
      parts.examples.some(
        (each) => each.output !== null && !nonEmpty(each.output.trim()),
      )
    ) {
      throw new InvalidPatternError(
        'finding quotes the output of an example run, or none at all',
      );
    }

    if (
      parts.examples.some(
        (each) =>
          each.steps.length > MAX_EXAMPLE_STEPS ||
          !each.steps.every(
            (step, index) =>
              Number.isSafeInteger(step) &&
              step >= 0 &&
              (index === 0 || step > (each.steps[index - 1] ?? step)),
          ),
      )
    ) {
      throw new InvalidPatternError(
        `finding cites at most ${MAX_EXAMPLE_STEPS} steps of an example run, in order and each once`,
      );
    }

    if (
      parts.examples.some((each) => {
        const tests = testsOf(each);

        return (
          tests.length > MAX_EXAMPLE_TESTS ||
          tests.some((test) => !nonEmpty(test.trim())) ||
          new Set(tests).size !== tests.length
        );
      })
    ) {
      throw new InvalidPatternError(
        `finding names at most ${MAX_EXAMPLE_TESTS} failed tests of an example run, each once`,
      );
    }

    if (
      parts.namedTasks.length > MAX_NAMED_TASKS ||
      parts.namedTasks.length > parts.tasks ||
      parts.namedTasks.some((each) => !nonEmpty(each.name.trim())) ||
      new Set(parts.namedTasks.map((each) => each.taskId.value)).size !==
        parts.namedTasks.length
    ) {
      throw new InvalidPatternError(
        `finding names at most ${MAX_NAMED_TASKS} of its tasks, each once and by a name`,
      );
    }

    const targets = parts.targets ?? [];
    const configCause = parts.configCause ?? null;
    const prose = parts.prose ? keptProse(parts.prose) : null;

    if (
      configCause !== null &&
      !nonEmpty(
        (configCause.kind === 'prompt'
          ? configCause.quote
          : configCause.note
        ).trim(),
      )
    ) {
      throw new InvalidPatternError(
        'finding says what in the station config causes it, or nothing at all',
      );
    }

    if (
      targets.length > MAX_FINDING_TARGETS ||
      targets.some((each) => !nonEmpty(each.trim())) ||
      new Set(targets).size !== targets.length
    ) {
      throw new InvalidPatternError(
        `finding names at most ${MAX_FINDING_TARGETS} things it measured, each once`,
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
      parts.examples.map(exampleOf),
      parts.namedTasks.map((each) => ({ ...each })),
      [...targets],
      configCause,
      prose,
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

    // A detector's summary and facts quote what tools said; the harness's
    // wrappers around it are not what they said. The summary names the
    // pattern and its task, so it is cleaned where a finding is made.
    return UsageFinding.of({
      ...parts,
      summary: withoutHarnessTags(parts.summary),
      facts: parts.facts.flatMap((each) => {
        const value = withoutHarnessTags(each.value);

        return value === '' ? [] : [{ ...each, value }];
      }),
      prose: parts.prose ? cleanedProse(parts.prose) : null,
    });
  }

  get about(): UsageFindingAbout | null {
    const kind = USAGE_DETECTOR_RULES[this.detector].subject;

    if (kind === 'none' || this.subject === null) {
      return null;
    }

    return kind === 'config-part'
      ? partOfSubject(this.subject)
      : { kind, name: this.subject };
  }

  withConfigCause(configCause: ConfigCause | null): UsageFinding {
    return sameConfigCause(this.configCause, configCause)
      ? this
      : UsageFinding.of({ ...this.partsOf(), configCause });
  }

  get shownFacts(): readonly UsageFact[] {
    return this.factsNaming((name) => name);
  }

  /** The facts, then the tasks the finding names, each task name shown by `shown`. */
  factsNaming(shown: (name: string) => string): readonly UsageFact[] {
    const facts = this.configCause
      ? [
          ...this.facts,
          { label: 'Cause', value: configCauseFactOf(this.configCause) },
        ]
      : this.facts;

    if (this.namedTasks.length === 0) {
      return facts;
    }

    const names = this.namedTasks.map((each) => shown(each.name)).join(', ');
    const more = this.tasks - this.namedTasks.length;

    return [
      ...facts,
      {
        label: 'Tasks',
        value: more > 0 ? `${names} and ${more} more` : names,
      },
    ];
  }

  get key(): string {
    return usageKeyOf(this.detector, this.stationId, this.subject);
  }

  withoutTask(taskId: TaskId): UsageFinding {
    const kept = this.examples.filter((each) => !each.taskId.equals(taskId));
    const named = this.namedTasks.filter((each) => !each.taskId.equals(taskId));

    return kept.length === this.examples.length &&
      named.length === this.namedTasks.length
      ? this
      : UsageFinding.of({
          ...this.partsOf(),
          examples: kept,
          namedTasks: named,
        });
  }

  private partsOf(): UsageFindingParts {
    return {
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
      examples: this.examples,
      namedTasks: this.namedTasks,
      targets: this.targets,
      configCause: this.configCause,
      prose: this.prose,
    };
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
      sameExamples(this.examples, other.examples) &&
      sameNamedTasks(this.namedTasks, other.namedTasks) &&
      this.targets.join('\n') === other.targets.join('\n') &&
      sameConfigCause(this.configCause, other.configCause) &&
      sameProse(this.prose, other.prose)
    );
  }
}
