export class OpenSandboxCommand {
  constructor(
    readonly workspaceId: string,
    readonly key: string,
  ) {}
}

export class ReportSandboxPortsCommand {
  constructor(
    readonly sandboxId: string,
    readonly token: string | undefined,
    readonly ports: readonly {
      readonly port: number;
      readonly address: string;
      readonly process: string;
      readonly command: readonly string[];
      readonly cwd: string;
      readonly title: string | null;
    }[],
  ) {}
}

export class KeepSandboxServersCommand {
  constructor(
    readonly sandboxId: string,
    readonly token: string | undefined,
    readonly servers: readonly {
      readonly port: number;
      readonly address: string;
      readonly process: string;
      readonly command: readonly string[];
      readonly cwd: string;
      readonly title: string | null;
      readonly label: string | null;
    }[],
  ) {}
}
