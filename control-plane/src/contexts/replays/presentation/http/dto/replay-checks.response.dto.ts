import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MoneyResponseDto } from '@platform/http/dto/money.response.dto';
import type {
  CheckSideDto,
  CheckPatternDto,
  ReplayCheckDto,
  ReplayProgressDto,
  RunUsageChangeDto,
  RunUsageDto,
  SkippedHookDto,
} from '@replays/application/dto/replay-checks.dto';
import {
  TASK_RESULTS,
  type TaskRow,
  type TaskSide,
} from '@replays/application/dto/task-rows.dto';
import { CHECK_PATTERN_VERDICTS } from '@replays/domain/services/check-pattern-reading';
import { SCORING_FIELDS } from '@replays/domain/services/live-scoring';
import {
  CHECK_RESULTS,
  FAILED_BECAUSE,
  UNDECIDED_BECAUSE,
} from '@replays/domain/services/replay-check-result';
import { MAX_REPEATS } from '@replays/domain/value-objects/replay-repeats';
import { REPLAY_STATES } from '@replays/domain/value-objects/replay-state';
import { REPLAY_STOP_CAUSES } from '@replays/domain/value-objects/replay-stop-cause';
import {
  GainEstimateResponseDto,
  gainResponse,
  intervalResponse,
  RateIntervalResponseDto,
} from '@replays/presentation/http/dto/replays.response.dto';

export class PlannedRefRequestDto {
  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    example: '4f7c2a9e1b3d5f8a0c6e2b4d7f9a1c3e5b8d0f2a',
    description: 'The commit that plans the change',
  })
  readonly commit?: string | null;

  @ApiProperty({
    required: false,
    nullable: true,
    type: Number,
    example: 42,
    description: 'The pull request that plans the change',
  })
  readonly pullRequest?: number | null;
}

const KEYS = (description: string, example: string) =>
  ApiPropertyOptional({ type: [String], example: [example], description });

export class PlannedIntegrationRequestDto {
  @ApiProperty({ example: 'linear' })
  readonly key!: string;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    description:
      'The integration’s definition as the plan would apply it, as the integration resource stores it; none when the plan deletes it',
  })
  readonly definition?: Record<string, unknown> | null;
}

export class PlannedHookRequestDto {
  @ApiProperty({ example: 'notify' })
  readonly key!: string;

  @ApiPropertyOptional({
    type: [String],
    example: ['delivery'],
    description:
      'The lines the hook matches as planned; none matches every line',
  })
  readonly lines?: readonly string[];

  @ApiPropertyOptional({
    type: [String],
    example: ['build'],
    description:
      'The stations the hook matches as planned; none matches every station',
  })
  readonly stations?: readonly string[];

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    description:
      'The hook’s definition as the plan would apply it, as the hook resource stores it; a replay of the planned station runs it in place of the live hook. None when the plan removes the hook or Terraform knows it only after apply',
  })
  readonly definition?: Record<string, unknown> | null;

  @ApiPropertyOptional({
    type: Boolean,
    example: false,
    description: 'Whether the plan removes the hook',
  })
  readonly removed?: boolean;
}

export class PlannedMemorySetRequestDto {
  @ApiPropertyOptional({
    type: String,
    example: 'delivery',
    description:
      'The key of the line the set applies to; none for the team’s set',
  })
  readonly line?: string;

  @ApiPropertyOptional({
    type: String,
    example: 'build',
    description:
      'The key of the station the set applies to; none for a team or line set',
  })
  readonly station?: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    nullable: true,
    example: { 'upload-retries': 'Uploads retry in the request.\n' },
    description:
      'The set’s memory files as the plan would apply them, by name, byte for byte; candidate runs get them in place of the memories that stand at this scope. None when the plan removes the set here',
  })
  readonly files!: Record<string, string> | null;

  @ApiPropertyOptional({
    type: Boolean,
    example: false,
    description:
      'Whether the plan leaves this scope with no memory set; candidate runs then get none of its memories',
  })
  readonly removed?: boolean;
}

export class PlannedChangesRequestDto {
  @KEYS('The names of the workspace secrets the plan changes', 'LINEAR_API_KEY')
  readonly secrets?: readonly string[];

  @KEYS('The keys of the team’s skills the plan changes', 'tdd')
  readonly skills?: readonly string[];

