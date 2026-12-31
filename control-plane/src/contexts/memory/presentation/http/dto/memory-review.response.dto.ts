import {
  MEMORY_PULL_REQUEST_STATE_NAMES,
  MEMORY_ENDING_NAMES,
  MEMORY_SOURCE_NAMES,
  MEMORY_STATE_NAMES,
  type AlikeMemoryDto,
  type ForgettingDto,
  type MemoryDraftDto,
  type MemoryDraftFailureDto,
  type MemoryProvenanceNoteDto,
  type MemoryProvenanceStepDto,
  type MemoryPullRequestDto,
  type MemoryReviewDto,
  type PersonDto,
  type ProposedMemoryDto,
} from '@memory/application/dto/memory-review.dto';
import { MEMORY_SCOPE_NAMES } from '@memory/application/dto/memory.dto';
import { ApiProperty } from '@nestjs/swagger';

export class MemoryProvenanceStepResponseDto {
  @ApiProperty({
    example: 12,
    description:
      'The number of the step in its run’s journal: (attempt − 1) × 1,000,000 + its position in that attempt’s journal, from 0',
  })
  readonly index: number;

  @ApiProperty({
    example: 'thought',
    description: 'message, thought, planned, handover, or remember',
  })
  readonly kind: string;

  @ApiProperty({ example: 'A queue would need a worker we do not run.' })
  readonly text: string;

  constructor(step: MemoryProvenanceStepDto) {
    this.index = step.index;
    this.kind = step.kind;
    this.text = step.text;
  }
}

export class MemoryPersonResponseDto {
  @ApiProperty({ example: 'user_1' })
  readonly id: string;

  @ApiProperty({ nullable: true, type: String, example: 'Maya Chen' })
  readonly name: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'https://avatars.githubusercontent.com/u/1',
  })
  readonly image: string | null;

  constructor(person: PersonDto) {
    this.id = person.id;
    this.name = person.name;
    this.image = person.image;
  }
}

export class AlikeMemoryResponseDto {
  @ApiProperty({ example: 'delivery/upload-retries' })
  readonly key: string;

  @ApiProperty({ example: 'Uploads retry in the request, not from a queue.' })
  readonly body: string;

  constructor(memory: AlikeMemoryDto) {
    this.key = memory.key;
    this.body = memory.body;
  }
}

export class MemoryProvenanceNoteResponseDto {
  @ApiProperty({
    example: 4,
    description: 'The position of the note on its task',
  })
  readonly position: number;

  @ApiProperty({
    example: 'person',
    description:
      'person: a teammate signed in to Spotlight; world: someone writing through another tool',
  })
  readonly by: string;

  @ApiProperty({
    type: MemoryPersonResponseDto,
    nullable: true,
    description:
      'The teammate who wrote it; absent for a note from another tool, which carries no author',
  })
  readonly author: MemoryPersonResponseDto | null;

  @ApiProperty({ example: 'Never retry an upload rejected with a 403.' })
  readonly text: string;

  constructor(note: MemoryProvenanceNoteDto) {
    this.position = note.position;
    this.by = note.by;
    this.author = note.author ? new MemoryPersonResponseDto(note.author) : null;
    this.text = note.text;
  }
}

export class ForgettingResponseDto {
  @ApiProperty({ example: 'delivery/upload-retries' })
  readonly key: string;

  @ApiProperty({ example: 'The uploads queue was removed in October.' })
  readonly reason: string;

  constructor(forgetting: ForgettingDto) {
    this.key = forgetting.key;
    this.reason = forgetting.reason;
  }
}

export class MemoryFolderResponseDto {
  @ApiProperty({ example: 'acme/handbook' })
  readonly repository: string;

  @ApiProperty({ example: 'memory/core/delivery' })
  readonly path: string;

  constructor(folder: { repository: string; path: string }) {
    this.repository = folder.repository;
    this.path = folder.path;
  }
}

export class MemoryDraftResponseDto {
  @ApiProperty({ example: 'delivery/upload-retries' })
  readonly key: string;

