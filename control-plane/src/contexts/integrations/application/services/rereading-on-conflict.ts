import { IntegrationConnectionVersionConflictError } from '@integrations/domain/exceptions/integration-connection-version-conflict.error';

const MAX_ATTEMPTS = 5;

// For work that holds whatever else was written to the connection meanwhile. It reads the connection itself, so that each attempt sees the last write.
export const rereadingOnConflict = async (
  work: () => Promise<void>,
): Promise<void> => {
  for (let attempt = 1; ; attempt++) {
    try {
      await work();
      return;
    } catch (error) {
      if (
        !(error instanceof IntegrationConnectionVersionConflictError) ||
        attempt >= MAX_ATTEMPTS
      ) {
        throw error;
      }
    }
  }
};
