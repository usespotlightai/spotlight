import { useState, useSyncExternalStore } from 'react';

import {
  type ProposalOutcome,
  type ProposalWait,
  type ProposalWaitEvent,
  proposalWaitMachine,
} from '@/lib/proposal-wait-machine';

export class ProposalWaits {
  readonly #waits = new Map<number, ProposalWait>();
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
      for (const listener of this.#listeners) {
        listener();
      }
    }

    return outcome;
  }
}

export function useProposalWaits(): ProposalWaits {
  const [waits] = useState(() => new ProposalWaits());
  return waits;
}

export function useProposalWait(
  waits: ProposalWaits,
  key: number,
): ProposalWait | null {
  return useSyncExternalStore(waits.subscribe, () => waits.waitOf(key));
}
