import { ApiProperty } from '@nestjs/swagger';
import {
  AGENT_MOOD_NAMES,
  type AgentPresenceDto,
  type AgentWaitsForDto,
  WAITS_FOR_KINDS,
} from '@work/application/dto/agent-presence.dto';

export class AgentWaitsForResponseDto {
  @ApiProperty({ enum: WAITS_FOR_KINDS })
  readonly kind: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Only for a person other than the caller',
  })
  readonly name: string | null;

  constructor(from: AgentWaitsForDto) {
    this.kind = from.kind;
    this.name = from.name;
  }
}

export class AgentPresenceResponseDto {
  @ApiProperty()
  readonly agentId: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Its chat with its whole team. Null when the caller is not on the team',
  })
  readonly mainChatId: string | null;

  @ApiProperty({ enum: AGENT_MOOD_NAMES })
  readonly mood: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'What it works on right now, where Spotlight can say it',
  })
  readonly doing: string | null;

  @ApiProperty({ type: AgentWaitsForResponseDto, nullable: true })
  readonly waitsFor: AgentWaitsForResponseDto | null;

  @ApiProperty({
    description: 'Whether something in its main chat is new to the caller',
  })
  readonly unread: boolean;

  constructor(from: AgentPresenceDto) {
    this.agentId = from.agentId;
    this.mainChatId = from.mainChatId;
    this.mood = from.mood;
    this.doing = from.doing;
    this.waitsFor = from.waitsFor
      ? new AgentWaitsForResponseDto(from.waitsFor)
      : null;
    this.unread = from.unread;
  }
}
