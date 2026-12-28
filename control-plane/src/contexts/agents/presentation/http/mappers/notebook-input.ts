import { inputOf } from '@agents/presentation/http/mappers/agent-input';
import { z } from 'zod';

const base = z.number().int().nonnegative();

const revised = z.object({ base, body: z.string() });

const restored = z.object({ base });

export const revisedNotebookInput = (body: unknown): z.infer<typeof revised> =>
  inputOf(revised, body);

export const restoredNotebookInput = (
  body: unknown,
): z.infer<typeof restored> => inputOf(restored, body);
