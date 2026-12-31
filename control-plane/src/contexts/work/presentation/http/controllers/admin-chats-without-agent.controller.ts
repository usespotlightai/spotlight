import {
  BadRequestException,
  Body,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { AdminController } from '@platform/http/decorators/admin-controller.decorator';
import {
  LONGEST_PAGE,
  PAGE_LIMIT,
} from '@shared-kernel/application/dto/page.dto';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { DeleteChatsWithoutAgentCommand } from '@work/application/commands/delete-chats-without-agent.command';
import type { ChatsWithoutAgentDto } from '@work/application/dto/chats-without-agent.dto';
import { DeleteChatsWithoutAgentRequestDto } from '@work/presentation/http/dto/chats-without-agent.request.dto';
import { ChatsWithoutAgentResponseDto } from '@work/presentation/http/dto/chats-without-agent.response.dto';

const UNCLEAR =
  'Optional fields: use the previous response’s next cursor for after, a positive integer for limit and true or false for delete.';

const deletionOf = (raw: unknown): DeleteChatsWithoutAgentCommand => {
  const body: object = typeof raw === 'object' && raw !== null ? raw : {};
  const after: unknown = Reflect.get(body, 'after');
  const limit: unknown = Reflect.get(body, 'limit') ?? PAGE_LIMIT;
  const deletes: unknown = Reflect.get(body, 'delete') ?? false;

  if (
    (after !== undefined && typeof after !== 'string') ||
    typeof limit !== 'number' ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    typeof deletes !== 'boolean'
  ) {
    throw new BadRequestException(UNCLEAR);
  }

  return new DeleteChatsWithoutAgentCommand(
    nonEmpty(after) ? after : null,
    Math.min(limit, LONGEST_PAGE),
    deletes,
  );
};

@AdminController('chats-without-agent')
export class AdminChatsWithoutAgentController {
  constructor(private readonly commandBus: CommandBus) {}

  @Post('deletion')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'deleteChatsWithoutAgent',
    summary: 'Count or delete the chats without an agent, one page a call',
    description:
      'A person’s chat could once start without an agent, and stayed without one when its agent was deleted. This reads such chats in every workspace, at most limit a call, and says what goes with them. It deletes nothing unless delete is true, so call it first without delete to see how much there is. Deleting a chat also deletes its messages, its open task proposals and its private artifacts, and stops its run. You can’t undo it. Tasks that came from the chat stay, and so do artifacts shared with a team. A task on hold for the chat stays on hold until the person who holds it sends it to the line. Chats with an agent are never touched. Pass the next of the answer as after to read the next chats, until next is null. A call can be repeated.',
  })
  @ApiBody({ type: DeleteChatsWithoutAgentRequestDto })
  @ApiOkResponse({ type: ChatsWithoutAgentResponseDto })
  @ApiBadRequestResponse({
    description: 'A body with an after, a limit or a delete that is not valid',
  })
  @ApiNotFoundResponse({ description: 'No admin token is set' })
  async delete(
    @Body() body: DeleteChatsWithoutAgentRequestDto | undefined,
  ): Promise<ChatsWithoutAgentResponseDto> {
    return new ChatsWithoutAgentResponseDto(
      await this.commandBus.execute<
        DeleteChatsWithoutAgentCommand,
        ChatsWithoutAgentDto
      >(deletionOf(body)),
    );
  }
}
