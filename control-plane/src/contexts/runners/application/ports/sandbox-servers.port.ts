export const SANDBOX_SERVERS = Symbol('SANDBOX_SERVERS');

type ServerState = 'running' | 'stopped';

export interface SandboxServerView {
  readonly port: number;
  readonly address: string;
  readonly process: string;
  readonly command: readonly string[];
  readonly cwd: string;
  readonly title: string | null;
  readonly label: string | null;
  readonly state: ServerState;
}

export type ServerStart = 'started' | 'running' | 'opening';

export interface SandboxServersPort {
  serversIn(
    workspaceId: string,
    key: string,
  ): Promise<readonly SandboxServerView[]>;

  start(workspaceId: string, key: string, port: number): Promise<ServerStart>;
}
