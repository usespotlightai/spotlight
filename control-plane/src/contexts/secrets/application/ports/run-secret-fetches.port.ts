import type {
  FetchedSecrets,
  RunSecretFetch,
} from '@secrets/application/contracts/run-secret-fetch.contract';

export const RUN_SECRET_FETCHES = Symbol('RUN_SECRET_FETCHES');

// Calls record at most once, in one transaction in which nobody can take the run from its runner. False where the runner does not hold it any more, and then record is not called.
export type WhileRunIsHeld = (record: () => Promise<void>) => Promise<boolean>;

export interface RunSecretFetchesPort {
  // Null where the runner did not hold the run any more, so nothing is recorded and no value is opened.
  fetchSecrets(
    request: RunSecretFetch,
    whileHeld: WhileRunIsHeld,
  ): Promise<FetchedSecrets | null>;
}
