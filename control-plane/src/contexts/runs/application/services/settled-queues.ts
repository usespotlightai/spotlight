export class SettledQueues {
  readonly #inputs = new Map<string, string>();

  isSettledWith(workspace: string, inputs: string): boolean {
    return this.#inputs.get(workspace) === inputs;
  }

  settle(workspace: string, inputs: string): void {
    this.#inputs.set(workspace, inputs);
  }

  forget(workspace: string): void {
    this.#inputs.delete(workspace);
  }

  keepOnly(workspaces: ReadonlySet<string>): void {
    for (const workspace of this.#inputs.keys()) {
      if (!workspaces.has(workspace)) {
        this.#inputs.delete(workspace);
      }
    }
  }
}
