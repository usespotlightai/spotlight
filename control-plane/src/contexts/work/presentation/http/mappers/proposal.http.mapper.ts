import type { ProposalView } from '@work/application/ports/proposal-view';
import {
  ProposalBlockerResponseDto,
  ProposalResponseDto,
} from '@work/presentation/http/dto/proposal.response.dto';

export const ProposalHttpMapper = {
  toResponse(view: ProposalView): ProposalResponseDto {
    return new ProposalResponseDto(
      view.lineId,
      view.lineName,
      view.stationId,
      view.stationName,
      view.stationColor,
      view.stationPosition,
      view.stationCount,
      view.title,
      view.description,
      view.state,
      view.taskId,
      view.blockedBy,
      view.blockedByTasks.map(
        (each) => new ProposalBlockerResponseDto(each.taskId, each.title),
      ),
      view.replacedBy,
      view.dismissedBecause,
    );
  },
};
