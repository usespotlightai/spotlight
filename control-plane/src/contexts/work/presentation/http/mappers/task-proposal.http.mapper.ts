import type { TaskProposalDto } from '@work/application/dto/task-proposal.dto';
import { TaskProposalResponseDto } from '@work/presentation/http/dto/task-proposal.response.dto';
import { AttachmentHttpMapper } from '@work/presentation/http/mappers/attachment.http.mapper';
import { ProposalHttpMapper } from '@work/presentation/http/mappers/proposal.http.mapper';

export const TaskProposalHttpMapper = {
  toResponse(dto: TaskProposalDto): TaskProposalResponseDto {
    return new TaskProposalResponseDto(
      dto.number,
      dto.runId,
      dto.proposedAt,
      dto.attachments.map((each) => AttachmentHttpMapper.toResponse(each)),
      ProposalHttpMapper.toResponse(dto.proposal),
    );
  },
};