  @KEYS('The keys of the team’s harness profiles the plan changes', 'careful')
  readonly harnessProfiles?: readonly string[];

  @ApiPropertyOptional({
    type: [PlannedIntegrationRequestDto],
    description:
      'The team’s integrations the plan changes, each with its definition as planned',
  })
  readonly integrations?: readonly PlannedIntegrationRequestDto[];

  @ApiPropertyOptional({
    type: [PlannedHookRequestDto],
    description:
      'The team’s hooks the plan changes, each with the lines and stations it matches and its definition as planned',
  })
  readonly hooks?: readonly PlannedHookRequestDto[];

  @ApiPropertyOptional({
    type: [PlannedMemorySetRequestDto],
    description:
      'The team’s memory sets the plan changes that apply at the station, each at most once per scope; candidate runs are briefed with them as planned',
  })
  readonly memories?: readonly PlannedMemorySetRequestDto[];
}

export class StartReplayCheckRequestDto {
  @ApiProperty({ example: '3f7a2c9e-5d18-4b6a-8e2f-1c9d7b4a6e03' })
  readonly lineId!: string;

  @ApiProperty({ example: 'build' })
  readonly stationKey!: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description:
      'The station block as the plan would apply it, as the line resource stores a station; its check, judge, diffs and runners are replaced by the live station’s, since a planned change is scored as, and runs where, the live station does',
    example: {
      key: 'build',
      name: 'Build',
      kind: 'work',
      harness: 'claude-code',
      prompt: 'Build it, then drain the queue.',
      passesTo: ['ship'],
    },
  })
  readonly station!: Record<string, unknown>;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description:
      'The line’s settings that change how its stations run, as the plan would apply them: its repositories, each with its image and setup, as the line resource stores them',
    example: { repositories: [{ name: 'acme/api', setup: 'npm ci' }] },
  })
  readonly line?: Record<string, unknown>;

  @ApiPropertyOptional({
    type: PlannedChangesRequestDto,
    description:
      'What else the plan creates, changes or deletes for the station’s team; when the station depends on one of them, the check answers dependency-changed, since a replay uses only what is live; memory sets, and run.starting hooks whose steps call only read-only tools, are the exceptions, which candidate runs replay as planned',
  })
  readonly changed?: PlannedChangesRequestDto;

  @ApiProperty({ type: PlannedRefRequestDto, required: false })
  readonly reference?: PlannedRefRequestDto;

  @ApiProperty({
    required: false,
    example: 1,
    minimum: 1,
    maximum: MAX_REPEATS,
    description:
      'How many times the check replays each run of the set, 1 when left out; the line’s ceiling covers all of them',
  })
  readonly repeats?: number;
}

export class ReplayCheckThresholdResponseDto {
  @ApiProperty({
    example: 0,
    description:
      'How many tasks the change may regress on and still pass, taken from the live line’s replay_check when the check started',
  })
  readonly maxRegressions: number;

  @ApiProperty({
    example: 0.05,
    description:
      'The smallest gain in success the live line’s replay_check counts as real, when the check started',
  })
  readonly minGain: number;

  @ApiProperty({
    type: MoneyResponseDto,
    description:
      'The most each replay of the check may spend: the replay of the planned change and, when the set has no baseline of the live config yet, the baseline replay the check starts, each up to this ceiling on its own; a baseline already there costs the check nothing. A replay at its ceiling starts no more runs, though runs already going finish, so it may end a little over it',
  })
  readonly ceiling: MoneyResponseDto;

  @ApiProperty({
    type: MoneyResponseDto,
    nullable: true,
    description:
      'What a run that reports no price, or a price in another currency, counts against the ceiling: the ceiling shared out over the set’s runs; null once the replay is gone',
  })
  readonly unpricedRun: MoneyResponseDto | null;

  constructor(threshold: ReplayCheckDto['threshold']) {
    this.maxRegressions = threshold.maxRegressions;
    this.minGain = threshold.minGain;
    this.ceiling = new MoneyResponseDto(threshold.ceiling);
    this.unpricedRun =
      threshold.unpricedRun && new MoneyResponseDto(threshold.unpricedRun);
  }
}

export class ReplayCheckRefResponseDto {
  @ApiProperty({ nullable: true, type: String })
  readonly commit: string | null;

