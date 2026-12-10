import { InvalidPatternError } from '@maintenance/domain/exceptions/invalid-pattern.error';
import type {
  FindingProse,
  ProsePart,
} from '@maintenance/domain/value-objects/finding-prose';
import type { UsageDetector } from '@maintenance/domain/value-objects/usage-detector';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type {
  ProseColumn,
  UsageFindingColumn,
} from '@maintenance/infrastructure/persistence/drizzle/schemas/maintenance.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

type Fields = Readonly<Record<string, unknown>>;

const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isText = (value: unknown): value is string => typeof value === 'string';

const isTextOrNone = (value: unknown): value is string | null =>
  value === null || isText(value);

const isNumber = (value: unknown): value is number => typeof value === 'number';

const isInstant = (value: unknown): value is string =>
  isText(value) && !Number.isNaN(Date.parse(value));

const isListOf = <T>(
  value: unknown,
  each: (item: unknown) => item is T,
): value is readonly T[] => Array.isArray(value) && value.every(each);

const isMeasure = (value: unknown): value is UsageFindingColumn['measure'] =>
  isFields(value) &&
  isNumber(value.value) &&
  isNumber(value.threshold) &&
  isText(value.unit) &&
  isTextOrNone(value.currency);

const isFact = (value: unknown): value is UsageFindingColumn['facts'][number] =>
  isFields(value) && isText(value.label) && isText(value.value);

const isExample = (
  value: unknown,
): value is UsageFindingColumn['examples'][number] =>
  isFields(value) &&
  isText(value.runId) &&
  isText(value.taskId) &&
  isInstant(value.beganAt) &&
  isText(value.note) &&
  'output' in value &&
  isTextOrNone(value.output) &&
  (value.steps === undefined || isListOf(value.steps, isNumber)) &&
  (value.failedTests === undefined || isListOf(value.failedTests, isText));

const isNamedTask = (
  value: unknown,
): value is UsageFindingColumn['namedTasks'][number] =>
  isFields(value) && isText(value.taskId) && isText(value.name);

const isConfigCause = (
  value: unknown,
): value is NonNullable<UsageFindingColumn['configCause']> =>
  isFields(value) &&
  ((value.kind === 'prompt' && isText(value.quote)) ||
    (value.kind === 'hand-back' && isText(value.note)));

type ProsePartColumn = ProseColumn['paragraphs'][number][number];

const isProsePart = (value: unknown): value is ProsePartColumn =>
  isFields(value) &&
  (((value.kind === 'text' || value.kind === 'value') && isText(value.text)) ||
    (value.kind === 'station' &&
      isText(value.stationId) &&
      isText(value.name)));

const isParagraph = (value: unknown): value is readonly ProsePartColumn[] =>
  isListOf(value, isProsePart);

const isShare = (value: unknown): value is NonNullable<ProseColumn['share']> =>
  isFields(value) &&
  isText(value.part) &&
  isText(value.rest) &&
  isNumber(value.percent);

const isProse = (value: unknown): value is ProseColumn =>
  isFields(value) &&
  isText(value.headline) &&
  isListOf(value.paragraphs, isParagraph) &&
  (value.share === null || isShare(value.share)) &&
  (value.proposal === null || isParagraph(value.proposal)) &&
  isTextOrNone(value.examplesLead);

const isFindingColumn = (value: unknown): value is UsageFindingColumn =>
  isFields(value) &&
  'subject' in value &&
  isTextOrNone(value.subject) &&
  'proposal' in value &&
  isTextOrNone(value.proposal) &&
  isMeasure(value.measure) &&
  isNumber(value.runs) &&
  isNumber(value.tasks) &&
  isInstant(value.from) &&
  isInstant(value.to) &&
  'agentFingerprint' in value &&
  isTextOrNone(value.agentFingerprint) &&
  isListOf(value.facts, isFact) &&
  isListOf(value.examples, isExample) &&
  (value.targets === undefined || isListOf(value.targets, isText)) &&
  (value.configCause === undefined || isConfigCause(value.configCause)) &&
  (value.prose === undefined || isProse(value.prose)) &&
  isListOf(value.namedTasks, isNamedTask);

