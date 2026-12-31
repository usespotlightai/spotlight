import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

const chosen = z.object({ agent: z.string().nullable() });

export const defaultAgentInput = (body: unknown): string | null => {
  const parsed = chosen.safeParse(body);

  if (!parsed.success) {
    throw new BadRequestException(
      'Field agent must be the key of an agent, or null.',
    );
  }

  return parsed.data.agent;
};
