import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class WarmCheckoutResponseDto {
  @ApiProperty({
    example: 'spotlight',
    description:
      'The repository’s name: the host clones it from its mirror at the default branch into this folder of the workspace',
  })
  readonly path: string;

  @ApiPropertyOptional({
    example: 'npm ci',
    description:
      'The setup command to run in the clone once it is checked out. Absent when the repository has no setup',
  })
  readonly setup?: string;

  constructor(path: string, setup: string | null) {
    this.path = path;

    if (setup !== null) {
      this.setup = setup;
    }
  }
}

export class WarmBaseResponseDto {
  @ApiProperty({
    example: 'base-v1',
    description:
      'The snapshot to make of the working copy once its repositories are set up',
  })
  readonly name: string;

  @ApiPropertyOptional({
    example: 'base-v0',
    description:
      'The snapshot to open the working copy from. Absent when it starts empty',
  })
  readonly from?: string;

  constructor(name: string, from: string | null) {
    this.name = name;

    if (from !== null) {
      this.from = from;
    }
  }
}

export class WarmSandboxResponseDto {
  @ApiProperty({
    example: '0b6f4f62-3a8e-4c38-9d0e-6a2f6f1c7d21',
    description: 'The line the warm sandbox is kept for',
  })
  readonly line: string;

  @ApiProperty({ type: () => [WarmCheckoutResponseDto] })
  readonly checkouts: readonly WarmCheckoutResponseDto[];

  @ApiPropertyOptional({
    type: () => WarmBaseResponseDto,
    description:
      'Present when the sandbox builds a base: the host snapshots the working copy once the runner has set it up and exits, and reports the build. It takes no runs',
  })
  readonly base?: WarmBaseResponseDto;

  constructor(
    line: string,
    checkouts: readonly WarmCheckoutResponseDto[],
    base: WarmBaseResponseDto | null,
  ) {
    this.line = line;
    this.checkouts = checkouts;

    if (base !== null) {
      this.base = base;
    }
  }
}

export class ClaimedHunkResponseDto {
  @ApiProperty({ example: 'h12' })
  readonly id: string;

  @ApiProperty({ description: 'The line of the base file it starts on' })
  readonly oldStart: number;

  @ApiProperty({ description: 'How many lines of the base file it covers' })
  readonly oldLines: number;

  @ApiProperty({ description: 'How many lines it leaves there' })
  readonly newLines: number;

  @ApiProperty({
    description:
      'Its lines, as git diff writes them, without its @@ header. Empty when the header of its file says it all',
  })
  readonly lines: string;

  constructor(
    id: string,
    oldStart: number,
    oldLines: number,
    newLines: number,
    lines: string,
  ) {
    this.id = id;
    this.oldStart = oldStart;
    this.oldLines = oldLines;
    this.newLines = newLines;
    this.lines = lines;
  }
}

export class ClaimedFileResponseDto {
  @ApiProperty({
    description:
      'The lines of its patch before its hunks. The whole patch for a binary file, a rename or a mode',
  })
  readonly header: string;

  @ApiProperty({ type: ClaimedHunkResponseDto, isArray: true })
  readonly hunks: readonly ClaimedHunkResponseDto[];

  constructor(header: string, hunks: readonly ClaimedHunkResponseDto[]) {
    this.header = header;
    this.hunks = hunks;
  }
}

export class ClaimedCheckStepResponseDto {
  @ApiProperty({
    description: 'The whole change, or the layer this step covers',
    example: 'whole',
  })
  readonly id: string;

  @ApiProperty({
    description:
      'Whether it starts from the base again. A step that does not keeps the hunks of the step before it',
  })
  readonly startsOver: boolean;

  @ApiProperty({
    description: 'The hunks to add before running',
    type: [String],
    example: ['h12'],
  })
  readonly hunks: readonly string[];

  @ApiProperty({
    description: 'Whether a failure here leaves the later steps unrun',
  })
  readonly stopsOnFailure: boolean;

  @ApiProperty({
    description:
      'Whether the checkout must be made ready again once this step applies, ' +
      'because it installs something the step before it did not',
  })
  readonly runsSetup: boolean;

  constructor(
    id: string,
    startsOver: boolean,
    hunks: readonly string[],
    stopsOnFailure: boolean,
    runsSetup: boolean,
  ) {
    this.id = id;
    this.startsOver = startsOver;
    this.hunks = hunks;
    this.stopsOnFailure = stopsOnFailure;
    this.runsSetup = runsSetup;
  }
}

export class ClaimedChangeResponseDto {
  @ApiProperty({
    type: ClaimedFileResponseDto,
    isArray: true,
    description: 'Every file of the change, in the order to apply them',
  })
  readonly files: readonly ClaimedFileResponseDto[];

  @ApiProperty({ type: ClaimedCheckStepResponseDto, isArray: true })
  readonly steps: readonly ClaimedCheckStepResponseDto[];

  constructor(
    files: readonly ClaimedFileResponseDto[],
    steps: readonly ClaimedCheckStepResponseDto[],
  ) {
    this.files = files;
    this.steps = steps;
  }
}

export class ClaimedCheckResponseDto {
  @ApiProperty({ example: 'stack_1' })
  readonly stackId: string;

  @ApiProperty({
    description:
      'It is a repeat check; the runner says so, as recheck=true, when it renews the check’s lease and reports what it found',
  })
  readonly recheck: boolean;