const prosePartOf = (part: ProsePartColumn): ProsePart =>
  part.kind === 'station'
    ? {
        kind: 'station',
        stationId: StationId.of(part.stationId),
        name: part.name,
      }
    : { kind: part.kind, text: part.text };

const proseOf = (prose: ProseColumn): FindingProse => ({
  headline: prose.headline,
  paragraphs: prose.paragraphs.map((each) => each.map(prosePartOf)),
  share: prose.share && { ...prose.share },
  proposal: prose.proposal && prose.proposal.map(prosePartOf),
  examplesLead: prose.examplesLead,
});

const prosePartColumnOf = (part: ProsePart): ProsePartColumn =>
  part.kind === 'station'
    ? { kind: 'station', stationId: part.stationId.value, name: part.name }
    : { kind: part.kind, text: part.text };

const proseColumnOf = (prose: FindingProse): ProseColumn => ({
  headline: prose.headline,
  paragraphs: prose.paragraphs.map((each) => each.map(prosePartColumnOf)),
  share: prose.share && { ...prose.share },
  proposal: prose.proposal && prose.proposal.map(prosePartColumnOf),
  examplesLead: prose.examplesLead,
});

const inconsistent = (reason: string): InconsistentStateError =>
  new InconsistentStateError('pattern', reason);

export interface StoredFinding {
  readonly detector: UsageDetector;
  readonly stationId: string;
  readonly summary: string;
  readonly finding: unknown;
}

export const findingOfColumn = (stored: StoredFinding): UsageFinding => {
  const { finding } = stored;

  if (!isFindingColumn(finding)) {
    throw inconsistent('keeps a usage finding of a broken shape');
  }

  try {
    return UsageFinding.of({
      detector: stored.detector,
      stationId: StationId.of(stored.stationId),
      subject: finding.subject,
      summary: stored.summary,
      proposal: finding.proposal,
      measure: finding.measure,
      runs: finding.runs,
      tasks: finding.tasks,
      from: new Date(finding.from),
      to: new Date(finding.to),
      agentFingerprint: finding.agentFingerprint,
      facts: finding.facts,
      examples: finding.examples.map((each) => ({
        runId: RunId.of(each.runId),
        taskId: TaskId.of(each.taskId),
        beganAt: new Date(each.beganAt),
        note: each.note,
        output: each.output,
        steps: each.steps ?? [],
        failedTests: each.failedTests ?? [],
      })),
      namedTasks: finding.namedTasks.map((each) => ({
        taskId: TaskId.of(each.taskId),
        name: each.name,
      })),
      targets: finding.targets ?? [],
      configCause: finding.configCause ?? null,
      prose: finding.prose ? proseOf(finding.prose) : null,
    });
  } catch (error) {
    if (
      error instanceof InvalidPatternError ||
      error instanceof InvalidIdentifierError
    ) {
      throw inconsistent(
        `keeps a usage finding that breaks a rule: ${error.message}`,
      );
    }

    throw error;
  }
};

export const findingColumnOf = (finding: UsageFinding): UsageFindingColumn => ({
  subject: finding.subject,
  proposal: finding.proposal,
  measure: { ...finding.measure },
  runs: finding.runs,
  tasks: finding.tasks,
  from: finding.from.toISOString(),
  to: finding.to.toISOString(),
  agentFingerprint: finding.agentFingerprint,
  facts: finding.facts.map((each) => ({ ...each })),
  examples: finding.examples.map((each) => ({
    runId: each.runId.value,
    taskId: each.taskId.value,
    beganAt: each.beganAt.toISOString(),
    note: each.note,
    output: each.output,
    steps: [...each.steps],
    ...(each.failedTests ? { failedTests: [...each.failedTests] } : {}),
  })),
  namedTasks: finding.namedTasks.map((each) => ({
    taskId: each.taskId.value,
    name: each.name,
  })),
  targets: [...finding.targets],
  ...(finding.configCause ? { configCause: { ...finding.configCause } } : {}),
  ...(finding.prose ? { prose: proseColumnOf(finding.prose) } : {}),
});
