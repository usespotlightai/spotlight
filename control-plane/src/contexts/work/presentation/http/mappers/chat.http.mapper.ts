import type { ChatDto, ChatSummaryDto } from '@work/application/dto/chat.dto';
import { AgentWaitsForResponseDto } from '@work/presentation/http/dto/agent-presence.response.dto';
import {
  ChatMessageResponseDto,
  ChatPullRequestResponseDto,
  ChatApprovalResponseDto,
  ChatRenewalResponseDto,
  ChatSkippedLookResponseDto,
  ChatUnseenTaskResponseDto,
  ChatTaskEndingResponseDto,
  ChatWakeUpCauseResponseDto,
  ChatWakeUpResponseDto,
  ChatResponseDto,
  ChatSummaryResponseDto,
  ChatTargetStationResponseDto,
  ChatTraceResponseDto,
} from '@work/presentation/http/dto/chat.response.dto';
import { InboxAuthorResponseDto } from '@work/presentation/http/dto/inbox.response.dto';
import { RunWaitingResponseDto } from '@work/presentation/http/dto/run-waiting.response.dto';
import { AttachmentHttpMapper } from '@work/presentation/http/mappers/attachment.http.mapper';
import { ProposalHttpMapper } from '@work/presentation/http/mappers/proposal.http.mapper';

export const ChatHttpMapper = {
  summaryToResponse(dto: ChatSummaryDto): ChatSummaryResponseDto {
    return new ChatSummaryResponseDto(
      dto.id,
      dto.title,
      dto.scope,
      dto.agentId,
      dto.harness,
      dto.model,
      dto.effort,
      dto.repositories,
      dto.targetStation
        ? new ChatTargetStationResponseDto(dto.targetStation)
        : null,
      dto.createdAt,
      dto.updatedAt,
      dto.progress,
      RunWaitingResponseDto.of(dto.waiting),
      dto.waitingForYou,
      dto.unread,
      dto.startedFrom,
    );
  },

  toResponse(dto: ChatDto): ChatResponseDto {
    return new ChatResponseDto(
      ChatHttpMapper.summaryToResponse(dto),
      dto.runId,
      dto.runPurpose,
      dto.messages.map(
        (message) =>
          new ChatMessageResponseDto(
            message.position,
            message.kind,
            message.body,
            message.at,
            message.author
              ? new InboxAuthorResponseDto(
                  message.author.id,
                  message.author.name,
                  message.author.image,
                )
              : null,
            message.runId,
            message.takenUpBy,
            message.attachments.map((each) =>
              AttachmentHttpMapper.toResponse(each),
            ),
            message.traces.map(
              (each) => new ChatTraceResponseDto(each.taskId, each.title),
            ),
            message.proposal
              ? ProposalHttpMapper.toResponse(message.proposal)
              : null,
            message.pullRequest
              ? new ChatPullRequestResponseDto(
                  message.pullRequest.taskId,
                  message.pullRequest.url,
                  message.pullRequest.state,
                  message.pullRequest.lineName,
                  message.pullRequest.stationName,
                  message.pullRequest.stationColor,
                  message.pullRequest.stationPosition,
                  message.pullRequest.stationCount,
                )
              : null,
            message.taskEnding
              ? new ChatTaskEndingResponseDto(
                  message.taskEnding.taskId,
                  message.taskEnding.title,
                  message.taskEnding.state,
                  message.taskEnding.pullRequests,
                  message.taskEnding.reason,
                  message.taskEnding.station,
                  message.taskEnding.by &&
                    new InboxAuthorResponseDto(
                      message.taskEnding.by.id,
                      message.taskEnding.by.name,
                      message.taskEnding.by.image,
                    ),
                )
              : null,
            message.wakeUp &&
              new ChatWakeUpResponseDto(
                message.wakeUp.causes.map(
                  (each) =>
                    new ChatWakeUpCauseResponseDto(
                      each.kind,
                      each.subject,
                      each.late,
                    ),
                ),
                message.wakeUp.quiet,
                message.wakeUp.tookTooLong,
              ),
            message.renewal &&
              new ChatRenewalResponseDto(
                message.renewal.reason,
                message.renewal.summary,
              ),
            message.skippedLook &&
              new ChatSkippedLookResponseDto(
                message.skippedLook.because,
                message.skippedLook.tasks.map(
                  (each) => new ChatUnseenTaskResponseDto(each.id, each.title),
                ),
              ),
            message.approval &&
              new ChatApprovalResponseDto(
                message.approval,
                message.approval.decidedBy &&
                  new InboxAuthorResponseDto(
                    message.approval.decidedBy.id,
                    message.approval.decidedBy.name,
                    message.approval.decidedBy.image,
                  ),
                message.approval.reason,
              ),
            message.waitsFor && new AgentWaitsForResponseDto(message.waitsFor),
          ),
      ),
    );
  },
};
