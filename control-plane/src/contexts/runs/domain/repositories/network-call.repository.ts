import type { NetworkCall } from '@runs/domain/aggregates/network-call.aggregate';
import type { NetworkCallId } from '@runs/domain/value-objects/network-call-id.vo';
import type { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const NETWORK_CALL_REPOSITORY = Symbol('NETWORK_CALL_REPOSITORY');

export interface NetworkCallPlace {
  readonly id: NetworkCallId;
  readonly workspaceId: WorkspaceId;
}

export interface NetworkCallRepository {
  add(call: NetworkCall): Promise<void>;

  save(call: NetworkCall): Promise<void>;

  find(id: NetworkCallId): Promise<NetworkCall | null>;

  // Both say where the calls are, without those of `except`, and not what they hold, so that one that cannot be read holds up no other.
  expiringBy(
    now: Date,
    max: number,
    except: readonly string[],
  ): Promise<readonly NetworkCallPlace[]>;

  completedBy(
    at: Date,
    max: number,
    except: readonly string[],
  ): Promise<readonly NetworkCallPlace[]>;

  // The oldest waiting call the offer matches. Must lock the call it returns until the transaction ends, skipping locked calls.
  nextWaiting(
    workspaceId: WorkspaceId,
    offer: RunnerOffer,
    now: Date,
  ): Promise<NetworkCall | null>;
}