  @ApiProperty({ nullable: true, type: Number })
  readonly pullRequest: number | null;

  constructor(reference: ReplayCheckDto['reference']) {
    this.commit = reference.commit;
    this.pullRequest = reference.pullRequest;
  }
}

export class SkippedHookResponseDto {
  @ApiProperty({ example: 'ci-brief' })
  readonly hook: string;

  @ApiProperty({
    example:
      'Step open-ticket calls linear.create-issue, which is not read-only.',
  })
  readonly because: string;

  constructor(skipped: SkippedHookDto) {
    this.hook = skipped.hook;
    this.because = skipped.because;
  }
}

export class RunUsageResponseDto {
  @ApiProperty({
    description:
      'Ended runs of this side whose usage is recorded, runs whose usage is unknown included',
  })
  readonly runs: number;

  @ApiProperty({
    description:
      'Runs of this side priced in the check’s currency, which totalCost and meteredCost are the mean of',
  })
  readonly pricedRuns: number;

  @ApiProperty({
    type: MoneyResponseDto,
    nullable: true,
    description:
      'Mean cost of a priced run: harness and metered tool calls, in the check’s currency',
  })
  readonly totalCost: MoneyResponseDto | null;

  @ApiProperty({
    type: MoneyResponseDto,
    nullable: true,
    description: 'Mean cost of the metered tool calls of a run',
  })
  readonly meteredCost: MoneyResponseDto | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    description:
      'Mean harness tokens of a run that reported them, cache tokens included',
  })
  readonly tokens: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Mean wall time of a run that reported it, in milliseconds',
  })
  readonly ms: number | null;

  constructor(usage: RunUsageDto) {
    this.runs = usage.runs;
    this.pricedRuns = usage.pricedRuns;
    this.totalCost = usage.totalCost && new MoneyResponseDto(usage.totalCost);
    this.meteredCost =
      usage.meteredCost && new MoneyResponseDto(usage.meteredCost);
    this.tokens = usage.tokens;
    this.ms = usage.ms;
  }
}

export class RunUsageChangeResponseDto {
  @ApiProperty({
    type: MoneyResponseDto,
    nullable: true,
    description:
      'Mean run cost of the candidate less the baseline; negative when the candidate costs less. Null when a run with usage on either side has no known price in the check’s currency, as the means would then cover different runs',
  })
  readonly totalCost: MoneyResponseDto | null;

  @ApiProperty({
    type: MoneyResponseDto,
    nullable: true,
    description:
      'Mean metered tool cost of the candidate less the baseline. Null when totalCost is null for the same reason',
  })
  readonly meteredCost: MoneyResponseDto | null;

  @ApiProperty({ nullable: true, type: Number })
  readonly tokens: number | null;

  @ApiProperty({ nullable: true, type: Number })
  readonly ms: number | null;

  constructor(change: RunUsageChangeDto) {
    this.totalCost = change.totalCost && new MoneyResponseDto(change.totalCost);
    this.meteredCost =
      change.meteredCost && new MoneyResponseDto(change.meteredCost);
    this.tokens = change.tokens;
    this.ms = change.ms;
  }
}

export class ReplayProgressResponseDto {
  @ApiProperty({
    description: 'Replay runs planned, repeats included',
  })
  readonly runsPlanned: number;

  @ApiProperty({
    description: 'Planned runs that ended, ran or not, including skipped ones',
  })
  readonly runsEnded: number;

  @ApiProperty({ description: 'Runs on a runner now' })
  readonly runsInFlight: number;

  constructor(progress: ReplayProgressDto) {
    this.runsPlanned = progress.runsPlanned;
    this.runsEnded = progress.runsEnded;
    this.runsInFlight = progress.runsInFlight;
  }
}

export class ReplayCheckSideResponseDto {
  @ApiProperty({
    enum: [...REPLAY_STATES, null],
    nullable: true,
    type: String,
    description: 'The replay’s state; null once it is gone',
  })
  readonly state: string | null;

  @ApiProperty()
  readonly entries: number;

  @ApiProperty()
  readonly scored: number;

  @ApiProperty({ nullable: true, type: Number })
  readonly succeeded: number | null;

  @ApiProperty({ nullable: true, type: Number })
  readonly successRate: number | null;

