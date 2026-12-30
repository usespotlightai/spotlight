import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AnswerInboxItemInputRequestDto } from '@work/presentation/http/dto/inbox.request.dto';

export class StartChatRequestDto {
  @ApiProperty({
    example: 'claude-code',
    description: 'The harness to talk to',
  })
  readonly harness!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'claude-opus-5',
    description: 'The harness’s default where left out',
  })
  readonly model?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'high',
    description: 'The harness’s default where left out',
  })
  readonly effort?: string | null;

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    example: ['acme/api'],
    description: 'Checked out for the agent to read',
  })
  readonly repositories?: string[];

  @ApiProperty({
    example: 'Let’s plan how retries should back off.',
    description:
      'What opens the chat. May be empty where files are attached or traces shared.',
  })
  readonly body?: string;

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    description: 'Uploads to attach, by the id each was granted',
  })
  readonly attachments?: string[];

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    description: 'Tasks whose traces to share with the agent, by task id',
  })
  readonly traces?: string[];

  @ApiPropertyOptional({
    type: String,
    description:
      'The id of the station that the chat must improve. The agent gets an instruction to study the recent runs of the station',
  })
  readonly targetStation?: string;

  @ApiPropertyOptional({
    type: String,
    description:
      'The named agent to talk to. It sets the harness, the model and the effort',
  })
  readonly agentId?: string;

  @ApiPropertyOptional({
    type: String,
    example: 'Europe/Berlin',
    description:
      'The time zone of the sender. An agent plans what the sender asks for in it',
  })
  readonly timeZone?: string;
}

export class ReplyInThreadRequestDto {
  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    description:
      'An id that the sender makes for this message. A message with an id that was already taken is not added again.',
  })
  readonly id?: string;

  @ApiProperty({
    example: 12,
    description: 'The position of the message in the agent’s main chat',
  })
  readonly position!: number;

  @ApiProperty({
    example: 'Which test was it?',
    description: 'May be empty where files are attached.',
  })
  readonly body?: string;

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    description: 'Uploads to attach, by the id each was granted',
  })
  readonly attachments?: string[];

  @ApiPropertyOptional({
    type: String,
    example: 'Europe/Berlin',
    description:
      'The time zone of the sender. An agent plans what the sender asks for in it',
  })
  readonly timeZone?: string;
}

export class StartThreadRequestDto {
  @ApiProperty({
    example: 'What is still open for the release?',
    description: 'May be empty where files are attached.',
  })
  readonly body?: string;

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    description: 'Uploads to attach, by the id each was granted',
  })
  readonly attachments?: string[];

  @ApiPropertyOptional({
    type: String,
    example: 'Europe/Berlin',
    description:
      'The time zone of the sender. An agent plans what the sender asks for in it',
  })
  readonly timeZone?: string;
}

export class SendChatMessageRequestDto {
  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    description:
      'An id that the sender makes for this message. A message with an id that was already taken is not added again.',
  })
  readonly id?: string;

  @ApiProperty({
    example: 'Split it into two tasks.',
    description: 'May be empty where files are attached or traces shared.',
  })
  readonly body?: string;

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    description: 'Uploads to attach, by the id each was granted',
  })
  readonly attachments?: string[];

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    description: 'Tasks whose traces to share with the agent, by task id',
  })
  readonly traces?: string[];

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'opus',
    description:
      'The model the agent answers this and later messages with; null for the harness default, left out to keep the chat’s',
  })
  readonly model?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'high',
    description:
      'The effort the agent answers this and later messages with; null for the harness default, left out to keep the chat’s',
  })
  readonly effort?: string | null;

  @ApiPropertyOptional({
    type: String,
    example: 'Europe/Berlin',
    description:
      'The time zone of the sender. An agent plans what the sender asks for in it',
  })
  readonly timeZone?: string;
}

export class DecideChatApprovalRequestDto {
  @ApiProperty({ description: 'Whether the call can go ahead' })
  readonly approve!: boolean;

  @ApiPropertyOptional({
    description: 'What to tell the agent with the decision',
    example: 'Post it on ENG-14 instead.',
  })
  readonly body?: string;

  @ApiPropertyOptional({
    type: AnswerInboxItemInputRequestDto,
    isArray: true,
    description:
      'With approve: true, what the call runs with instead. Names exactly the inputs it was called with.',
  })
  readonly inputs?: AnswerInboxItemInputRequestDto[];
}
