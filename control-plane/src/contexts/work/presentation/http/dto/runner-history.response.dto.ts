import { ApiExtraModels, ApiProperty, getSchemaPath } from '@nestjs/swagger';
import {
  UNKNOWN_USAGE_REASON_FACTS,
  type UnknownUsageReason,
} from '@runs/application/ports/run-usage-reader.port';
import type {
  FileChangeDto,
  HistoryCost,
  HistoryOutcome,
  HistoryRunDto,
  HistoryUsage,
  RunnerHistoryDto,
} from '@work/application/dto/runner-history.dto';
import {
  RUN_HUMAN_ACTION_KINDS,
  type RunHumanActionKind,
} from '@work/application/ports/run-results.port';
import { RunStationConfigResponseDto } from '@work/presentation/http/dto/station-config.response.dto';
import { TaskTraceResponseDto } from '@work/presentation/http/dto/task-trace.response.dto';

export class HistoryPlaceResponseDto {
  @ApiProperty({ example: 'implementation' })
  readonly key: string;

  @ApiProperty({ example: 'Implementation' })
  readonly name: string;

  constructor(from: { key: string; name: string }) {
    this.key = from.key;
    this.name = from.name;
  }
}

export class HistoryConfigResponseDto {
  @ApiProperty({ description: 'The SHA-256 naming this station config' })
  readonly fingerprint: string;

  @ApiProperty({ type: () => RunStationConfigResponseDto })
  readonly config: RunStationConfigResponseDto;

  constructor(from: RunnerHistoryDto['configs'][number]) {
    this.fingerprint = from.fingerprint;
    this.config = new RunStationConfigResponseDto(from.config);
  }
}

export class HistoryRunCostResponseDto {
  @ApiProperty({ example: 0.42 })
  readonly amount: number;

  @ApiProperty({ example: 'USD' })
  readonly currency: string;

  constructor(from: HistoryCost) {
    this.amount = from.amount;
    this.currency = from.currency;
  }
}

class MeasuredHistoryRunUsageResponseDto {
  @ApiProperty({
    enum: [true],
    description: 'Spotlight read what the run used',
  })
  readonly known = true as const;

  @ApiProperty({ nullable: true, type: Number })
  readonly ms: number | null;

  @ApiProperty()
  readonly steps: number;

  @ApiProperty()
  readonly errors: number;

  @ApiProperty({ nullable: true, type: Number })
  readonly contextTokens: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    description:
      'What the run cost: the agent harness and the models its tools called, in one currency',
  })
  readonly totalCost: number | null;

  @ApiProperty({ nullable: true, type: String })
  readonly currency: string | null;

  @ApiProperty({
    type: () => [HistoryRunCostResponseDto],
    description:
      'Every cost the run is known to have, one per currency: the agent harness and the models its tools called',
  })
  readonly spentCosts: HistoryRunCostResponseDto[];

  @ApiProperty({
    description:
      'How many of the run’s model calls have no known cost: harness sessions and metered tool calls',
  })
  readonly unpricedCalls: number;

  constructor(from: Extract<HistoryUsage, { known: true }>) {
    this.ms = from.ms;
    this.steps = from.steps;
    this.errors = from.errors;
    this.contextTokens = from.contextTokens;
    this.totalCost = from.totalCost;
    this.currency = from.currency;
    this.spentCosts = from.spentCosts.map(
      (each) => new HistoryRunCostResponseDto(each),
    );
    this.unpricedCalls = from.unpricedCalls;
  }
}

class UnknownHistoryRunUsageResponseDto {
  @ApiProperty({
    enum: [false],
    description: 'Spotlight could not read what the run used',
  })
  readonly known = false as const;

  @ApiProperty({
    enum: [...UNKNOWN_USAGE_REASON_FACTS],
    description:
      'Why the usage is unknown. journal-unreadable: the run journal could not be read. usage-entry-unreadable: an entry that counts toward usage could not be read. recording-failed: recording the usage failed again and again',
  })
  readonly reason: UnknownUsageReason;

  constructor(reason: UnknownUsageReason) {
    this.reason = reason;
  }
}

type HistoryRunUsageResponseDto =
  | MeasuredHistoryRunUsageResponseDto
  | UnknownHistoryRunUsageResponseDto;

const historyUsageToResponse = (
  usage: HistoryUsage,
): HistoryRunUsageResponseDto =>
  usage.known
    ? new MeasuredHistoryRunUsageResponseDto(usage)
    : new UnknownHistoryRunUsageResponseDto(usage.reason);

export class HistoryHumanActionResponseDto {
  @ApiProperty({ enum: RUN_HUMAN_ACTION_KINDS })
  readonly kind: RunHumanActionKind;

  @ApiProperty({ example: '2026-09-30T10:05:00.000Z' })
  readonly at: string;

  constructor(from: { kind: RunHumanActionKind; at: string }) {
    this.kind = from.kind;
    this.at = from.at;
  }
}

