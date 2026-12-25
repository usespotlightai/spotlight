export const SANDBOX_VISITORS = Symbol('SANDBOX_VISITORS');

export interface SandboxVisitorsPort {
  mayOpen(person: string, sandboxId: string): Promise<boolean>;
}
