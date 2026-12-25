import type { Credential } from '@secrets/application/contracts/credential.contract';

export const CREDENTIAL_ENCRYPTION = Symbol('CREDENTIAL_ENCRYPTION');

export interface CredentialEncryptionPort {
  // Gets the key of the workspace, for which it can ask the key service, so that a later encrypt does not.
  ready(workspaceId: string): Promise<void>;

  encrypt(
    workspaceId: string,
    label: string,
    credential: Credential,
  ): Promise<string>;

  decrypt(
    workspaceId: string,
    label: string,
    ciphertext: string,
  ): Promise<Credential>;
}
