import {
  ANSWER_GRADING_NAMES,
  ANSWER_VERDICT_NAMES,
  CHANGE_STACK_STATE_NAMES,
  COHORT_KIND_NAMES,
  DIFF_FILE_STATUS_NAMES,
  LAYER_REVISION_STATUS_NAMES,
  STACK_CHECK_STATUS_NAMES,
  STACK_WAIT_REASON_NAMES,
  type StackWaitDto,
} from '@change-review/application/dto/change-stack.dto';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class DiffHunkResponseDto {
  @ApiProperty({ example: 'h3' })
  readonly id: string;

  @ApiProperty({ example: 20 })
  readonly oldStart: number;

  @ApiProperty({ example: 3 })
  readonly oldLines: number;

  @ApiProperty({ example: 21 })
  readonly newStart: number;

  @ApiProperty({ example: 4 })
  readonly newLines: number;

  @ApiProperty({
    description:
      'The hunk as git diff prints it, from its @@ line; empty where the file has no lines to show',
  })
  readonly patch: string;

  constructor(
    id: string,
    oldStart: number,
    oldLines: number,
    newStart: number,
    newLines: number,
    patch: string,
  ) {
    this.id = id;
    this.oldStart = oldStart;
    this.oldLines = oldLines;
    this.newStart = newStart;
    this.newLines = newLines;
    this.patch = patch;
  }
}

export class DiffFileResponseDto {
  @ApiProperty({ example: 'src/invite.ts' })
  readonly path: string;

  @ApiProperty({ nullable: true, type: String })
  readonly previousPath: string | null;

  @ApiProperty({ enum: DIFF_FILE_STATUS_NAMES })
  readonly status: 'added' | 'deleted' | 'modified' | 'renamed';

  @ApiProperty()
  readonly binary: boolean;

  @ApiProperty({ type: DiffHunkResponseDto, isArray: true })
  readonly hunks: readonly DiffHunkResponseDto[];

  constructor(
    path: string,
    previousPath: string | null,
    status: 'added' | 'deleted' | 'modified' | 'renamed',
    binary: boolean,
    hunks: readonly DiffHunkResponseDto[],
  ) {
    this.path = path;
    this.previousPath = previousPath;
    this.status = status;
    this.binary = binary;
    this.hunks = hunks;
  }
}

export class StackHunkResponseDto {
  @ApiProperty({ example: 'h3', description: 'A hunk of the layer' })
  readonly hunk: string;

  constructor(hunk: string) {
    this.hunk = hunk;
  }
}

export class FileNoteResponseDto {
  @ApiProperty({ example: 'src/invite.ts' })
  readonly path: string;

  @ApiProperty({
    example: 'Adds the endpoint admins invite people through.',
    description: 'What changed in the file for this layer, and why',
  })
  readonly note: string;

  constructor(path: string, note: string) {
    this.path = path;
    this.note = note;
  }
}

export class QuestionAnswerResponseDto {
  @ApiProperty({ example: 'c1.l2.q1' })
  readonly questionId: string;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'What the reviewer answered; null when they did not know',
  })
  readonly reply: string | null;

  @ApiProperty({
    enum: ANSWER_GRADING_NAMES,
    description:
      'Where grading the reply stands: pending until a session grades it, failed when none could, graded once the verdict is in. An answer of "I don’t know" is graded at once',
  })
  readonly grading: (typeof ANSWER_GRADING_NAMES)[number];

  @ApiProperty({
    enum: [...ANSWER_VERDICT_NAMES, null],
    nullable: true,
    type: String,
    description: 'The grade of the reply; null until it is graded',
  })
  readonly verdict: 'right' | 'partly-right' | 'missed' | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'What the answer missed or got wrong, or one fact it left out',
  })
  readonly feedback: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'It answers 409 and sends no invitation.',
    description:
      'The answer that Spotlight expected; null while the answer is outdated, so it is shown only once the reviewer answers the question as it is asked now',
  })
  readonly expected: string | null;

  @ApiProperty({
    description:
      'True when the reviewer answered the question while it expected another answer; the reply and verdict are then the earlier ones, and feedback and expected are null',
  })
  readonly outdated: boolean;

  constructor(
    questionId: string,
    reply: string | null,
    grading: (typeof ANSWER_GRADING_NAMES)[number],
    verdict: 'right' | 'partly-right' | 'missed' | null,
    feedback: string | null,
    expected: string | null,
    outdated: boolean,
  ) {
    this.questionId = questionId;
    this.reply = reply;
    this.grading = grading;
    this.verdict = verdict;
    this.feedback = feedback;
    this.expected = expected;
    this.outdated = outdated;
  }
}

