import type { WrittenAgentChanges } from '@agents/application/commands/change-agent.command';
import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

const avatar = z.object({ shape: z.string(), color: z.string() });

const newAgent = z.object({
  name: z.string(),
  role: z.string().default(''),
  avatar: avatar.nullable().default(null),
});

const changes = z.object({
  name: z.string().optional(),
  role: z.string().optional(),
  avatar: avatar.optional(),
  prompt: z.string().optional(),
  harness: z.string().optional(),
  model: z.string().nullable().optional(),
  effort: z.string().nullable().optional(),
  tools: z.array(z.string()).optional(),
  lines: z.array(z.string()).optional(),
  monthlyCeiling: z.number().optional(),
});

export const inputOf = <T>(schema: z.ZodType<T>, body: unknown): T => {
  const parsed = schema.safeParse(body);

  if (!parsed.success) {
    throw new BadRequestException(
      parsed.error.issues
        .map((issue) => `Field ${issue.path.join('.')}: ${issue.message}.`)
        .join(' '),
    );
  }

  return parsed.data;
};

export const newAgentInput = (body: unknown): z.infer<typeof newAgent> =>
  inputOf(newAgent, body);

export const agentChangesInput = (body: unknown): WrittenAgentChanges =>
  inputOf(changes, body);
