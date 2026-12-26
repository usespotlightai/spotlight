import type {
  FetchedSecrets,
  RunSecretFetch,
} from '@secrets/application/contracts/run-secret-fetch.contract';

export const RUN_SECRET_FETCHES = Symbol('RUN_SECRET_FETCHES');

// Records who fetched, in one transaction in which nobody can take the run from its runner. False where the runner does not hold it any more.
export type WhileRunIsHeld = (record: () => Promise<void>) => Promise<boolean>;

export interface RunSecretFetchesPort {
  // Null where the runner did not hold the run any more, so nothing is recorded and no value is opened.
  fetchSecrets(
    request: RunSecretFetch,
    whileHeld: WhileRunIsHeld,
  ): Promise<FetchedSecrets | null>;
}
