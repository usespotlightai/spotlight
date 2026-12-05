export class ListSandboxKeptServersQuery {
  constructor(
    readonly sandboxId: string,
    readonly token: string | undefined,
  ) {}
}
