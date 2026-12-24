import { ApiProperty } from '@nestjs/swagger';
import { MoneyResponseDto } from '@platform/http/dto/money.response.dto';
import type {
  CalibrationWaitingDto,
  EndedCalibrationDto,
  RunningCalibrationDto,
  RunningReplayCheckDto,
  RunningReplayCheckPlanDto,
  RunningSearchDto,
  RunningSearchPatternDto,
  RunningSearchPlanDto,
  StationRunningReplaysDto,
} from '@replays/application/dto/station-running-replays.dto';
import type { CalibrationOutcome } from '@replays/domain/services/calibration-stop';
import {
  type LadderRung,
  RUNG_STATES,
  type RungState,
} from '@replays/domain/services/cost-ladder';
import {
  CALIBRATION_WAIT_REASONS,
  CALIBRATION_WORK,
  type CalibrationWork,
} from '@replays/domain/value-objects/calibration-wait';
import type { PatternReproduction } from '@replays/domain/value-objects/pattern-aim.vo';
import { SEARCH_STATES } from '@replays/domain/value-objects/search-state';
import { SEARCH_TRIGGERS } from '@replays/domain/value-objects/search-trigger';

export class RunningSearchPlanResponseDto {
  @ApiProperty({
    description:
      'Tasks the pattern was found on that it replays; 0 when it aims at no pattern, or proposes a change for a canary',
  })
  readonly patternTasks: number;

  @ApiProperty({
    description:
      'Its other tasks, which catch a candidate that makes the rest of the work worse',
  })
  readonly otherTasks: number;

  @ApiProperty({
    description:
      'Of all its tasks, those held out from the search agent to prove its pick on',
  })
  readonly heldOutTasks: number;

  @ApiProperty({ description: 'Replays of each task per candidate' })
  readonly repeats: number;

  @ApiProperty({ description: 'Replays of each task of the live config' })
  readonly seedRepeats: number;

  @ApiProperty({ description: 'The most candidates it may try' })
  readonly candidates: number;

  @ApiProperty({
    description:
      'The most replay runs it takes: the tasks times the repeats, for the live config and each candidate',
  })
  readonly runs: number;

  @ApiProperty({
    type: MoneyResponseDto,
    description:
      'A forecast of those runs at a run of the live config: as its seed measured it, else as the live config’s replays or live runs cost; at most what its ceiling leaves runs beside judging. Funding decisions use the ceiling’s split until the seed measures',
  })
  readonly expected: MoneyResponseDto;

  @ApiProperty({
    type: MoneyResponseDto,
    nullable: true,
    description:
      'Judging those runs with the station’s judge, priced from the newest replay of the live config it judged; the ceiling pays for it beside expected, and the two never exceed it. None until the judge is priced',
  })
  readonly judging: MoneyResponseDto | null;

  constructor(plan: RunningSearchPlanDto) {
    this.patternTasks = plan.patternTasks;
    this.otherTasks = plan.otherTasks;
    this.heldOutTasks = plan.heldOutTasks;
    this.repeats = plan.repeats;
    this.seedRepeats = plan.seedRepeats;
    this.candidates = plan.candidates;
    this.runs = plan.runs;
    this.expected = new MoneyResponseDto(plan.expected);
    this.judging = plan.judging && new MoneyResponseDto(plan.judging);
  }
}

export class PatternReproductionResponseDto {
  @ApiProperty({ description: 'The pattern’s tasks the live config replayed' })
  readonly tasks: number;

  @ApiProperty({
    description: 'Replays of those tasks that showed the pattern',
  })
  readonly shown: number;

  @ApiProperty({ description: 'Replays of those tasks it could score' })
  readonly scored: number;

  @ApiProperty({
    description: 'Replays of the other tasks that showed the pattern',
  })
  readonly otherShown: number;

  @ApiProperty({ description: 'Replays of the other tasks it could score' })
  readonly otherScored: number;

  constructor(reproduction: PatternReproduction) {
    this.tasks = reproduction.tasks;
    this.shown = reproduction.shown;
    this.scored = reproduction.scored;
    this.otherShown = reproduction.otherShown;
    this.otherScored = reproduction.otherScored;
  }
}

export class RunningSearchPatternResponseDto {
  @ApiProperty({
    enum: ['replay', 'canary'],
    description:
      'replay: it proves a fix by replaying the pattern’s tasks; canary: no replay can show the pattern, so it proposes one change for a canary on live tasks',
  })
  readonly proof: RunningSearchPatternDto['proof'];