  @ApiProperty({
    nullable: true,
    type: RateIntervalResponseDto,
    description: 'The success rate with its 95% interval over the tasks',
  })
  readonly interval: RateIntervalResponseDto | null;

  @ApiProperty({ description: 'Tasks with at least one scored repeat' })
  readonly tasksScored: number;

  @ApiProperty({ type: MoneyResponseDto, nullable: true })
  readonly spent: MoneyResponseDto | null;

  @ApiProperty({
    enum: [...REPLAY_STOP_CAUSES, null],
    nullable: true,
    type: String,
    description:
      'Why this side’s replay stopped, or never started: superseded by a later check of the same pull request, which may also come before the replay started, insufficient credits for the judge model, the search that ran it ended, the live config moved on so it went stale, its check failed, or someone asked to stop it (requested)',
  })
  readonly stoppedBecause: string | null;

  @ApiProperty({ type: RunUsageResponseDto, nullable: true })
  readonly usage: RunUsageResponseDto | null;

  @ApiProperty({
    type: ReplayProgressResponseDto,
    nullable: true,
    description:
      'How far this side’s own replay got; null when it has none of its own',
  })
  readonly progress: ReplayProgressResponseDto | null;

  @ApiProperty({
    type: SkippedHookResponseDto,
    isArray: true,
    description:
      'Hooks before run start that this side’s replay runs skipped, since a replay runs only hooks whose steps call read-only tools',
  })
  readonly skippedHooks: SkippedHookResponseDto[];

  constructor(side: CheckSideDto) {
    this.state = side.state;
    this.entries = side.entries;
    this.scored = side.scored;
    this.succeeded = side.succeeded;
    this.successRate = side.successRate;
    this.interval = intervalResponse(side.interval);
    this.tasksScored = side.tasksScored;
    this.spent = side.spent && new MoneyResponseDto(side.spent);
    this.stoppedBecause = side.stoppedBecause;
    this.usage = side.usage && new RunUsageResponseDto(side.usage);
    this.progress =
      side.progress && new ReplayProgressResponseDto(side.progress);
    this.skippedHooks = side.skippedHooks.map(
      (each) => new SkippedHookResponseDto(each),
    );
  }
}

export class ReplayCheckTaskSideResponseDto {
  @ApiProperty({
    enum: TASK_RESULTS,
    description:
      'succeeded or failed when every repeat agrees; mixed when the repeats disagree; unscored when nothing scored the run; pending while the replay runs; absent when the side did not replay the task',
  })
  readonly result: string;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 1,
    description: 'The share of the scored repeats that succeeded, from 0 to 1',
  })
  readonly successRate: number | null;

  @ApiProperty({
    example: 'Judge failed it: The tests do not cover the new branch.',
    description:
      'Why the side got its result, in one line: the reason of the judge, the check that failed, or why the run failed',
  })
  readonly reason: string;

  constructor(side: TaskSide) {
    this.result = side.result;
    this.successRate = side.successRate;
    this.reason = side.reason;
  }
}

export class ReplayCheckTaskResponseDto {
  @ApiProperty()
  readonly taskId: string;

  @ApiProperty()
  readonly originalRunId: string;

  @ApiProperty({ nullable: true, type: String })
  readonly title: string | null;

  @ApiProperty({
    description:
      'True when the candidate did worse than the live config on the task',
  })
  readonly regressed: boolean;

  @ApiProperty({ type: ReplayCheckTaskSideResponseDto })
  readonly live: ReplayCheckTaskSideResponseDto;

  @ApiProperty({ type: ReplayCheckTaskSideResponseDto })
  readonly candidate: ReplayCheckTaskSideResponseDto;

  constructor(row: TaskRow) {
    this.taskId = row.taskId;
    this.originalRunId = row.originalRunId;
    this.title = row.title;
    this.regressed = row.regressed;
    this.live = new ReplayCheckTaskSideResponseDto(row.live);
    this.candidate = new ReplayCheckTaskSideResponseDto(row.candidate);
  }
}

class ReplayCheckPatternShownResponseDto {
  @ApiProperty({ description: 'Runs of the pattern’s tasks that showed it' })
  readonly shown: number;

  @ApiProperty({
    description: 'Runs of the pattern’s tasks scored on its signal',
  })
  readonly scored: number;

  constructor(shown: { shown: number; scored: number }) {
    this.shown = shown.shown;
    this.scored = shown.scored;
  }
}

