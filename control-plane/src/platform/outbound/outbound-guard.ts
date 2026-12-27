import type { LookupAddress } from 'node:dns';

import type { OnApplicationShutdown } from '@nestjs/common';
import { fieldOf } from '@platform/json/field-of';
import {
  HostResolution,
  type LookupCallback,
} from '@platform/outbound/host-resolution';
import { OutboundScope } from '@platform/outbound/outbound-scope';
import { isAddress, unreachable } from '@platform/outbound/reachable-addresses';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { HostAllowList } from '@shared-kernel/domain/value-objects/host-allow-list.vo';
import {
  Agent,
  buildConnector,
  type Dispatcher,
  fetch,
  FormData,
} from 'undici';

type Fetch = typeof globalThis.fetch;

type Init = Parameters<typeof fetch>[1];

// The fetch of undici knows only its own forms, and would send any other as the text [object FormData].
const withOwnForm = (init: Init): Init => {
  const sent: unknown = init?.body;

  if (!(sent instanceof globalThis.FormData)) {
    return init;
  }

  const form = new FormData();

  for (const [name, value] of sent) {
    if (typeof value === 'string') {
      form.append(name, value);
    } else {
      form.append(name, value, value.name);
    }
  }

  return { ...init, body: form };
};

const CONNECT_WITHIN_MS = 10_000;
const HEADERS_WITHIN_MS = 120_000;
const IDLE_BODY_MS = 120_000;

const UNLISTED = 'Host is not on the allowed list.';

export class OutboundBlockedError extends Error {
  constructor(
    readonly host: string,
    readonly reason: string,
    readonly scoped = false,
  ) {
    super(`${host}: ${reason}`);
    this.name = 'OutboundBlockedError';
  }
}

export class OutboundGuard implements OnApplicationShutdown {
  readonly fetch: Fetch;
  private readonly agent: Agent;

  constructor(
    private readonly hosts: HostAllowList,
    private readonly loopbackAllowed = false,
    private readonly resolution = new HostResolution(),
  ) {
    const connector = buildConnector({
      timeout: CONNECT_WITHIN_MS,
      lookup: (
        hostname: string,
        options: { all?: boolean },
        done: LookupCallback,
      ) => this.resolved(hostname, options, done),
    });

    const agent = new Agent({
      headersTimeout: HEADERS_WITHIN_MS,
      bodyTimeout: IDLE_BODY_MS,
      connect: (options, done) => {
        const refused = this.refusal(options.hostname);

        if (refused) {
          done(refused, null);
          return;
        }

        connector(options, done);
      },
    });
    this.agent = agent;

    const scoped: Dispatcher = agent.compose(
      (dispatch) => (options, handler) => {
        const refused = this.refusedFor(
          new URL(String(options.origin)).hostname,
        );

        if (refused) {
          throw refused;
        }

        return dispatch(options, handler);
      },
    );

    const guarded = async (
      url: Parameters<typeof fetch>[0],
      init?: Init,
    ): ReturnType<typeof fetch> => {
      try {
        return await fetch(url, {
          ...withOwnForm(init),
          dispatcher: scoped,
        });
      } catch (error) {
        throw blockedIn(error) ?? error;
      }
    };

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    this.fetch = guarded as unknown as Fetch;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.agent.close();
  }

  check(url: string): void {
    const refused = this.refusedFor(new URL(url).hostname);

    if (refused) {
      throw refused;
    }
  }

  private refusedFor(hostname: string): OutboundBlockedError | null {
    const host = hostname.toLowerCase();
    const scopeRefusal = OutboundScope.refusalFor(host);

    return (
      this.unlisted(host) ??
      (scopeRefusal === null
        ? null
        : new OutboundBlockedError(host, scopeRefusal, true))
    );
  }

  private unlisted(hostname: string): OutboundBlockedError | null {
    const host = hostname.toLowerCase();

    return this.hosts.allows(host)
      ? null
      : new OutboundBlockedError(host, UNLISTED);
  }

  private refusal(hostname: string): OutboundBlockedError | null {
    const host = hostname.toLowerCase();
    const unlisted = this.unlisted(host);

    if (unlisted) {
      return unlisted;
    }

    if (isAddress(host)) {
      const reason = unreachable(
        host,
        this.hosts.named(host),
        this.loopbackAllowed,
      );

      return nonEmpty(reason)
        ? new OutboundBlockedError(host, `The address ${reason}`)
        : null;
    }

    return null;
  }

  private resolved(
    hostname: string,
    options: { all?: boolean },
    done: LookupCallback,
  ): void {
    this.resolution.lookup(
      hostname,
      { ...options, all: true },
      (error, found) => {
        const addresses: LookupAddress[] = Array.isArray(found) ? found : [];

        if (error) {
          done(error, []);
          return;
        }

        const named = this.hosts.named(hostname);

        for (const each of addresses) {
          const reason = unreachable(each.address, named, this.loopbackAllowed);

          if (nonEmpty(reason)) {
            done(
              new OutboundBlockedError(
                hostname.toLowerCase(),
                `The host resolves to ${each.address}, which ${reason}`,
              ),
              [],
            );
            return;
          }
        }

        const first = firstOf(addresses);

        if (options.all) {
          done(null, addresses);
        } else if (first !== undefined) {
          done(null, first.address, first.family);
        } else {
          done(
            Object.assign(new Error(`${hostname} resolves to nothing`), {
              code: 'ENOTFOUND',
            }),
            [],
          );
        }
      },
    );
  }
}

const blockedIn = (error: unknown): OutboundBlockedError | null => {
  for (
    let at: unknown = error;
    at instanceof Error;
    at = fieldOf(at, 'cause')
  ) {
    if (at instanceof OutboundBlockedError) {
      return at;
    }
  }

  return null;
};