@ApiExtraModels(
  MeasuredHistoryRunUsageResponseDto,
  UnknownHistoryRunUsageResponseDto,
)
export class RunOutcomeResponseDto {
  @ApiProperty({
    enum: [
      'completed',
      'failed',
      'stopped',
      'exhausted',
      'cancelled',
      'superseded',
    ],
  })
  readonly ending: string;

  @ApiProperty({ nullable: true, type: String, example: 'exited' })
  readonly failure: string | null;

  @ApiProperty({
    description:
      'The number of this run at its station on the task: 1 plus the earlier runs there that completed or failed. Every stay at the station counts.',
  })
  readonly runNumber: number;

  @ApiProperty({
    nullable: true,
    oneOf: [
      { $ref: getSchemaPath(MeasuredHistoryRunUsageResponseDto) },
      { $ref: getSchemaPath(UnknownHistoryRunUsageResponseDto) },
    ],
    description:
      'What the run used, or that Spotlight could not read it; null until its usage is recorded',
  })
  readonly usage: HistoryRunUsageResponseDto | null;

  @ApiProperty({
    nullable: true,
    enum: ['passed', 'failed', 'skipped', null],
  })
  readonly checks: string | null;

  @ApiProperty({ nullable: true, type: () => HistoryHumanActionResponseDto })
  readonly humanAction: HistoryHumanActionResponseDto | null;

  @ApiProperty({
    nullable: true,
    enum: ['open', 'merged', 'closed', null],
    description:
      'The combined state of the task’s pull requests: open while one is open, merged when all merged, else closed',
  })
  readonly pullRequestState: string | null;

  constructor(from: HistoryOutcome) {
    this.ending = from.ending;
    this.failure = from.failure;
    this.runNumber = from.runNumber;
    this.usage = from.usage ? historyUsageToResponse(from.usage) : null;
    this.checks = from.checks;
    this.humanAction = from.humanAction
      ? new HistoryHumanActionResponseDto(from.humanAction)
      : null;
    this.pullRequestState = from.pullRequestState;
  }
}

export class FileChangeResponseDto {
  @ApiProperty({ example: 'src/queue.ts' })
  readonly path: string;

  @ApiProperty()
  readonly before: string;

  @ApiProperty()
  readonly after: string;

  @ApiProperty({
    description:
      'The file was too large to send whole; before and after are empty',
  })
  readonly omitted: boolean;

  constructor(from: FileChangeDto) {
    this.path = from.path;
    this.before = from.before;
    this.after = from.after;
    this.omitted = from.omitted;
  }
}

export class HistoryRunResponseDto {
  @ApiProperty()
  readonly runId: string;

  @ApiProperty()
  readonly taskId: string;

  @ApiProperty()
  readonly title: string;

  @ApiProperty({ nullable: true, type: String })
  readonly fingerprint: string | null;

  @ApiProperty({ example: 'completed' })
  readonly state: string;

  @ApiProperty({
    description:
      'The run’s attempt: 1 when it first went on the queue, and 1 more each time it went back on the queue, after its runner lost it or timed out, or when it resumed after a person answered or wrote to it.',
  })
  readonly attempt: number;

  @ApiProperty({ example: 'claude-code' })
  readonly harness: string;

  @ApiProperty()
  readonly startedAt: string;

  @ApiProperty()
  readonly endedAt: string;

  @ApiProperty({ nullable: true, type: () => RunOutcomeResponseDto })
  readonly outcome: RunOutcomeResponseDto | null;

  @ApiProperty({ type: () => [FileChangeResponseDto] })
  readonly changes: FileChangeResponseDto[];

  @ApiProperty({ type: () => TaskTraceResponseDto })
  readonly trace: TaskTraceResponseDto;

  constructor(from: HistoryRunDto, trace: TaskTraceResponseDto) {
    this.runId = from.runId;
    this.taskId = from.taskId;
    this.title = from.title;
    this.fingerprint = from.fingerprint;
    this.state = from.state;
    this.attempt = from.attempt;
    this.harness = from.harness;
    this.startedAt = from.startedAt;
    this.endedAt = from.endedAt;
    this.outcome = from.outcome
      ? new RunOutcomeResponseDto(from.outcome)
      : null;
    this.changes = from.changes.map((each) => new FileChangeResponseDto(each));
    this.trace = trace;
  }
}

export class RunnerHistoryResponseDto {
  @ApiProperty({ type: () => HistoryPlaceResponseDto })
  readonly line: HistoryPlaceResponseDto;

  @ApiProperty({ type: () => HistoryPlaceResponseDto })
  readonly station: HistoryPlaceResponseDto;

  @ApiProperty({ type: () => [HistoryConfigResponseDto] })
  readonly configs: HistoryConfigResponseDto[];

  @ApiProperty({ type: () => [HistoryRunResponseDto] })
  readonly runs: HistoryRunResponseDto[];

  constructor(from: RunnerHistoryDto, runs: HistoryRunResponseDto[]) {
    this.line = new HistoryPlaceResponseDto(from.line);
    this.station = new HistoryPlaceResponseDto(from.station);
    this.configs = from.configs.map(
      (each) => new HistoryConfigResponseDto(each),
    );
    this.runs = runs;
  }
}
