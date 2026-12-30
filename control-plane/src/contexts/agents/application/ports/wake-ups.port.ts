import type {
  WakeUpCauseKind,
  WakeUpCauseView,
  WakeUpOutcome,
  WakeUpPlaceView,
  WakeUpTrust,
} from '@agents/application/contracts/wake-up.contract';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const WAKE_UPS = Symbol('WAKE_UPS');

export interface WakeUpRequest {
  readonly agentId: AgentId;
  readonly place: WakeUpPlaceView;
  readonly cause: {
    readonly kind: WakeUpCauseKind;
    // Names the occurrence: the same key for the same agent counts once.
    readonly key: string;
    readonly subject: string;
    readonly instruction: string | null;
  };
}

export interface StartedWakeUp {
  readonly id: string;
  readonly trust: WakeUpTrust;
  readonly causes: readonly WakeUpCauseView[];
}

// Why is null when it was refused before and nobody kept why.
export type RequestedWakeUp =
  | 'waiting'
  | { readonly refused: 'paused' | 'at-ceiling' | 'gone' | null };

export interface WakeUpsPort {
  // Refused while the agent is paused, at its ceiling or gone, and for anything but a question also while it is close to its ceiling. A person's tag is only refused when it is gone. A look back too: it waits for its turn, and WakeUpRefused says why it may not go. A cause joins the wake-up that waits in the same place, except that a look back only joins another one.
  request(request: WakeUpRequest): Promise<RequestedWakeUp>;

  // Before its run is enqueued. Doing it again with the same run changes nothing. Over: it lapsed, was cancelled, ended,
  // or went with its agent, so no run may begin for it.
  start(wakeUpId: string, runId: RunId): Promise<'started' | 'over'>;

  // Does nothing for a run that no wake-up started, or one that has ended already.
  ended(runId: RunId, outcome: WakeUpOutcome): Promise<void>;

  // The conversation it belongs to is gone.
  cancel(wakeUpId: string): Promise<void>;

  // Whether Spotlight ended it because the agent did not answer in time. True as soon as its run is told to stop.
  tookTooLong(wakeUpId: string): Promise<boolean>;

  // The agent need not answer it any more. The key is that of its request. What has no run yet does not wake the agent for
  // it. The same key can wake the agent again then.
  questionClosed(question: {
    readonly agentId: AgentId;
    readonly key: string;
  }): Promise<void>;

  // What a run is still for, or was when it began. Also for a run that never began, while the wake-up waits for one. Null
  // when the wake-up is over without this run, or has another one.
  causesFor(
    wakeUpId: string,
    runId: RunId,
  ): Promise<readonly WakeUpCauseView[] | null>;

  // When the wake-up for that occurrence was over, however it went. Open: it waits, or a run works on it. Null when there is none.
  closingOf(agentId: AgentId, key: string): Promise<Date | 'open' | null>;

  // Null for a run that no wake-up started.
  ofRun(runId: RunId): Promise<StartedWakeUp | null>;
}
