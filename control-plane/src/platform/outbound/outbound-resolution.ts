import type { OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import type { HostResolution } from '@platform/outbound/host-resolution';
import {
  Agent,
  type Dispatcher,
  getGlobalDispatcher,
  setGlobalDispatcher,
} from 'undici';

/** Gives the process's own fetch, which GitHub's API and git calls go through, names the host resolution resolves (R11-P1-94). */
export class OutboundResolution implements OnModuleInit, OnApplicationShutdown {
  #before: Dispatcher | null = null;
  #agent: Agent | null = null;

  constructor(private readonly resolution: HostResolution) {}

  onModuleInit(): void {
    this.#before = getGlobalDispatcher();
    this.#agent = new Agent({ connect: { lookup: this.resolution.lookup } });
    setGlobalDispatcher(this.#agent);
  }

  async onApplicationShutdown(): Promise<void> {
    const agent = this.#agent;

    if (agent === null) {
      return;
    }

    if (this.#before !== null && getGlobalDispatcher() === agent) {
      setGlobalDispatcher(this.#before);
    }
    this.#agent = null;
    await agent.close();
  }
}