  @ApiProperty({
    type: PatternReproductionResponseDto,
    nullable: true,
    description:
      'How often the live config’s replays showed the pattern, once its pattern tasks were replayed; a search whose seed does not reproduce it stops before any candidate',
  })
  readonly reproduction: PatternReproductionResponseDto | null;

  @ApiProperty({
    enum: ['task-bound', 'station-wide', 'rate', 'unmeasured', null],
    nullable: true,
    description:
      'What the reproduction showed: task-bound or station-wide patterns are proven by replay; a rate pattern only by its live rate',
  })
  readonly failureKind: RunningSearchPatternDto['failureKind'];

  constructor(pattern: RunningSearchPatternDto) {
    this.proof = pattern.proof;
    this.reproduction = pattern.reproduction
      ? new PatternReproductionResponseDto(pattern.reproduction)
      : null;
    this.failureKind = pattern.failureKind;
  }
}

export class RunningReplayCheckPlanResponseDto {
  @ApiProperty({ description: 'The tasks it replays' })
  readonly tasks: number;

  @ApiProperty({
    description:
      'Of them, the tasks of the pattern its pull request fixes, which it compares on the pattern’s per-run signal; 0 for any other change',
  })
  readonly patternTasks: number;

  @ApiProperty({ description: 'Replays of each task of the change' })
  readonly repeats: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Replays of each task of the live config, when it measures against a baseline of its own',
  })
  readonly baselineRepeats: number | null;

  @ApiProperty({
    type: MoneyResponseDto,
    description:
      'The most it may spend: the line’s replay_check ceiling, which its own baseline shares',
  })
  readonly ceiling: MoneyResponseDto;

  constructor(plan: RunningReplayCheckPlanDto) {
    this.tasks = plan.tasks;
    this.patternTasks = plan.patternTasks;
    this.repeats = plan.repeats;
    this.baselineRepeats = plan.baselineRepeats;
    this.ceiling = new MoneyResponseDto(plan.ceiling);
  }
}

export class LadderRungResponseDto {
  @ApiProperty({ example: 'claude-sonnet-5-5' })
  readonly model: string;

  @ApiProperty({
    enum: RUNG_STATES,
    description:
      'passed; failed: did not pass; skipped: not tried, as a cheaper model passed; replaying; unproposed: not tried yet',
  })
  readonly state: RungState;

  constructor(rung: LadderRung) {
    this.model = rung.model;
    this.state = rung.state;
  }
}

export class StationRunningSearchResponseDto {
  @ApiProperty()
  readonly searchId: string;

  @ApiProperty({
    enum: SEARCH_TRIGGERS,
    description:
      'What started it: its schedule, an alert, or a request, such as a person asking to test a change',
  })
  readonly trigger: RunningSearchDto['trigger'];

  @ApiProperty({ enum: SEARCH_STATES })
  readonly state: RunningSearchDto['state'];

  @ApiProperty({
    description:
      'Whether its first step, replaying the live config to calibrate the station, still runs',
  })
  readonly calibrating: boolean;

  @ApiProperty()
  readonly startedAt: string;

  @ApiProperty({
    type: [String],
    description: 'The candidates people or agents asked it to replay, by name',
  })
  readonly requested: string[];

  @ApiProperty({
    type: [String],
    description:
      'The patterns it was asked to fix, by their summaries; their asks are not in requested',
  })
  readonly askedFor: string[];

  @ApiProperty({
    type: MoneyResponseDto,
    description:
      'What it spent so far: its runs, those of replays still running included, and judging them',
  })
  readonly spent: MoneyResponseDto;

  @ApiProperty({
    type: MoneyResponseDto,
    description: 'The most it may spend',
  })
  readonly ceiling: MoneyResponseDto;

  @ApiProperty({
    type: RunningSearchPlanResponseDto,
    description: 'What it set out to replay, and what that is expected to cost',
  })
  readonly plan: RunningSearchPlanResponseDto;

  @ApiProperty({
    type: RunningSearchPatternResponseDto,
    nullable: true,
    description:
      'Where it stands on the pattern it aims at; none when it aims at no pattern',
  })
  readonly pattern: RunningSearchPatternResponseDto | null;

