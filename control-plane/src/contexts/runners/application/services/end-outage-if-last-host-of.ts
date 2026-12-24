import { HostOutageVersionConflictError } from '@runners/domain/exceptions/host-outage-version-conflict.error';
import type { HostOutageRepository } from '@runners/domain/repositories/host-outage.repository';
import type { RunnerHostRepository } from '@runners/domain/repositories/runner-host.repository';
import type { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';

// After a host left its pull pool or trust: a person deleted it, or it moved to another one. The caller holds the outage lock of the source since before the host left, so that of two hosts that leave at once the later one sees that it is the last.
export const endOutageIfLastHostOf = async (
  source: CredentialSource,
  input: {
    readonly hosts: RunnerHostRepository;
    readonly outages: HostOutageRepository;
    readonly now: Date;
  },
): Promise<void> => {
  const { hosts, outages, now } = input;
  const outage = await outages.ofSource(source);

  if (
    !outage?.isOverOnceHostsLeave({
      remaining: await hosts.servingThrough(source),
      now,
    })
  ) {
    return;
  }

  try {
    await outages.remove(outage.end(now));
  } catch (error) {
    // A sweep ended it first.
    if (!(error instanceof HostOutageVersionConflictError)) {
      throw error;
    }
  }
};
