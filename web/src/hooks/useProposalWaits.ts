import { useState, useSyncExternalStore } from 'react';

import {
  type ProposalOutcome,
  type ProposalWait,
  type ProposalWaitEvent,
  proposalWaitMachine,
} from '@/lib/proposal-wait-machine';

/** What outlives the card of a proposal: a card that is docked goes away as soon as its proposal is decided. */
export class ProposalWaits {
  readonly #waits = new Map<number, ProposalWait>();
  readonly #reasons = new Map<number, string>();
  readonly #listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  waitOf(key: number): ProposalWait | null {
    return this.#waits.get(key) ?? null;
  }

  dispatch(key: number, event: ProposalWaitEvent): ProposalOutcome {
    const before = this.waitOf(key);
    const { wait, outcome } = proposalWaitMachine(before, event);

    if (wait !== before) {
      if (wait === null) {
        this.#waits.delete(key);
      } else {
        this.#waits.set(key, wait);
      }
      this.#tell();
    }

    return outcome;
  }

  /** Why a person is about to dismiss it. Null until they start to. */
  reasonOf(key: number): string | null {
    return this.#reasons.get(key) ?? null;
  }

  setReason(key: number, reason: string | null): void {
    if (reason === null) {
      this.#reasons.delete(key);
    } else {
      this.#reasons.set(key, reason);
    }
    this.#tell();
  }

  #tell(): void {
    for (const listener of this.#listeners) {
      listener();
    }
  }
}

/** Of: the task or chat with the proposals. Their numbers say nothing about those of another one. */
export function useProposalWaits(of: string): ProposalWaits {
  const [kept, setKept] = useState(() => ({ of, waits: new ProposalWaits() }));

  if (kept.of === of) {
    return kept.waits;
  }

  const next = { of, waits: new ProposalWaits() };
  setKept(next);

  return next.waits;
}

export function useDismissalReason(
  waits: ProposalWaits,
  key: number,
): string | null {
  return useSyncExternalStore(waits.subscribe, () => waits.reasonOf(key));
}

export function useProposalWait(
  waits: ProposalWaits,
  key: number,
): ProposalWait | null {
  return useSyncExternalStore(waits.subscribe, () => waits.waitOf(key));
}
