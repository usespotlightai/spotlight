import type {
  FetchedSecrets,
  RunSecretFetch,
} from '@secrets/application/contracts/run-secret-fetch.contract';

export const RUN_SECRET_FETCHES = Symbol('RUN_SECRET_FETCHES');

export interface RunSecretFetchesPort {
  fetchSecrets(request: RunSecretFetch): Promise<FetchedSecrets>;
}
