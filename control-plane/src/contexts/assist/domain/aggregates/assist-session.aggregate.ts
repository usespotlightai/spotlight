import { AssistSessionOrdered } from '@assist/domain/events/assist-session-ordered.event';
import { AssistSessionSettled } from '@assist/domain/events/assist-session-settled.event';
import { AssistSessionSpent } from '@assist/domain/events/assist-session-spent.event';
import { AssistResultNotAcceptedError } from '@assist/domain/exceptions/assist-result-not-accepted.error';
import {
  ASSIST_SESSION_LIFECYCLE,
  type AssistProgressStatus,
} from '@assist/domain/lifecycles/assist-session.lifecycle';
import type { AssistFailureReason } from '@assist/domain/value-objects/assist-failure-reason.vo';
import type { AssistPurpose } from '@assist/domain/value-objects/assist-purpose.vo';
import type { AssistSessionId } from '@assist/domain/value-objects/assist-session-id.vo';
import type { AssistSessionKey } from '@assist/domain/value-objects/assist-session-key.vo';
import type { AssistState } from '@assist/domain/value-objects/assist-state.vo';
import {
  assertRunnable,
  type SessionRunsOn,
} from '@assist/domain/value-objects/session-runs-on';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import {
  type JsonObject,
  type JsonValue,
  sameJson,
} from '@shared-kernel/domain/json-value';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { ModelCall } from '@shared-kernel/domain/value-objects/model-usage.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

/**
 * Where the session is: `ordered` until its run is queued, `running` once it is, then `submitted` with the result
 * its run sent, or `failed`. `model` is the harness and model the run was queued with.
 */
export type AssistProgress = StateOf<
  AssistProgressStatus,
  {
    ordered: object;
    running: { model: string };
    submitted: { model: string; result: JsonValue; settledAt: Date };
    failed: { reason: AssistFailureReason; settledAt: Date };
  }
>;

/** The harness a run was queued on, and the model when the run named one. */
export interface AssistHarness {
  readonly harness: string;
  readonly model: string | null;
}

interface AssistSessionFields {
  readonly id: AssistSessionId;
  readonly workspaceId: WorkspaceId;
  readonly purpose: AssistPurpose;
  readonly key: AssistSessionKey;
  readonly basedOn: RunId;
  readonly run: RunId;
  readonly resultSchema: JsonObject;
  readonly progress: AssistProgress;
  readonly usage: ModelCall | null;
  readonly orderedAt: Date;
  readonly runEndedAt: Date | null;
  readonly version: number;
}

const modelOf = ({ harness, model }: AssistHarness): string =>
  nonEmpty(model) ? `${harness}/${model}` : harness;

export class AssistSession extends EventRecorder {
  private constructor(private readonly fields: AssistSessionFields) {
    super();
  }

  static order(input: {
    id: AssistSessionId;
    workspaceId: WorkspaceId;
    purpose: AssistPurpose;
    key: AssistSessionKey;
    basedOn: RunId;
    run: RunId;
    resultSchema: JsonObject;
    briefing: string;
    files: Readonly<Record<string, string>>;
    runsOn?: SessionRunsOn | null;
    at: Date;
  }): AssistSession {
    if (input.runsOn) {
      assertRunnable(input.runsOn);
    }

    const ordered = AssistSession.rehydrate({
      id: input.id,
      workspaceId: input.workspaceId,
      purpose: input.purpose,
      key: input.key,
      basedOn: input.basedOn,
      run: input.run,
      resultSchema: input.resultSchema,
      progress: { kind: 'ordered' },
      usage: null,
      orderedAt: input.at,
      runEndedAt: null,
      version: 0,
    });

    ordered.record(
      new AssistSessionOrdered(
        input.id,
        input.workspaceId,
        input.purpose,
        input.key,
        input.basedOn,
        input.run,
        input.briefing,
        { ...input.files },
        input.runsOn ? { ...input.runsOn } : null,
      ),
    );

    return ordered;
  }

  static rehydrate(fields: AssistSessionFields): AssistSession {
    if (!Number.isInteger(fields.version) || fields.version < 0) {
      throw new InconsistentStateError(
        'assist session',
        `has an impossible version (${fields.version})`,
      );
    }

    return new AssistSession(fields);
  }

  get id(): AssistSessionId {
    return this.fields.id;
  }

  get workspaceId(): WorkspaceId {
    return this.fields.workspaceId;
  }