  @ApiProperty({
    type: MemoryFolderResponseDto,
    nullable: true,
    description:
      'The folder its memory set sends, when there is a memory set for it that names one',
  })
  readonly folder: MemoryFolderResponseDto | null;

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'memory/core/delivery/upload-retries.md',
    description: 'The file in that folder',
  })
  readonly file: string | null;

  @ApiProperty({
    example: 'Uploads retry in the request, not from a queue.\n',
    description:
      'The file’s text, to copy when Spotlight cannot write it; empty for a forget',
  })
  readonly text: string;

  @ApiProperty({
    example: `resource "spotlight_memories" "core_delivery" {\n  files = {\n    "upload-retries" = file("\${path.module}/memory/core/delivery/upload-retries.md")\n  }\n}\n`,
    description:
      'The Terraform that sends the file, to copy when Spotlight cannot write it',
  })
  readonly hcl: string;

  @ApiProperty({
    description: 'Whether Spotlight writes it in a pull request',
  })
  readonly writable: boolean;

  constructor(draft: MemoryDraftDto) {
    this.key = draft.key;
    this.folder = draft.folder
      ? new MemoryFolderResponseDto(draft.folder)
      : null;
    this.file = draft.file;
    this.text = draft.text;
    this.hcl = draft.hcl;
    this.writable = draft.writable;
  }
}

export class MemoryPullRequestResponseDto {
  @ApiProperty({ example: 'https://github.com/acme/handbook/pull/12' })
  readonly url: string;

  @ApiProperty({ enum: MEMORY_PULL_REQUEST_STATE_NAMES, example: 'open' })
  readonly state: string;

  @ApiProperty({
    example: false,
    description:
      'A person pushed commits to its branch, so Spotlight no longer changes it: a memory in it is removed only by hand',
  })
  readonly held: boolean;

  constructor(pullRequest: MemoryPullRequestDto) {
    this.url = pullRequest.url;
    this.state = pullRequest.state;
    this.held = pullRequest.held;
  }
}

export class ProposedMemoryResponseDto {
  @ApiProperty({ example: '0b7c9e2a-4d1f-4a6b-8e3c-5f2d9a7b1c40' })
  readonly id: string;

  @ApiProperty({ example: 'Uploads retry in the request, not from a queue.' })
  readonly body: string;

  @ApiProperty({
    enum: MEMORY_STATE_NAMES,
    example: 'opened',
    description:
      'proposed: waits for a person to accept or dismiss it; accepted: waits to be written into a pull request, or to be copied when Spotlight cannot write its folder; opened: in an open pull request; merged: written; closed: let go',
  })
  readonly state: string;

  @ApiProperty({ enum: MEMORY_SCOPE_NAMES, example: 'line' })
  readonly scope: string;

  @ApiProperty({ nullable: true, type: String, example: 'acme/api' })
  readonly repository: string | null;

  @ApiProperty({ type: [String], example: ['src/uploads'] })
  readonly paths: string[];

  @ApiProperty({
    type: ForgettingResponseDto,
    nullable: true,
    description: 'The memory it forgets and why, when it is a forget',
  })
  readonly forgets: ForgettingResponseDto | null;

  @ApiProperty({ type: MemoryDraftResponseDto })
  readonly draft: MemoryDraftResponseDto;

  @ApiProperty({
    type: MemoryPullRequestResponseDto,
    nullable: true,
    description: 'The pull request that writes it, once there is one',
  })
  readonly pullRequest: MemoryPullRequestResponseDto | null;

  @ApiProperty({
    type: MemoryPersonResponseDto,
    nullable: true,
    description:
      'Who accepted it to be written into a pull request; null while proposed, or when dismissed before it was accepted',
  })
  readonly acceptedBy: MemoryPersonResponseDto | null;

  @ApiProperty({
    type: MemoryPersonResponseDto,
    nullable: true,
    description: 'Who dismissed it in Spotlight; null otherwise',
  })
  readonly closedBy: MemoryPersonResponseDto | null;

  @ApiProperty({ nullable: true, type: String, example: null })
  readonly settledAt: string | null;

  @ApiProperty({
    enum: [...MEMORY_ENDING_NAMES, null],
    nullable: true,
    example: null,
    description:
      'Why it is settled, null while it is not. merged: its pull request merged; removed_by_team: the team removed the memory it forgets first; changed_by_team: the team changed that memory first, so it was left as it is; dismissed: a person dismissed it in Spotlight; closed: its pull request closed without merging',
  })
  readonly ending: string | null;

