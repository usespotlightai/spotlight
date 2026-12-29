import type {
  NetworkCallState,
  NetworkCallsPort,
  NetworkRequest as Request,
} from '@runs/application/ports/network-calls.port';
import { NetworkCall } from '@runs/domain/aggregates/network-call.aggregate';
import { NetworkCallVersionConflictError } from '@runs/domain/exceptions/network-call-version-conflict.error';
import { UnknownNetworkCallError } from '@runs/domain/exceptions/unknown-network-call.error';
import type {
  NetworkCallPlace,
  NetworkCallRepository,
} from '@runs/domain/repositories/network-call.repository';
import { NetworkCallId } from '@runs/domain/value-objects/network-call-id.vo';
import { NetworkRequest } from '@runs/domain/value-objects/network-request.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type {
  EntriesApart,
  EntriesApartOf,
} from '@shared-kernel/application/services/entries-apart';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const POLL_INTERVAL_MS = 250;

const MAX_AT_ONCE = 50;

export class NetworkCalls implements NetworkCallsPort {
  readonly #expiring: EntriesApart;

  readonly #purging: EntriesApart;

  constructor(
    private readonly calls: NetworkCallRepository,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    apart: EntriesApartOf,
  ) {
    this.#expiring = apart.job('Expiring network calls');
    this.#purging = apart.job('Purging network calls');
  }

  async queue(
    workspaceId: string,
    request: Request,
    expiresAt: Date,
  ): Promise<string> {
    const call = NetworkCall.queue({
      id: NetworkCallId.of(this.ids.generate()),
      workspaceId: WorkspaceId.of(workspaceId),
      request: NetworkRequest.of(request),
      secrets: request.secrets.map((each) => SecretName.of(each)),
      placement: RunnerPlacement.of(request.runners),
      expiresAt,
      now: this.clock.now(),
    });

    await this.calls.add(call);

    return call.id.value;
  }

  async stateOf(callId: string): Promise<NetworkCallState> {
    return this.viewOf(await this.found(callId), this.clock.now());
  }

  async answered(callId: string, until: Date): Promise<NetworkCallState> {
    for (;;) {
      const call = await this.found(callId);
      const now = this.clock.now();
      const state = this.viewOf(call, now);

      if (state.kind === 'answered') {
        return state;
      }

      if (state.kind === 'expired') {
        return this.stateOnceCompleted(call, call.expire(now));
      }

      if (now.getTime() >= until.getTime()) {
        return this.stateOnceCompleted(call, call.cancel(now));
      }

      await this.clock.sleep(POLL_INTERVAL_MS);
    }
  }

  async expireDue(): Promise<number> {
    const now = this.clock.now();

    return this.changedEach(
      this.#expiring,
      await this.calls.expiringBy(now, MAX_AT_ONCE, this.#expiring.resting()),
      (call) => call.expire(now),
    );
  }

  async purgeCompleted(): Promise<number> {
    const now = this.clock.now();

    return this.changedEach(
      this.#purging,
      await this.calls.completedBy(
        NetworkCall.retentionCutoff(now),
        MAX_AT_ONCE,
        this.#purging.resting(),
      ),
      (call) => (call.isPastRetention(now) ? call.purge(now) : call),
    );
  }

  private async changedEach(
    entries: EntriesApart,
    places: readonly NetworkCallPlace[],
    change: (call: NetworkCall) => NetworkCall,
  ): Promise<number> {
    let changed = 0;

    for (const { id, workspaceId } of places) {
      const worked = await entries.work(
        { key: id.value, about: { workspaceId: workspaceId.value } },
        async () => {
          const call = await this.calls.find(id);

          return (
            call !== null && (await this.saveIfChanged(call, change(call)))
          );
        },
      );

      changed += worked.kind === 'done' && worked.value ? 1 : 0;
    }

    return changed;
  }

  private async found(callId: string): Promise<NetworkCall> {
    const call = await this.calls.find(NetworkCallId.of(callId));

    if (!call) {
      throw new UnknownNetworkCallError(callId);
    }

    return call;
  }

  private viewOf(call: NetworkCall, now: Date): NetworkCallState {
    const view = call.viewAt(now);

    if (view.kind !== 'answered') {
      return view;
    }

    const { response } = view;

    return {
      kind: 'answered',
      response: {
        status: response.status,
        headers: response.headers,
        body: response.body,
        mayBeCut: response.mayBeCut,
        ms: response.ms,
        error: response.error,
      },
    };
  }

  private async stateOnceCompleted(
    call: NetworkCall,
    completed: NetworkCall,
  ): Promise<NetworkCallState> {
    return completed === call || (await this.saveIfChanged(call, completed))
      ? this.viewOf(completed, this.clock.now())
      : this.stateOf(call.id.value);
  }

  private async saveIfChanged(
    call: NetworkCall,
    changed: NetworkCall,
  ): Promise<boolean> {
    if (changed === call) {
      return false;
    }

    try {
      await this.calls.save(changed);
      return true;
    } catch (error) {
      if (error instanceof NetworkCallVersionConflictError) {
        return false;
      }

      throw error;
    }
  }
}
