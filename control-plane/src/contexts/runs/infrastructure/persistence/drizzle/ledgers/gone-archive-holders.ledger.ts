import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { GoneArchiveHoldersPort } from '@runs/application/ports/gone-archive-holders.port';
import { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';
import { goneArchiveHolder } from '@runs/infrastructure/persistence/drizzle/schemas/gone-archive-holder.schema';

@Injectable()
export class DrizzleGoneArchiveHolders implements GoneArchiveHoldersPort {
  constructor(private readonly context: DrizzleContext) {}

  async gone(workspaceId: string, workingCopyKey: string): Promise<void> {
    await this.context.db
      .insert(goneArchiveHolder)
      .values({
        workspaceId,
        workingCopyKey: WorkingCopyKey.parse(workingCopyKey).value,
      })
      .onConflictDoNothing();
  }
}
