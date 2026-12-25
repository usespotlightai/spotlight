import type { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import type { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';

// Whether Spotlight takes in a host that it does not know. The report that a host stops can arrive after the host has signed off, so it brings the host back only for work that is still going on there: that of a host that a person deleted.
export const hostCanBeAdded = (
  host: RunnerHost,
  live: readonly Sandbox[],
  now: Date,
): boolean =>
  !host.isStopping || live.some((sandbox) => sandbox.worksOn(host, now));