export class LayerRevisionResponseDto {
  @ApiProperty({
    enum: LAYER_REVISION_STATUS_NAMES,
    description:
      'How the layer compares with the previous stack: unchanged, modified or added',
  })
  readonly status: (typeof LAYER_REVISION_STATUS_NAMES)[number];

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'c1.l2',
    description:
      'The layer it follows in the previous stack; null when the layer is added',
  })
  readonly previous: string | null;

  constructor(
    status: (typeof LAYER_REVISION_STATUS_NAMES)[number],
    previous: string | null,
  ) {
    this.status = status;
    this.previous = previous;
  }
}

export class RemovedLayerResponseDto {
  @ApiProperty({
    example: 'c1.l2',
    description: 'The layer in the previous stack',
  })
  readonly previous: string;

  @ApiProperty({ example: 'Team invitations' })
  readonly cohort: string;

  @ApiProperty({ example: 'Add the invitation data model' })
  readonly title: string;

  constructor(previous: string, cohort: string, title: string) {
    this.previous = previous;
    this.cohort = cohort;
    this.title = title;
  }
}

export class LayerQuestionResponseDto {
  @ApiProperty({ example: 'c1.l2.q1' })
  readonly id: string;

  @ApiProperty({
    example: 'What happens when the address is already a member?',
  })
  readonly question: string;

  @ApiProperty({
    type: String,
    isArray: true,
    example: ['h3'],
    description: 'The hunks that show the answer',
  })
  readonly hunks: readonly string[];

  @ApiProperty({
    type: QuestionAnswerResponseDto,
    nullable: true,
    description:
      'The caller’s answer, with the expected answer; null until the caller answers',
  })
  readonly answered: QuestionAnswerResponseDto | null;

  constructor(
    id: string,
    question: string,
    hunks: readonly string[],
    answered: QuestionAnswerResponseDto | null,
  ) {
    this.id = id;
    this.question = question;
    this.hunks = hunks;
    this.answered = answered;
  }
}

export class AnswerQuestionRequestDto {
  @ApiProperty({
    nullable: true,
    type: String,
    example: 'It sends no invitation.',
    description:
      'The answer in the reviewer’s own words; null to say they do not know',
  })
  readonly reply!: string | null;

  @ApiPropertyOptional({
    type: String,
    example: 'What does the API send for an expired invitation?',
    description:
      'The question as the reviewer read it. When the stack asks another one in its place by now, the reply is refused as a conflict and not kept',
  })
  readonly asked?: string;
}

export class StackLayerResponseDto {
  @ApiProperty({ example: 'c1.l2' })
  readonly id: string;

  @ApiProperty({ example: 'Add the invitation API and emails' })
  readonly title: string;

  @ApiProperty()
  readonly summary: string;

  @ApiProperty({ type: StackHunkResponseDto, isArray: true })
  readonly hunks: readonly StackHunkResponseDto[];

  @ApiProperty({
    type: FileNoteResponseDto,
    isArray: true,
    description:
      'One note per file the layer touches; empty for incidental changes',
  })
  readonly notes: readonly FileNoteResponseDto[];

  @ApiProperty({
    type: LayerQuestionResponseDto,
    isArray: true,
    description:
      'Questions that test whether the reviewer understood the layer; empty for incidental changes',
  })
  readonly questions: readonly LayerQuestionResponseDto[];

  @ApiProperty({
    type: LayerRevisionResponseDto,
    nullable: true,
    description:
      'How the layer compares with the previous stack; null when the stack follows no previous stack',
  })
  readonly revision: LayerRevisionResponseDto | null;

  constructor(
    id: string,
    title: string,
    summary: string,
    hunks: readonly StackHunkResponseDto[],
    notes: readonly FileNoteResponseDto[],
    questions: readonly LayerQuestionResponseDto[],
    revision: LayerRevisionResponseDto | null,
  ) {
    this.id = id;
    this.title = title;
    this.summary = summary;
    this.hunks = hunks;
    this.notes = notes;
    this.questions = questions;
    this.revision = revision;
  }
}

export class CheckedStepResponseDto {
  @ApiProperty({
    example: 'whole',
    description: 'The step it ran: whole, or the layer it checked',
  })
  readonly step: string;

  @ApiProperty()
  readonly passed: boolean;

  @ApiProperty({ description: 'The end of what the check printed' })
  readonly output: string;

  @ApiProperty({ example: 41_000 })
  readonly durationMs: number;

  constructor(
    step: string,
    passed: boolean,
    output: string,
    durationMs: number,
  ) {
    this.step = step;
    this.passed = passed;
    this.output = output;
    this.durationMs = durationMs;
  }
}

