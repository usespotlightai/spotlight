import type { InjectedSecrets } from '@secrets/application/contracts/injected-secrets.contract';
import {
  type Redact,
  redactedIn,
  redacting,
} from '@shared-kernel/domain/secrets-in-text';

export interface InjectionRequest {
  readonly url: URL;
  readonly headers: Record<string, string>;
}

const nameOf = (segment: string): string => {
  const [name = ''] = segment.split('=', 1);

  try {
    return decodeURIComponent(name.replaceAll('+', ' '));
  } catch {
    return name;
  }
};

const injectInQuery = (url: URL, name: string, value: string): void => {
  const segments = url.search.slice(1).split('&');
  const injection = `${encodeURIComponent(name)}=${encodeURIComponent(value)}`;
  const at = segments.findIndex((each) => nameOf(each) === name);
  const remaining = segments.filter(
    (each, index) => index === at || nameOf(each) !== name,
  );

  url.search =
    at < 0
      ? [...remaining.filter((each) => each !== ''), injection].join('&')
      : remaining
          .map((each) => (nameOf(each) === name ? injection : each))
          .join('&');
};

export const applyInjected = (
  injected: InjectedSecrets,
  request: InjectionRequest,
): void => {
  for (const each of injected.injected) {
    if (each.location === 'query') {
      injectInQuery(request.url, each.name, each.value.revealed());
      continue;
    }

    for (const name of Object.keys(request.headers)) {
      if (name.toLowerCase() === each.name) {
        delete request.headers[name];
      }
    }

    request.headers[each.name] = each.value.revealed();
  }
};

const redactingInjected = (injected: InjectedSecrets): Redact =>
  redacting(
    injected.injected.flatMap((each) => [
      each.value.revealed(),
      each.bare.revealed(),
    ]),
  );

export const redactInjected = (
  injected: InjectedSecrets,
  text: string,
): string => redactingInjected(injected)(text);

export const redactInjectedIn = (
  injected: InjectedSecrets,
  value: unknown,
): unknown =>
  injected.isEmpty ? value : redactedIn(redactingInjected(injected), value);