  @ApiProperty({
    type: [LadderRungResponseDto],
    description:
      'The cheaper models a cost search tries one at a time, cheapest first; empty for any other search',
  })
  readonly ladder: LadderRungResponseDto[];

  constructor(search: RunningSearchDto) {
    this.searchId = search.searchId;
    this.trigger = search.trigger;
    this.state = search.state;
    this.calibrating = search.calibrating;
    this.startedAt = search.startedAt;
    this.requested = [...search.requested];
    this.askedFor = [...search.askedFor];
    this.spent = new MoneyResponseDto(search.spent);
    this.ceiling = new MoneyResponseDto(search.ceiling);
    this.plan = new RunningSearchPlanResponseDto(search.plan);
    this.pattern = search.pattern
      ? new RunningSearchPatternResponseDto(search.pattern)
      : null;
    this.ladder = search.ladder.map((each) => new LadderRungResponseDto(each));
  }
}

export class RunningReplayCheckResponseDto {
  @ApiProperty()
  readonly checkId: string;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'The pull request that plans the change',
  })
  readonly pullRequest: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The commit that plans the change',
  })
  readonly commit: string | null;

  @ApiProperty()
  readonly startedAt: string;

  @ApiProperty({
    type: RunningReplayCheckPlanResponseDto,
    nullable: true,
    description:
      'What it replays and the most it may spend; none once the station’s replay set moved on',
  })
  readonly plan: RunningReplayCheckPlanResponseDto | null;

  constructor(check: RunningReplayCheckDto) {
    this.checkId = check.checkId;
    this.pullRequest = check.pullRequest;
    this.commit = check.commit;
    this.startedAt = check.startedAt;
    this.plan = check.plan
      ? new RunningReplayCheckPlanResponseDto(check.plan)
      : null;
  }
}

export class CalibrationQuietHostsResponseDto {
  @ApiProperty({
    type: String,
    isArray: true,
    example: ['dev-host'],
    description:
      'The hosts that could take the run, none of which reports in; empty when none is left',
  })
  readonly hosts: readonly string[];

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'When Spotlight last heard from one of them; null when none is left to hear from',
  })
  readonly since: string | null;

  constructor(quiet: NonNullable<CalibrationWaitingDto['quiet']>) {
    this.hosts = quiet.hosts;
    this.since = quiet.since;
  }
}

export class CalibrationWaitingResponseDto {
  @ApiProperty({
    enum: CALIBRATION_WORK,
    description:
      'What the runs that wait do: judge a run (judging), or replay a task (replay)',
  })
  readonly work: CalibrationWork;

  @ApiProperty({
    enum: CALIBRATION_WAIT_REASONS,
    example: 'no-pool-matches',
    description:
      'Why they cannot start, as a run says why it waits. A run that only waits its turn, for a host to take it or for room in a pool, is not said',
  })
  readonly reason: CalibrationWaitingDto['reason'];

  @ApiProperty({
    description:
      'Since when the one that has been stuck the longest waits; for usage-limit and rejected-credential, since when the harness is held',
  })
  readonly since: string;

  @ApiProperty({
    type: CalibrationQuietHostsResponseDto,
    nullable: true,
    description: 'The offline hosts they wait for; set for hosts-offline',
  })
  readonly quiet: CalibrationQuietHostsResponseDto | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The image that no online host can start; set for image-unavailable',
  })
  readonly image: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'When they may start again; set for usage-limit and rejected-credential',
  })
  readonly until: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The held harness, for usage-limit and rejected-credential; the harness that no online host has in the run’s image, for harness-unavailable',
  })
  readonly harness: string | null;

  constructor(waiting: CalibrationWaitingDto) {
    this.work = waiting.work;
    this.reason = waiting.reason;
    this.since = waiting.since;
    this.quiet =
      waiting.quiet && new CalibrationQuietHostsResponseDto(waiting.quiet);
    this.image = waiting.image;
    this.until = waiting.until;
    this.harness = waiting.harness;
  }
}

export class RunningCalibrationResponseDto {
  @ApiProperty()
  readonly replayId: string;

  @ApiProperty()
  readonly startedAt: string;

  @ApiProperty({
    type: MoneyResponseDto,
    description: 'What it spent so far: its runs and judging them',
  })
  readonly spent: MoneyResponseDto;