  @ApiProperty({ nullable: true, type: String, example: 'claude-code' })
  readonly harness: string | null;

  @ApiProperty({ type: MemoryProvenanceStepResponseDto, isArray: true })
  readonly steps: MemoryProvenanceStepResponseDto[];

  @ApiProperty({ type: MemoryProvenanceNoteResponseDto, isArray: true })
  readonly notes: MemoryProvenanceNoteResponseDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The key of the memory that this one takes the place of. The team is asked to forget it in the same review',
  })
  readonly replaces: string | null;

  @ApiProperty({
    enum: MEMORY_SOURCE_NAMES,
    description:
      'What the memory comes from. run: a run that worked on the task; answer: what a person wrote to the agent that looks after the task, which is then the only note',
  })
  readonly restsOn: ProposedMemoryDto['restsOn'];

  @ApiProperty({
    type: AlikeMemoryResponseDto,
    isArray: true,
    description:
      'What the team already remembers about something alike, for a proposal from a person’s answer that waits for a decision',
  })
  readonly alike: AlikeMemoryResponseDto[];

  constructor(memory: ProposedMemoryDto) {
    this.id = memory.id;
    this.body = memory.body;
    this.state = memory.state;
    this.scope = memory.scope;
    this.repository = memory.repository;
    this.paths = [...memory.paths];
    this.forgets = memory.forgets
      ? new ForgettingResponseDto(memory.forgets)
      : null;
    this.draft = new MemoryDraftResponseDto(memory.draft);
    this.pullRequest = memory.pullRequest
      ? new MemoryPullRequestResponseDto(memory.pullRequest)
      : null;
    this.acceptedBy = memory.acceptedBy
      ? new MemoryPersonResponseDto(memory.acceptedBy)
      : null;
    this.closedBy = memory.closedBy
      ? new MemoryPersonResponseDto(memory.closedBy)
      : null;
    this.settledAt = memory.settledAt;
    this.ending = memory.ending;
    this.harness = memory.harness;
    this.steps = memory.steps.map(
      (each) => new MemoryProvenanceStepResponseDto(each),
    );
    this.notes = memory.notes.map(
      (each) => new MemoryProvenanceNoteResponseDto(each),
    );
    this.replaces = memory.replaces;
    this.restsOn = memory.restsOn;
    this.alike = memory.alike.map((each) => new AlikeMemoryResponseDto(each));
  }
}

export class MemoryDraftFailureResponseDto {
  @ApiProperty({ example: 'acme/handbook' })
  readonly repository: string;

  @ApiProperty({
    example: 'Repository was archived so is read-only',
    description: 'Why the code host refused the write',
  })
  readonly reason: string;

  @ApiProperty({ example: '2026-12-10T09:00:00.000Z' })
  readonly at: string;

  constructor(failure: MemoryDraftFailureDto) {
    this.repository = failure.repository;
    this.reason = failure.reason;
    this.at = failure.at;
  }
}

export class MemoryReviewResponseDto {
  @ApiProperty({ example: '2a8d6f1b-9c3e-4b7a-8d5f-1e0c7b4a9d62' })
  readonly taskId: string;

  @ApiProperty({ example: '6c1e8b3d-7f2a-4d9c-b5e0-3a8f1d6c2b97' })
  readonly runId: string;

  @ApiProperty({ type: ProposedMemoryResponseDto, isArray: true })
  readonly memories: ProposedMemoryResponseDto[];

  @ApiProperty({
    type: MemoryDraftFailureResponseDto,
    isArray: true,
    description:
      'Repositories Spotlight could not write the pull requests of this task’s memories to; it tries again each hour',
  })
  readonly failures: MemoryDraftFailureResponseDto[];

  @ApiProperty({
    description:
      'The caller may accept and dismiss these memories: they are a member of the team or an admin of its workspace',
  })
  readonly mayDecide: boolean;

  constructor(review: MemoryReviewDto) {
    this.taskId = review.taskId;
    this.runId = review.runId;
    this.memories = review.memories.map(
      (each) => new ProposedMemoryResponseDto(each),
    );
    this.failures = review.failures.map(
      (each) => new MemoryDraftFailureResponseDto(each),
    );
    this.mayDecide = review.mayDecide;
  }
}
