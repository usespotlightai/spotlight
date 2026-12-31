import { ChooseDefaultAgentCommand } from '@lines/application/commands/choose-default-agent.command';
import type { ChosenDefaultAgent } from '@lines/application/dto/chosen-default-agent.dto';
import { LineController } from '@lines/presentation/http/controllers/line.controller';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { CommandBus, QueryBus } from '@nestjs/cqrs';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { actorFor } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const choosing = (outcome: ChosenDefaultAgent) => {
  const execute = vi.fn(async () => outcome);
  const controller = new LineController(
    partial<CommandBus>({ execute }),
    partial<QueryBus>({}),
  );

  return {
    execute,
    choose: (body: unknown) =>
      controller.chooseAgent('team_1', 'line_1', body, actorFor()),
  };
};

describe('LineController, choosing a default agent', () => {
  it.each(['juno', null])('passes on %s', async (agent) => {
    const { choose, execute } = choosing('chosen');

    await choose({ agent });

    expect(execute).toHaveBeenCalledWith(
      new ChooseDefaultAgentCommand('team_1', 'line_1', actorFor(), agent),
    );
  });

  it.each([{}, { agent: 7 }, null])('refuses %j', async (body) => {
    const { choose, execute } = choosing('chosen');

    await expect(choose(body)).rejects.toThrow(BadRequestException);
    expect(execute).not.toHaveBeenCalled();
  });

  it('refuses a member, and knows no line that the caller cannot see', async () => {
    await expect(
      choosing('forbidden').choose({ agent: 'juno' }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      choosing('not-found').choose({ agent: 'juno' }),
    ).rejects.toThrow(NotFoundException);
  });
});
