import type {
  PersonReaderPort,
  PersonSummary,
} from '@identity/application/ports/person-reader.port';
import { user } from '@identity/infrastructure/persistence/drizzle/schemas/auth.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { eq, inArray } from 'drizzle-orm';

@Injectable()
export class DrizzlePersonReader implements PersonReaderPort {
  // Inside a transaction it reads on the connection of that. A second one could wait for good once the pool has none left.
  constructor(private readonly context: DrizzleContext) {}

  async find(id: UserId): Promise<PersonSummary | null> {
    const found = firstOf(
      await this.context.db
        .select({ id: user.id, name: user.name, image: user.image })
        .from(user)
        .where(eq(user.id, id.value))
        .limit(1),
    );

    return found ? { ...found, id: UserId.of(found.id) } : null;
  }

  async findMany(
    ids: readonly UserId[],
  ): Promise<ReadonlyMap<string, PersonSummary>> {
    const unique = [...new Set(ids.map((each) => each.value))];

    if (unique.length === 0) {
      return new Map();
    }

    const rows = await this.context.db
      .select({ id: user.id, name: user.name, image: user.image })
      .from(user)
      .where(inArray(user.id, unique));

    return new Map(
      rows.map((each) => [each.id, { ...each, id: UserId.of(each.id) }]),
    );
  }
}