export class StackCheckResponseDto {
  @ApiProperty({ example: 'npm test' })
  readonly command: string;

  @ApiProperty({ enum: STACK_CHECK_STATUS_NAMES })
  readonly status: (typeof STACK_CHECK_STATUS_NAMES)[number];

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'Why it was skipped, or what it ran without. Null where there is nothing to say',
  })
  readonly reason: string | null;

  @ApiProperty({ type: CheckedStepResponseDto, nullable: true })
  readonly whole: CheckedStepResponseDto | null;

  @ApiProperty({ type: CheckedStepResponseDto, isArray: true })
  readonly layers: readonly CheckedStepResponseDto[];

  constructor(
    command: string,
    status: (typeof STACK_CHECK_STATUS_NAMES)[number],
    reason: string | null,
    whole: CheckedStepResponseDto | null,
    layers: readonly CheckedStepResponseDto[],
  ) {
    this.command = command;
    this.status = status;
    this.reason = reason;
    this.whole = whole;
    this.layers = layers;
  }
}

export class StackCohortResponseDto {
  @ApiProperty({ example: 'c1' })
  readonly id: string;

  @ApiProperty({ enum: COHORT_KIND_NAMES })
  readonly kind: 'change' | 'incidental';

  @ApiProperty({ example: 'Team invitations' })
  readonly title: string;

  @ApiProperty()
  readonly intent: string;

  @ApiProperty({ type: StackLayerResponseDto, isArray: true })
  readonly layers: readonly StackLayerResponseDto[];

  constructor(
    id: string,
    kind: 'change' | 'incidental',
    title: string,
    intent: string,
    layers: readonly StackLayerResponseDto[],
  ) {
    this.id = id;
    this.kind = kind;
    this.title = title;
    this.intent = intent;
    this.layers = layers;
  }
}

export class PushOriginResponseDto {
  @ApiProperty({ description: 'The commit that the person pushed' })
  readonly head: string;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The GitHub login of the person who pushed',
  })
  readonly pushedBy: string | null;

  constructor(head: string, pushedBy: string | null) {
    this.head = head;
    this.pushedBy = pushedBy;
  }
}

class StackQuietHostsResponseDto {
  @ApiProperty({
    type: String,
    isArray: true,
    description:
      'The hosts that could take the session, none of which reports in; empty when none is left',
  })
  readonly hosts: readonly string[];

  @ApiProperty({
    type: String,
    nullable: true,
    format: 'date-time',
    description:
      'When Spotlight last heard from one of them; null when none is left to hear from',
  })
  readonly since: string | null;

  constructor(hosts: readonly string[], since: string | null) {
    this.hosts = hosts;
    this.since = since;
  }
}

export class StackWaitResponseDto {
  @ApiProperty({
    enum: STACK_WAIT_REASON_NAMES,
    example: 'next-try',
    description:
      'The draft of another change stack of the same change, whose layers it takes (shared-draft), its next try after a draft that could not be used (next-try), or a runner for the session that drafts it, for the reason a run gives why it waits',
  })
  readonly reason: StackWaitDto['reason'];

  @ApiProperty({
    type: String,
    nullable: true,
    format: 'date-time',
    description:
      'When the next try starts, the usage limit resets, or a run may start to see whether the credential works again; set for next-try, usage-limit and rejected-credential',
  })
  readonly until: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    format: 'date-time',
    description:
      'When Spotlight stops waiting; set in place of until where the usage limit resets, or the credential is tried again, later than that',
  })
  readonly stopsAt: string | null;

  @ApiProperty({
    type: StackQuietHostsResponseDto,
    nullable: true,
    description: 'The offline hosts it waits for; set for hosts-offline',
  })
  readonly quiet: StackQuietHostsResponseDto | null;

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
      'The harness that is held, or that no online host has in the image of the session',
  })
  readonly harness: string | null;

  constructor(wait: StackWaitDto) {
    this.reason = wait.reason;
    this.until = wait.until;
    this.stopsAt = wait.stopsAt;
    this.quiet =
      wait.quiet &&
      new StackQuietHostsResponseDto(wait.quiet.hosts, wait.quiet.since);
    this.image = wait.image;
    this.harness = wait.harness;
  }
}

const WAITS_FOR = {
  type: StackWaitResponseDto,
  nullable: true,
  description:
    'What the stack still drafting waits for; null when it does not wait, as while a session drafts it',
};

export class ChangeStackResponseDto {
  @ApiProperty()
  readonly id: string;

  @ApiProperty({ nullable: true, type: String })
  readonly repository: string | null;

  @ApiProperty({ enum: CHANGE_STACK_STATE_NAMES })
  readonly state: (typeof CHANGE_STACK_STATE_NAMES)[number];