export class ReplayCheckPatternResponseDto {
  @ApiProperty({ description: 'What the pattern is' })
  readonly shows: string;

  @ApiProperty({ description: 'The pattern’s tasks the check replayed' })
  readonly tasks: number;

  @ApiProperty({ type: ReplayCheckPatternShownResponseDto })
  readonly live: ReplayCheckPatternShownResponseDto;

  @ApiProperty({ type: ReplayCheckPatternShownResponseDto })
  readonly change: ReplayCheckPatternShownResponseDto;

  @ApiProperty({
    enum: CHECK_PATTERN_VERDICTS,
    description:
      'running until both replays end; unmeasured when no run of its tasks was scored; not-reproduced when the live config showed it in fewer than half its replays, so only its live rate can prove a fix; dropped or not-dropped by whether the change showed it in a smaller share of runs',
  })
  readonly verdict: string;

  @ApiProperty({ description: 'Why, in one sentence' })
  readonly reason: string;

  constructor(pattern: CheckPatternDto) {
    this.shows = pattern.shows;
    this.tasks = pattern.tasks;
    this.live = new ReplayCheckPatternShownResponseDto(pattern.live);
    this.change = new ReplayCheckPatternShownResponseDto(pattern.change);
    this.verdict = pattern.verdict;
    this.reason = pattern.reason;
  }
}

// What a request to start a check is told beside the check itself.
export interface AnsweredCheck {
  readonly reused?: boolean;
  readonly pushNote?: string;
}

export class ReplayCheckResponseDto {
  @ApiProperty({ example: '6a2d9f4c-1e83-4b7a-9c5d-2f8e0b3a7d61' })
  readonly id: string;

  @ApiProperty()
  readonly teamId: string;

  @ApiProperty()
  readonly lineId: string;

  @ApiProperty()
  readonly stationId: string;

  @ApiProperty({ example: 'build' })
  readonly stationKey: string;

  @ApiProperty({
    description: 'The replay set Spotlight keeps for the station',
  })
  readonly setId: string;

