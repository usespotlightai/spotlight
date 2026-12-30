import { InMemoryEffects } from '@shared-kernel/application/ports/effects.fake-spec';
import type { EffectsPort } from '@shared-kernel/application/ports/effects.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunTraces } from '@work/application/services/run-traces.service';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { DispatchRepository } from '@work/domain/repositories/dispatch.repository';

export const tracesOver = (
  effects: EffectsPort = new InMemoryEffects(),
  dispatches: Partial<DispatchRepository> = {},
  chats: Partial<ChatRepository> = {},
): RunTraces =>
  new RunTraces(
    effects,
    partial<DispatchRepository>(dispatches),
    partial<ChatRepository>(chats),
    {
      keep: async (mark) => {
        await effects.claim(mark);
      },
    },
  );
