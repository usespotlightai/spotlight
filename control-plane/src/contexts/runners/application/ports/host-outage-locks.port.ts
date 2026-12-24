import type { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';

export const HOST_OUTAGE_LOCKS = Symbol('HOST_OUTAGE_LOCKS');

// One lock for each pull pool or trust, held for one transaction. A host moves away, a person deletes one, and an outage is raised only under the lock of the pool or trust, so no two of these miss each other. Take it before any other lock, and never two of them.
export interface HostOutageLocksPort {
  holding<T>(source: CredentialSource, work: () => Promise<T>): Promise<T>;
}