  @ApiProperty({ description: 'The planned candidate the check replays' })
  readonly candidateId: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The replay of the change on the runs no search already replayed it on, or null when searches replayed it on every run',
  })
  readonly replayId: string | null;

  @ApiProperty({
    type: String,
    isArray: true,
    description:
      'The replays of the same config by a search that the check takes as its result on their runs, against the search’s seed',
  })
  readonly reusedReplayIds: string[];

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'The replay of the live config it is compared with: the newest baseline of the set replaying the live config the check was started against; null while that baseline is still being started',
  })
  readonly baselineReplayId: string | null;

  @ApiProperty({
    description:
      'Counts the checks of the same change against the same live config, from 1; a new attempt starts when an earlier one cannot be reused',
  })
  readonly attempt: number;

  @ApiProperty({ type: ReplayCheckRefResponseDto })
  readonly reference: ReplayCheckRefResponseDto;

  @ApiProperty()
  readonly liveFingerprint: string;

  @ApiProperty()
  readonly candidateFingerprint: string;

  @ApiProperty({
    enum: SCORING_FIELDS,
    isArray: true,
    description:
      'What the plan changed of how runs are scored, which the check pinned to the live station’s values',
  })
  readonly scoringPinnedToLive: string[];

  @ApiProperty({ type: ReplayCheckThresholdResponseDto })
  readonly threshold: ReplayCheckThresholdResponseDto;

  @ApiProperty({
    example: 1,
    description: 'How many times the check replays each run of the set',
  })
  readonly repeats: number;

  @ApiProperty({
    nullable: true,
    type: GainEstimateResponseDto,
    description:
      'The candidate’s gain in success over the baseline and whether it is within noise; it does not decide the result',
  })
  readonly gain: GainEstimateResponseDto | null;

  @ApiProperty({
    enum: CHECK_RESULTS,
    description:
      'failed as soon as more tasks regressed than the threshold allows; running while either replay runs; undecided when the replay stopped or reached its ceiling, the baseline did not finish, or fewer than half the tasks were scored on both sides; passed otherwise',
  })
  readonly result: string;

  @ApiProperty({
    enum: [...UNDECIDED_BECAUSE, null],
    nullable: true,
    type: String,
  })
  readonly undecidedBecause: string | null;

  @ApiProperty({
    enum: [...FAILED_BECAUSE, null],
    nullable: true,
    type: String,
    description: 'Why the check failed; none unless it failed',
  })
  readonly failedBecause: string | null;

  @ApiProperty({
    type: ReplayCheckPatternResponseDto,
    nullable: true,
    description:
      'When the checked pull request is a maintenance task’s fix for a pattern: how the change did on the pattern’s tasks, by its per-run signal. A change that shows it no less often than the live config fails',
  })
  readonly pattern: ReplayCheckPatternResponseDto | null;

  @ApiProperty({
    description: 'How many tasks the station’s replay set replays',
  })
  readonly taskCount: number;

  @ApiProperty({ description: 'How many tasks were scored on both sides' })
  readonly compared: number;

  @ApiProperty({ type: ReplayCheckSideResponseDto })
  readonly candidate: ReplayCheckSideResponseDto;

  @ApiProperty({ type: ReplayCheckSideResponseDto })
  readonly baseline: ReplayCheckSideResponseDto;

  @ApiProperty({
    type: RunUsageChangeResponseDto,
    nullable: true,
    description:
      'How the candidate’s mean run usage differs from the baseline’s; none without a baseline',
  })
  readonly usageChange: RunUsageChangeResponseDto | null;

  @ApiProperty({
    type: ReplayCheckTaskResponseDto,
    isArray: true,
    description:
      'Each task of the set with the result of both sides and why, the regressed tasks first',
  })
  readonly tasks: ReplayCheckTaskResponseDto[];

  @ApiProperty({
    description:
      'True when starting a check answered one this change already had against the same live config, set runs and threshold, rather than starting another; always false on a read',
  })
  readonly reused: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '2026-10-02T09:30:00.000Z',
    description:
      'When a person stopped the check; it then ends undecided, whatever its replays or a baseline it shares do next',
  })
  readonly stoppedAt: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Its baseline keeps running for another check.',
    description:
      'One sentence on a stopped check whose baseline runs on, because another running check measures against it',
  })
  readonly stopNote: string | null;

  @ApiProperty({ example: '2026-10-02T09:00:00.000Z' })
  readonly createdAt: string;

  @ApiPropertyOptional({
    type: String,
    description:
      'Only on the answer to a request to start a check: why this check stands beside the check of the newest push of the pull request and stops no other, as the commit is of an older push, or Spotlight cannot tell',
  })
  readonly pushNote?: string;

  constructor(
    check: ReplayCheckDto,
    { reused = false, pushNote }: AnsweredCheck = {},
  ) {
    this.id = check.id;
    this.teamId = check.teamId;
    this.lineId = check.lineId;
    this.stationId = check.stationId;
    this.stationKey = check.stationKey;
    this.setId = check.setId;
    this.candidateId = check.candidateId;
    this.replayId = check.replayId;
    this.reusedReplayIds = [...check.reusedReplayIds];
    this.baselineReplayId = check.baselineReplayId;
    this.attempt = check.attempt;
    this.reference = new ReplayCheckRefResponseDto(check.reference);
    this.liveFingerprint = check.liveFingerprint;
    this.candidateFingerprint = check.candidateFingerprint;
    this.scoringPinnedToLive = [...check.scoringPinnedToLive];
    this.threshold = new ReplayCheckThresholdResponseDto(check.threshold);
    this.repeats = check.repeats;
    this.gain = gainResponse(check.gain);
    this.result = check.result;
    this.undecidedBecause = check.undecidedBecause;
    this.failedBecause = check.failedBecause;
    this.pattern =
      check.pattern && new ReplayCheckPatternResponseDto(check.pattern);
    this.taskCount = check.taskCount;
    this.compared = check.compared;
    this.candidate = new ReplayCheckSideResponseDto(check.candidate);
    this.baseline = new ReplayCheckSideResponseDto(check.baseline);
    this.usageChange =
      check.usageChange && new RunUsageChangeResponseDto(check.usageChange);
    this.tasks = check.tasks.map(
      (each) => new ReplayCheckTaskResponseDto(each),
    );
    this.reused = reused;
    this.pushNote = pushNote;
    this.stoppedAt = check.stoppedAt;
    this.stopNote = check.stopNote;
    this.createdAt = check.createdAt;
  }
}
