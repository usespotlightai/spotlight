export const SANDBOX_SERVERS = Symbol('SANDBOX_SERVERS');

export interface ListeningPortView {
  readonly port: number;
  readonly address: string;
  readonly process: string;
  readonly command: readonly string[];
  readonly cwd: string;
}

export interface SandboxServersPort {
  listeningIn(
    workspaceId: string,
    key: string,
  ): Promise<readonly ListeningPortView[]>;
}
