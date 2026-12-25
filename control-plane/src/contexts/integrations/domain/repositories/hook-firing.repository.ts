import type {
  FinishedFiring,
  FiringVersion,
  HookFiring,
} from '@integrations/domain/aggregates/hook-firing.aggregate';
import type { HookFiringId } from '@integrations/domain/value-objects/hook-firing-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const HOOK_FIRINGS = Symbol('HOOK_FIRINGS');

export interface HookFiringPlace {
  readonly id: HookFiringId;
  readonly workspaceId: WorkspaceId;
}

export interface HookFiringRepository {
  add(firing: HookFiring): Promise<boolean>;

  withId(id: HookFiringId): Promise<HookFiring | null>;

  // The first ones to claim, in the order they are due, by name only: one that cannot be read must not keep the others from being found.
  claimCandidates(
    now: Date,
    max: number,
    except: readonly HookFiringId[],
  ): Promise<readonly HookFiringPlace[]>;

  save(firing: HookFiring): Promise<void>;

  finishedBefore(at: Date, max: number): Promise<readonly FinishedFiring[]>;

  remove(firing: FiringVersion): Promise<void>;
}
