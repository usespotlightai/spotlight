import { MUST_BE_HTTPS } from '@integrations/domain/value-objects/hook.vo';
import { PathPattern } from '@integrations/domain/value-objects/path-pattern.vo';
import { MOST_ADDRESS_CHARACTERS } from '@shared-kernel/domain/address-without-password';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';

/** A text in a hook, in parts. An expression, whose value nobody knows before the event, is null. */
export type WrittenText = readonly (string | null)[];

export interface WrittenRequest {
  readonly url: WrittenText;
  readonly headers: Readonly<Record<string, WrittenText>>;
  readonly fromNetwork: boolean;
}

export interface HookRefusal {
  readonly at: FieldPath;
  readonly reason: string;
}

const HAS_SCHEME = /^https?:/i;

const IN_THE_CLEAR = /^http:/i;

// The start of a scheme, whose rest an expression can still write.
const STARTS_A_SCHEME = /^([a-z][a-z0-9+.-]*)?$/i;

const USER_INFO = /^https?:[/\\]*[^/\\?#]*@/i;

const BEFORE_HOST = /^https?:[/\\]*(?:[^/\\?#]*@)?/i;

const LINE_BREAK = /[\r\n]/;

// Something stands where an expression is, but nobody knows what.
const withAnX = (written: WrittenText): string =>
  written.map((part) => part ?? 'x').join('');

const hasBlankInHost = (address: string, start: string): boolean => {
  const before = BEFORE_HOST.exec(address)?.[0].length ?? 0;
  const [host] = start
    .trimEnd()
    .slice(before)
    .split(/[/\\?#]/);

  return host.includes(' ');
};

const urlProblems = ({ url, fromNetwork }: WrittenRequest): string[] => {
  const isWhole = !url.includes(null);
  const start = (url[0] ?? '').trimStart();

  if (!HAS_SCHEME.test(start) && (isWhole || !STARTS_A_SCHEME.test(start))) {
    return [
      'must start with https://. Use http:// only for requests that a host in the team’s network sends',
    ];
  }

  const written = withAnX(url).trimStart();
  const address = URL.canParse(written) ? new URL(written) : null;
  const problems: string[] = [];

  if (isWhole ? address === null : hasBlankInHost(written, start)) {
    problems.push(
      'is not a complete address. Write the host without spaces, as in https://acme.com/hooks',
    );
  }

  // Where the whole address is known, the hook itself says so.
  if (!isWhole && !fromNetwork && IN_THE_CLEAR.test(start)) {
    problems.push(MUST_BE_HTTPS);
  }

  const hasUserInfo = address
    ? address.username !== '' || address.password !== ''
    : USER_INFO.test(written);

  if (hasUserInfo && !fromNetwork) {
    problems.push(
      'must not have a user or a password in it, because Spotlight cannot send such a request. To know that a request comes from Spotlight, let the receiver check its signature or its OIDC token',
    );
  }

  if (isWhole && address && address.href.length > MOST_ADDRESS_CHARACTERS) {
    problems.push(
      `can have at most ${MOST_ADDRESS_CHARACTERS} characters once it is encoded`,
    );
  }

  return problems;
};

const headerProblem = (
  value: WrittenText,
  fromNetwork: boolean,
): string | null => {
  const written = withAnX(value);

  // Spotlight sends a header without the space around it. A host sends it as it is.
  return LINE_BREAK.test(fromNetwork ? written : written.trim())
    ? 'has a line break in it. A header must be on one line'
    : null;
};

const requestRefusals = (request: WrittenRequest, at: FieldPath) => [
  ...urlProblems(request).map((reason) => ({ at: at.to('url'), reason })),
  ...Object.entries(request.headers).flatMap(([name, value]) => {
    const reason = headerProblem(value, request.fromNetwork);

    return reason === null ? [] : [{ at: at.to('headers', name), reason }];
  }),
];

/** What no hook is saved with: a request that always fails, or a pattern that no file matches. A hook that is stored with it stays as it is. */
export const hookRefusals = (hook: {
  readonly paths: readonly string[];
  // One for each step, or null for one that calls a tool.
  readonly requests: readonly (WrittenRequest | null)[];
}): readonly HookRefusal[] => [
  ...hook.paths.flatMap((path, index) => {
    const reason = PathPattern.refusalOf(path);

    return reason === null
      ? []
      : [{ at: FieldPath.of(['match', 'paths', index]), reason }];
  }),
  ...hook.requests.flatMap((request, index) =>
    request
      ? requestRefusals(request, FieldPath.of(['steps', index, 'request']))
      : [],
  ),
];
