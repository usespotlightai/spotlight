import type { INestApplication } from '@nestjs/common';
import type { ReadCanaries } from '@replays/application/services/read-canaries.service';
import type { Canary } from '@replays/domain/aggregates/canary.aggregate';
import { CanaryVersionConflictError } from '@replays/domain/exceptions/canary-version-conflict.error';
import { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import { DrizzleCanaryRepository } from '@replays/infrastructure/persistence/drizzle/repositories/canary.repository';

// The app's own canary reader runs alongside the test's, and may save the canary in between:
// read it again then. A canary the app's reader ended is already read, as the test's reader would.
export const readNow = async (
  app: INestApplication,
  reader: ReadCanaries,
  canaryId: string,
): Promise<Canary> => {
  const canary = await app
    .get(DrizzleCanaryRepository)
    .find(CanaryId.of(canaryId));

  if (!canary) {
    throw new Error(`no canary ${canaryId}`);
  }
  if (!canary.isRunning) {
    return canary;
  }

  try {
    return await reader.read(canary);
  } catch (error) {
    if (error instanceof CanaryVersionConflictError) {
      return readNow(app, reader, canaryId);
    }
    throw error;
  }
};
