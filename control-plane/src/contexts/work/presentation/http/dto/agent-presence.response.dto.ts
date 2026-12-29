import { ApiProperty } from '@nestjs/swagger';
import {
  type AgentPresenceDto,
  type AgentWaitsForDto,
  WAITS_FOR_KINDS,
} from '@work/application/dto/agent-presence.dto';
import { AGENT_MOODS, type AgentMood } from '@work/domain/services/agent-mood';

// A page that is still open breaks on a name it does not know, so a queued agent keeps the name it had.
const moodName = (mood: AgentMood): string =>
  mood === 'queued' ? 'thinking' : mood;

const MOOD_NAMES = AGENT_MOODS.map(moodName);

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

  @ApiProperty({
    enum: MOOD_NAMES,
    description:
      'How it is. thinking says that its runs are queued: all of them still wait for a runner',
  })
  readonly mood: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'What it works on right now, where Spotlight can say it',
  })
  readonly doing: string | null;

  @ApiProperty({
    type: AgentWaitsForResponseDto,
    nullable: true,
    description:
      'Who started the thread that it works in: team where nobody on the team did. Null when it works in its main chat, and when the caller is not on the team',
  })
  readonly inThread: AgentWaitsForResponseDto | null;

  @ApiProperty({ type: AgentWaitsForResponseDto, nullable: true })
  readonly waitsFor: AgentWaitsForResponseDto | null;

  @ApiProperty({
    description: 'Whether something in its main chat is new to the caller',
  })
  readonly unread: boolean;

  constructor(from: AgentPresenceDto) {
    this.agentId = from.agentId;
    this.mainChatId = from.mainChatId;
    this.mood = moodName(from.mood);
    this.doing = from.doing;
    this.inThread = from.inThread
      ? new AgentWaitsForResponseDto(from.inThread)
      : null;
    this.waitsFor = from.waitsFor
      ? new AgentWaitsForResponseDto(from.waitsFor)
      : null;
    this.unread = from.unread;
  }
}