  get purpose(): AssistPurpose {
    return this.fields.purpose;
  }

  get key(): AssistSessionKey {
    return this.fields.key;
  }

  get basedOn(): RunId {
    return this.fields.basedOn;
  }

  get run(): RunId {
    return this.fields.run;
  }

  get resultSchema(): JsonObject {
    return this.fields.resultSchema;
  }

  get progress(): AssistProgress {
    return this.fields.progress;
  }

  get usage(): ModelCall | null {
    return this.fields.usage;
  }

  get orderedAt(): Date {
    return this.fields.orderedAt;
  }

  get settledAt(): Date | null {
    const { progress } = this.fields;

    return progress.kind === 'submitted' || progress.kind === 'failed'
      ? progress.settledAt
      : null;
  }

  get runEndedAt(): Date | null {
    return this.fields.runEndedAt;
  }

  get version(): number {
    return this.fields.version;
  }

  get takesResults(): boolean {
    return this.fields.progress.kind === 'running';
  }

  /** Whether the session accepted this very result, so that sending it again is no second result. */
  accepted(result: JsonValue): boolean {
    const { progress } = this.fields;

    return progress.kind === 'submitted' && sameJson(progress.result, result);
  }

  /** What the context that ordered the session sees: a submitted result counts once its run ended or reported usage. */
  get state(): AssistState {
    const { progress, usage, runEndedAt, orderedAt } = this.fields;

    switch (progress.kind) {
      case 'failed':
        return { status: 'failed', reason: progress.reason, usage };
      case 'submitted':
        return runEndedAt !== null || usage !== null
          ? {
              status: 'submitted',
              result: progress.result,
              usage,
              model: progress.model,
            }
          : { status: 'waiting', since: orderedAt };
      case 'ordered':
      case 'running':
        return { status: 'waiting', since: orderedAt };
    }
  }

  /** Notes that its run is queued on the harness and model of the run it is based on. */
  runQueued(on: AssistHarness): AssistSession {
    const { kind } = this.fields.progress;

    return ASSIST_SESSION_LIFECYCLE.can('queue', kind)
      ? this.with({
          progress: {
            kind: ASSIST_SESSION_LIFECYCLE.next('queue', kind),
            model: modelOf(on),
          },
        })
      : this;
  }

  submitted(result: JsonValue, at: Date): AssistSession {
    const { progress } = this.fields;

    if (progress.kind !== 'running') {
      throw new AssistResultNotAcceptedError(progress.kind);
    }

    return this.with({
      progress: {
        kind: ASSIST_SESSION_LIFECYCLE.next('submit', progress.kind),
        model: progress.model,
        result,
        settledAt: at,
      },
    });
  }

  /** Fails a session ordered before sessions named their judge, as a failed run, so its requester asks again on the team's judge. */
  failedOnPinnedModels(at: Date): AssistSession {
    return this.failed('run-failed', at);
  }

  failed(reason: AssistFailureReason, at: Date): AssistSession {
    const { kind } = this.fields.progress;

    return ASSIST_SESSION_LIFECYCLE.can('fail', kind)
      ? this.with({
          progress: {
            kind: ASSIST_SESSION_LIFECYCLE.next('fail', kind),
            reason,
            settledAt: at,
          },
        })
      : this;
  }

  runEnded(failed: boolean, at: Date): AssistSession {
    if (this.fields.runEndedAt !== null) {
      return this;
    }

    return this.with({ runEndedAt: at }).failed(
      failed ? 'run-failed' : 'no-result',
      at,
    );
  }

  usageRecorded(call: ModelCall): AssistSession {
    const recorded = this.with({ usage: { ...call } });

    if (call.cost) {
      recorded.record(
        new AssistSessionSpent(
          this.id,
          this.workspaceId,
          this.purpose,
          this.key,
          call.cost.amount,
          call.cost.currency,
        ),
      );
    }

    return recorded;
  }

  private with(changes: Partial<AssistSessionFields>): AssistSession {
    const next = new AssistSession({ ...this.fields, ...changes });
    const settled = next.state;

    next.inheritEvents(this);

    if (this.state.status === 'waiting' && settled.status !== 'waiting') {
      next.record(
        new AssistSessionSettled(
          next.id,
          next.workspaceId,
          next.purpose,
          next.key,
          settled.status,
        ),
      );
    }

    return next;
  }
}
