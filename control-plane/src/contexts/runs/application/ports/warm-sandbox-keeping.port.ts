import type {
  KeptWarmSandbox,
  LostWarmSandbox,
  WarmSandboxRequest,
} from '@runs/domain/services/warm-sandbox-demand';

export const WARM_SANDBOX_KEEPING = Symbol('WARM_SANDBOX_KEEPING');

export interface WarmSandboxKeepingPort {
  kept(): Promise<readonly KeptWarmSandbox[]>;

  lostSince(cutoff: Date): Promise<readonly LostWarmSandbox[]>;

  request(request: WarmSandboxRequest, at: Date): Promise<void>;

  retire(sandboxId: string): Promise<void>;
}