  @ApiProperty({ nullable: true, type: String })
  readonly failure: string | null;

  @ApiProperty({ type: DiffFileResponseDto, isArray: true })
  readonly files: readonly DiffFileResponseDto[];

  @ApiProperty({ type: StackCohortResponseDto, isArray: true })
  readonly cohorts: readonly StackCohortResponseDto[];

  @ApiProperty({
    type: RemovedLayerResponseDto,
    isArray: true,
    description: 'Layers of the previous stack that this stack no longer has',
  })
  readonly removed: readonly RemovedLayerResponseDto[];

  @ApiProperty({
    type: StackCheckResponseDto,
    nullable: true,
    description: 'What the check ran and what each step printed',
  })
  readonly check: StackCheckResponseDto | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The run whose changes the stack shows, or null for a push',
  })
  readonly runId: string | null;

  @ApiProperty({
    type: PushOriginResponseDto,
    nullable: true,
    description:
      'The push to the pull request that the stack shows, or null for a run',
  })
  readonly push: PushOriginResponseDto | null;

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'Waiting for the usage limit to reset.',
    description:
      'The usage limit or rejected credential the stack still drafting waits for, in one sentence, or null. waitsFor says every wait',
  })
  readonly waiting: string | null;

  @ApiProperty(WAITS_FOR)
  readonly waitsFor: StackWaitResponseDto | null;

  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description:
      'Since when the stack waits for the session that drafts it, or null. After a day it stops waiting',
  })
  readonly awaitingDraftSince: string | null;

  @ApiProperty({
    description:
      'Whether the caller can generate this failed change stack again. Doing so uses at most one new session',
  })
  readonly canGenerateAgain: boolean;

  constructor(
    id: string,
    repository: string | null,
    state: (typeof CHANGE_STACK_STATE_NAMES)[number],
    failure: string | null,
    files: readonly DiffFileResponseDto[],
    cohorts: readonly StackCohortResponseDto[],
    removed: readonly RemovedLayerResponseDto[],
    check: StackCheckResponseDto | null,
    runId: string | null,
    push: PushOriginResponseDto | null,
    waiting: string | null,
    waitsFor: StackWaitResponseDto | null,
    awaitingDraftSince: string | null,
    canGenerateAgain: boolean,
  ) {
    this.id = id;
    this.repository = repository;
    this.state = state;
    this.failure = failure;
    this.files = files;
    this.cohorts = cohorts;
    this.removed = removed;
    this.check = check;
    this.runId = runId;
    this.push = push;
    this.waiting = waiting;
    this.waitsFor = waitsFor;
    this.awaitingDraftSince = awaitingDraftSince;
    this.canGenerateAgain = canGenerateAgain;
  }
}

export class ChangeStacksResponseDto {
  @ApiProperty({
    type: ChangeStackResponseDto,
    isArray: true,
    description: 'Newest first',
  })
  readonly stacks: readonly ChangeStackResponseDto[];

  constructor(stacks: readonly ChangeStackResponseDto[]) {
    this.stacks = stacks;
  }
}

export class LatestChangeStackResponseDto {
  @ApiProperty({ nullable: true, type: String })
  readonly repository: string | null;

  @ApiProperty({ enum: CHANGE_STACK_STATE_NAMES })
  readonly state: (typeof CHANGE_STACK_STATE_NAMES)[number];

  @ApiProperty({ enum: [...STACK_CHECK_STATUS_NAMES, null], nullable: true })
  readonly checkStatus: (typeof STACK_CHECK_STATUS_NAMES)[number] | null;

  @ApiProperty({ example: 335, description: 'Lines added across the stack' })
  readonly added: number;

  @ApiProperty({ example: 11, description: 'Lines removed across the stack' })
  readonly removed: number;

  @ApiProperty(WAITS_FOR)
  readonly waitsFor: StackWaitResponseDto | null;

  constructor(
    repository: string | null,
    state: (typeof CHANGE_STACK_STATE_NAMES)[number],
    checkStatus: (typeof STACK_CHECK_STATUS_NAMES)[number] | null,
    added: number,
    removed: number,
    waitsFor: StackWaitResponseDto | null,
  ) {
    this.repository = repository;
    this.state = state;
    this.checkStatus = checkStatus;
    this.added = added;
    this.removed = removed;
    this.waitsFor = waitsFor;
  }
}

export class NewestChangeStackResponseDto {
  @ApiProperty({
    nullable: true,
    type: LatestChangeStackResponseDto,
    description: 'The newest change stack generated, if any',
  })
  readonly latest: LatestChangeStackResponseDto | null;

  constructor(latest: LatestChangeStackResponseDto | null) {
    this.latest = latest;
  }
}
