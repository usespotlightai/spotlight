import { ApiProperty } from '@nestjs/swagger';
import { AttachmentResponseDto } from '@work/presentation/http/dto/attachment.response.dto';
import { ProposalResponseDto } from '@work/presentation/http/dto/proposal.response.dto';

export class TaskProposalResponseDto {
  @ApiProperty({
    example: 2,
    description: 'Its number on the task, from 1',
  })
  readonly number: number;

  @ApiProperty({
    example: '3e8b1c27-5d4a-4f90-8c6e-1a2b7d9f0e35',
    description: 'The run that proposed it',
  })
  readonly runId: string;

  @ApiProperty({ example: '2026-11-28T09:00:00.000Z' })
  readonly proposedAt: string;

  @ApiProperty({ type: [AttachmentResponseDto] })
  readonly attachments: readonly AttachmentResponseDto[];

  @ApiProperty({ type: ProposalResponseDto })
  readonly proposal: ProposalResponseDto;

  constructor(
    number: number,
    runId: string,
    proposedAt: string,
    attachments: readonly AttachmentResponseDto[],
    proposal: ProposalResponseDto,
  ) {
    this.number = number;
    this.runId = runId;
    this.proposedAt = proposedAt;
    this.attachments = attachments;
    this.proposal = proposal;
  }
}
