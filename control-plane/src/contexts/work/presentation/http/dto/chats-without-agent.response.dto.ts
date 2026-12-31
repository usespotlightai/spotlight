import { ApiProperty } from '@nestjs/swagger';
import type { ChatsWithoutAgentDto } from '@work/application/dto/chats-without-agent.dto';

export class ChatsWithoutAgentResponseDto {
  @ApiProperty({
    example: 50,
    description: 'How many chats without an agent this call read',
  })
  readonly chats: number;

  @ApiProperty({
    example: 1,
    description: 'How many of them have a run. Deleting the chat stops it',
  })
  readonly running: number;

  @ApiProperty({
    example: 4,
    description: 'The open task proposals that go with the chats',
  })
  readonly openProposals: number;

  @ApiProperty({
    example: 2,
    description:
      'The artifacts that go with the chats. Those shared with a team stay',
  })
  readonly privateArtifacts: number;

  @ApiProperty({
    example: 12,
    description: 'The tasks that came from the chats. They stay',
  })
  readonly keptTasks: number;

  @ApiProperty({
    example: 1,
    description:
      'Those of the kept tasks that are on hold for one of the chats. They stay on hold until the person who holds them sends them to the line',
  })
  readonly heldTasks: number;

  @ApiProperty({
    example: 0,
    description: 'How many chats this call deleted. 0 when it only counts them',
  })
  readonly deleted: number;

  @ApiProperty({
    example: 0,
    description:
      'How many chats this call could not delete. The log names each with its error. Call again without after to retry them',
  })
  readonly failed: number;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Pass as `after` to read the next chats; null after the last',
  })
  readonly next: string | null;

  constructor(from: ChatsWithoutAgentDto) {
    this.chats = from.chats;
    this.running = from.running;
    this.openProposals = from.openProposals;
    this.privateArtifacts = from.privateArtifacts;
    this.keptTasks = from.keptTasks;
    this.heldTasks = from.heldTasks;
    this.deleted = from.deleted;
    this.failed = from.failed;
    this.next = from.next;
  }
}