  @ApiProperty({ nullable: true, description: 'Which checkout to check' })
  readonly repository: string | null;

  @ApiProperty({ nullable: true, description: 'The commit to check out' })
  readonly base: string | null;

  @ApiProperty({
    nullable: true,
    description: 'What makes the checkout ready before the check runs',
  })
  readonly setup: string | null;

  @ApiProperty({ example: 'npm test' })
  readonly command: string;

  @ApiProperty({ type: ClaimedChangeResponseDto })
  readonly change: ClaimedChangeResponseDto;

  constructor(
    stackId: string,
    recheck: boolean,
    repository: string | null,
    base: string | null,
    setup: string | null,
    command: string,
    change: ClaimedChangeResponseDto,
  ) {
    this.stackId = stackId;
    this.recheck = recheck;
    this.repository = repository;
    this.base = base;
    this.setup = setup;
    this.command = command;
    this.change = change;
  }
}

export class ClaimedPushDiffResponseDto {
  @ApiProperty({
    example: '3f9a1c2e-7b4d-4e8a-9c1f-5d2b6e0a8f47',
    description:
      'The push diff; the runner names it when it renews the lease and reports the diff',
  })
  readonly diffId: string;

  @ApiProperty({
    example: 'spotlight',
    description: 'The repository the push went to',
  })
  readonly repository: string;

  @ApiProperty({
    example: '4b825dc642cb6eb9a060e54bf8d69288fbee4904',
    description:
      'The tip of the base branch: the diff is from the merge base of this and the head',
  })
  readonly baseTip: string;

  @ApiProperty({
    example: '9a7c3e1f2b4d6e8a0c1f3b5d7e9a2c4f6b8d0e1a',
    description: 'The pushed commit',
  })
  readonly head: string;

  constructor(
    diffId: string,
    repository: string,
    baseTip: string,
    head: string,
  ) {
    this.diffId = diffId;
    this.repository = repository;
    this.baseTip = baseTip;
    this.head = head;
  }
}

type ClaimedWorkKind = 'run' | 'check' | 'sandbox' | 'diff';

export class ClaimedWorkResponseDto {
  @ApiProperty({
    enum: ['run', 'check', 'sandbox', 'diff'],
    description:
      '`sandbox` is only for a host claim: start a sandbox with no run in it. ' +
      '`diff` is the diff of a push to make from a fresh checkout',
  })
  readonly kind: ClaimedWorkKind;

  @ApiProperty({ type: () => ClaimedRunResponseDto, nullable: true })
  readonly run: ClaimedRunResponseDto | null;

  @ApiProperty({ type: ClaimedCheckResponseDto, nullable: true })
  readonly check: ClaimedCheckResponseDto | null;

  @ApiProperty({ type: ClaimedPushDiffResponseDto, nullable: true })
  readonly diff: ClaimedPushDiffResponseDto | null;

  @ApiPropertyOptional({
    type: () => WarmSandboxResponseDto,
    description:
      'Only for a `sandbox` that is warm: clone and set up these repositories before a task’s first run is claimed into it',
  })
  readonly warm?: WarmSandboxResponseDto;

  constructor(
    kind: ClaimedWorkKind,
    run: ClaimedRunResponseDto | null,
    check: ClaimedCheckResponseDto | null,
    warm: WarmSandboxResponseDto | null = null,
    diff: ClaimedPushDiffResponseDto | null = null,
  ) {
    this.kind = kind;
    this.run = run;
    this.check = check;
    this.diff = diff;

    if (warm) {
      this.warm = warm;
    }
  }
}

export class ClaimedRunResponseDto {
  @ApiProperty({ example: '9c2e6d5a-1f47-4c8b-9a3d-2b7e5f0c1d84' })
  readonly id: string;

  @ApiProperty({
    example: 'claude-code',
    description:
      'The harness the run needs, so a host can tell whether the image it pulled still contains it',
  })
  readonly harness: string;

  @ApiProperty({
    example: 1,
    description:
      'Which attempt of the run this is, so what the runner reports for it is not taken for a later one',
  })
  readonly attempt: number;

  @ApiProperty({
    description: 'What the runner lays out and starts, as the runner reads it',
  })
  readonly spec: unknown;

  constructor(id: string, harness: string, attempt: number, spec: unknown) {
    this.id = id;
    this.harness = harness;
    this.attempt = attempt;
    this.spec = spec;
  }
}

export class EnqueuedRunResponseDto {
  @ApiProperty({ example: '9c2e6d5a-1f47-4c8b-9a3d-2b7e5f0c1d84' })
  readonly id: string;

  @ApiProperty({ example: 'claude-code' })
  readonly harness: string;

  @ApiProperty({ example: 'queued' })
  readonly state: string;

  constructor(id: string, harness: string, state: string) {
    this.id = id;
    this.harness = harness;
    this.state = state;
  }
}

export class RenewLeaseResponseDto {
  @ApiProperty({
    example: false,
    description: 'Whether a person has requested that the runner stop this run',
  })
  readonly stop: boolean;

  constructor(stop: boolean) {
    this.stop = stop;
  }
}

export class RenewReviewWorkLeaseResponseDto {
  @ApiProperty({
    example: false,
    description:
      'Whether the runner should stop checking: the check was deleted, ' +
      'ended, or waited too long to be recorded',
  })
  readonly stop: boolean;

  constructor(stop: boolean) {
    this.stop = stop;
  }
}
