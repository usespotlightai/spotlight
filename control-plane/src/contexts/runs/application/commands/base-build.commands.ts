import type { HostCredentials } from '@runners/application/ports/runner-authenticator.port';

export class BuildBaseCommand {
  constructor(
    readonly credential: HostCredentials,
    readonly line: string,
    readonly name: string,
    readonly from: string | null,
  ) {}
}

export class ReportBaseBuildCommand {
  constructor(
    readonly credential: HostCredentials,
    readonly buildId: string,
    readonly hostId: string,
    readonly outcome: 'built' | 'failed',
    readonly error: string | null,
    readonly timings: {
      readonly open: number | null;
      readonly warm: number | null;
      readonly snapshot: number | null;
      readonly close: number | null;
    },
  ) {}
}