  @ApiProperty({
    type: MoneyResponseDto,
    description: 'The most it may spend: the line’s replay_check ceiling',
  })
  readonly ceiling: MoneyResponseDto;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Since when it is paused at its ceiling, keeping the runs it read until its budget allows the rest; null while it replays',
  })
  readonly pausedAt: string | null;

  @ApiProperty({
    type: CalibrationWaitingResponseDto,
    nullable: true,
    description:
      'What keeps its queued runs from starting; null while its work goes on or waits its turn, and while it is paused at its ceiling. Judging is left out while the team has no judge that can judge. Judging still open after the calibration finished is not said here',
  })
  readonly waiting: CalibrationWaitingResponseDto | null;

  constructor(calibration: RunningCalibrationDto) {
    this.replayId = calibration.replayId;
    this.startedAt = calibration.startedAt;
    this.spent = new MoneyResponseDto(calibration.spent);
    this.ceiling = new MoneyResponseDto(calibration.ceiling);
    this.pausedAt = calibration.pausedAt;
    this.waiting =
      calibration.waiting &&
      new CalibrationWaitingResponseDto(calibration.waiting);
  }
}

export class CalibrationRatesResponseDto {
  @ApiProperty({ type: MoneyResponseDto })
  readonly measured: MoneyResponseDto;

  @ApiProperty({ type: MoneyResponseDto })
  readonly planned: MoneyResponseDto;

  constructor(rates: NonNullable<EndedCalibrationDto['rates']>) {
    this.measured = new MoneyResponseDto(rates.measured);
    this.planned = new MoneyResponseDto(rates.planned);
  }
}

export class EndedCalibrationResponseDto {
  @ApiProperty()
  readonly replayId: string;

  @ApiProperty()
  readonly endedAt: string;

  @ApiProperty({
    type: MoneyResponseDto,
    description: 'What it spent in all: its runs and judging them',
  })
  readonly spent: MoneyResponseDto;

  @ApiProperty({
    type: MoneyResponseDto,
    description: 'The most it could spend: the line’s replay_check ceiling',
  })
  readonly ceiling: MoneyResponseDto;

  @ApiProperty({
    enum: ['read', 'ceiling', 'mispriced', 'judge-changed', 'unread'],
    description:
      'How it ended: with a reading, at its ceiling, stopped as its runs cost well above its plan, stopped as the team’s judge changed, or with no reading',
  })
  readonly outcome: CalibrationOutcome;

  @ApiProperty({
    type: CalibrationRatesResponseDto,
    nullable: true,
    description:
      'What its runs cost against the price its plan showed, when it stopped for that',
  })
  readonly rates: CalibrationRatesResponseDto | null;

  constructor(calibration: EndedCalibrationDto) {
    this.replayId = calibration.replayId;
    this.endedAt = calibration.endedAt;
    this.spent = new MoneyResponseDto(calibration.spent);
    this.ceiling = new MoneyResponseDto(calibration.ceiling);
    this.outcome = calibration.outcome;
    this.rates =
      calibration.rates && new CalibrationRatesResponseDto(calibration.rates);
  }
}

export class StationRunningReplaysResponseDto {
  @ApiProperty({
    type: StationRunningSearchResponseDto,
    nullable: true,
    description: 'The station’s search while it runs; none when none runs',
  })
  readonly search: StationRunningSearchResponseDto | null;

  @ApiProperty({
    type: RunningCalibrationResponseDto,
    nullable: true,
    description:
      'The station’s calibration started outside a search while it replays; none when none runs',
  })
  readonly calibration: RunningCalibrationResponseDto | null;

  @ApiProperty({
    type: EndedCalibrationResponseDto,
    nullable: true,
    description:
      'The station’s last calibration outside a search that ended within the week, while none runs; none otherwise',
  })
  readonly lastCalibration: EndedCalibrationResponseDto | null;

  @ApiProperty({
    type: [RunningReplayCheckResponseDto],
    description:
      'The station’s replay checks whose replay is queued or running, the newest first',
  })
  readonly checks: RunningReplayCheckResponseDto[];

  constructor(running: StationRunningReplaysDto) {
    this.search = running.search
      ? new StationRunningSearchResponseDto(running.search)
      : null;
    this.calibration = running.calibration
      ? new RunningCalibrationResponseDto(running.calibration)
      : null;
    this.lastCalibration = running.lastCalibration
      ? new EndedCalibrationResponseDto(running.lastCalibration)
      : null;
    this.checks = running.checks.map(
      (each) => new RunningReplayCheckResponseDto(each),
    );
  }
}
