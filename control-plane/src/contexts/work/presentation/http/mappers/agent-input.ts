import { BadRequestException } from '@nestjs/common';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

export const agentInput = (value: unknown): string => {
  const agentId = typeof value === 'string' ? value.trim() : '';

  if (!nonEmpty(agentId)) {
    throw new BadRequestException('A chat needs an agent: name its agentId.');
  }

  return agentId;
};
