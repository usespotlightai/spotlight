import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { ChatReadingsPort } from '@work/application/ports/chat-readings.port';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { chatReading } from '@work/infrastructure/persistence/drizzle/schemas/chat.schema';
import { sql } from 'drizzle-orm';

@Injectable()
export class DrizzleChatReadings implements ChatReadingsPort {
  constructor(private readonly context: DrizzleContext) {}

  async record(chatId: ChatId, person: UserId, at: Date): Promise<void> {
    await this.context.db
      .insert(chatReading)
      .values({ chatId: chatId.value, personId: person.value, readAt: at })
      .onConflictDoUpdate({
        target: [chatReading.chatId, chatReading.personId],
        set: {
          readAt: sql`greatest(${chatReading.readAt}, excluded.read_at)`,
        },
      });
  }
}
