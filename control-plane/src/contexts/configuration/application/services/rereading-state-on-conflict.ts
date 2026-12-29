import { TerraformStateVersionConflictError } from '@configuration/domain/exceptions/terraform-state-version-conflict.error';

const MAX_ATTEMPTS = 5;

/**
 * Answers a request as though it came after the one that was saved first. Terraform sends a request again when it got no
 * answer, so the other one is often the same, still under way. Each attempt reads the access and the state itself.
 */
export const rereadingStateOnConflict = async <T>(
  work: () => Promise<T>,
): Promise<T> => {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      if (
        !(error instanceof TerraformStateVersionConflictError) ||
        attempt >= MAX_ATTEMPTS
      ) {
        throw error;
      }
    }
  }
};
