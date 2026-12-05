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
    }[],
  ) {}
}
