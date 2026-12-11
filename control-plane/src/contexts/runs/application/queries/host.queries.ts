import type { HostCredentials } from '@runners/application/ports/runner-authenticator.port';

export class HostRequirementsQuery {
  constructor(readonly credential: HostCredentials) {}
}

export class HarnessKeysQuery {
  constructor(
    readonly credential: HostCredentials,
    readonly recipient: string,
  ) {}
}

export class SnapshotRemovalsQuery {
  constructor(readonly credential: HostCredentials) {}
}

export class BaseBuildQuery {
  constructor(
    readonly credential: HostCredentials,
    readonly buildId: string,
  ) {}
}
