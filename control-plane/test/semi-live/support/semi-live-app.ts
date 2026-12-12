import { ASSIST_SESSIONS } from '@assist/application/ports/assist-sessions.port';
import type { TestingModule } from '@nestjs/testing';
import { Test } from '@nestjs/testing';
import { ENV } from '@platform/config/config.constants';
import { parseEnv } from '@platform/config/env';
import {
  type LeasedRunFacts,
  RUN_LEASES,
  type RunLeasesPort,
} from '@runs/application/ports/run-leases.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import {
  BriefedMemories,
  type BriefedMemoriesParts,
  type NamedMemory,
} from '@work/domain/value-objects/briefed-memories.vo';

import type { DevStack } from './dev-stack';
import { pointDatabaseAt } from './settings';

/**
 * The control plane's own providers on the dev stack's database, compiled but never started: no job, worker, outbox
 * or listener runs, so nothing acts on the dev stack. The suite calls the product's services directly.
 */
type TokenOf<T> = symbol | (abstract new (...args: never[]) => T);

export interface SemiLiveApp {
  readonly module: TestingModule;
  get<T>(token: TokenOf<T>): T;
  close(): Promise<void>;
}

/** Leases that a semi-live session's runs hold: only these are leased, as a runner's lease admits their reads. */
export class SemiLiveLeases implements RunLeasesPort {
  private readonly leases = new Map<string, LeasedRunFacts>();

  hold(lease: LeasedRunFacts): void {
    this.leases.set(lease.runId.value, lease);
  }

  release(runId: RunId): void {
    this.leases.delete(runId.value);
  }

  async leasedBy(runId: RunId): Promise<LeasedRunFacts | null> {
    return this.leases.get(runId.value) ?? null;
  }

  async leaseOf(runId: RunId): Promise<LeasedRunFacts> {
    const lease = this.leases.get(runId.value);

    if (!lease) {
      throw new Error(`no semi-live lease on run ${runId.value}`);
    }

    return lease;
  }

  async isStillOn(runId: RunId): Promise<boolean> {
    return this.leases.has(runId.value);
  }

  async claimedBy(runId: RunId): Promise<boolean> {
    return this.leases.has(runId.value);
  }
}

/**
 * Dispatches written before #1344 name their briefed memories by `handle`, and the product now reads `key`: it cannot
 * read those runs at all (R11-P3-37). Until the product reads them, the suite reads a handle as the key, in its own
 * process only, so that it can judge the stored runs from before that change.
 */
const readsLegacyHandles = (): void => {
  const of = BriefedMemories.of.bind(BriefedMemories);
  const keyed = (memory: NamedMemory): NamedMemory => {
    const stored: Partial<NamedMemory> & { readonly handle?: string } = memory;

    const key = stored.key ?? stored.handle;

    if (key === undefined) {
      throw new Error(
        `briefed memory ${memory.id} has neither a key nor a handle`,
      );
    }

    return { id: memory.id, key };
  };

  BriefedMemories.of = (parts: BriefedMemoriesParts): BriefedMemories =>
    of({
      briefed: parts.briefed.map(keyed),
      omitted: parts.omitted.map(keyed),
    });
};

export const openSemiLiveApp = async (
  stack: DevStack,
  overrides: {
    readonly sessions: unknown;
    readonly leases: SemiLiveLeases;
  },
): Promise<SemiLiveApp> => {
  pointDatabaseAt(stack.databaseUrl);
  readsLegacyHandles();

  const { AppModule } = await import('@/app.module');
  const env = { ...parseEnv(), DATABASE_URL: stack.databaseUrl };
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ENV)
    .useValue(env)
    .overrideProvider(ASSIST_SESSIONS)
    .useValue(overrides.sessions)
    .overrideProvider(RUN_LEASES)
    .useValue(overrides.leases)
    .compile();

  return {
    module,
    get: <T>(token: TokenOf<T>): T => module.get<T>(token, { strict: false }),
    close: async () => {
      try {
        await module.close();
      } catch {
        // A provider that was never started may fail to stop; the pools close with the process.
      }
    },
  };
};
