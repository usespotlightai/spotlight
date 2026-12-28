import type { IntegrationFile } from '@integrations/infrastructure/integrations/integration.schema';
import { piecesIn } from '@integrations/infrastructure/integrations/templating';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';

type Verify = NonNullable<IntegrationFile['webhook']>['verify'];

export interface VerificationGap {
  readonly at: FieldPath;
  readonly reason: string;
}

interface DeliveryReads {
  readonly body: boolean;
  readonly allHeaders: boolean;
  // By their names, in small letters.
  readonly headers: ReadonlySet<string>;
}

// headers['x-time'], headers[?'x-time'] or headers.host, but not a function such as headers.map(…).
const NAMED_HEADER =
  /(?<![\w.])headers\s*(?:\[\s*\??\s*(?:'([^']*)'|"([^"]*)")\s*\]|\.\s*\??\s*([A-Za-z_]\w*)(?!\s*\(|\w))/g;

const TEXT = /'[^']*'|"[^"]*"/g;

const reads = (name: string, source: string): boolean =>
  new RegExp(`(?<![\\w.])${name}(?!\\w)`).test(source);

/** What an expression reads of a delivery, or null where its texts are written in a way that this does not follow. */
const readsOf = (source: string): DeliveryReads | null => {
  const unnamed = source.replace(NAMED_HEADER, '');

  if (/\\|'''|"""/.test(unnamed) || unnamed.replace(TEXT, '').includes('//')) {
    return null;
  }

  const headers = new Set(
    [...source.matchAll(NAMED_HEADER)].map(([, ...names]) =>
      (names.find((each) => nonEmpty(each)) ?? '').toLowerCase(),
    ),
  );
  const rest = source.replace(NAMED_HEADER, ' ').replace(TEXT, ' ');

  return {
    body: reads('raw', rest) || reads('body', rest),
    allHeaders: reads('headers', rest),
    headers,
  };
};

const freshnessGap = (
  time: string,
  signed: string | undefined,
): string | null => {
  const read = readsOf(time);
  const covered = signed === undefined ? null : readsOf(signed);
  const uncovered = [...(read?.headers ?? [])].filter(
    (each) => !covered?.headers.has(each),
  );

  if (
    !read ||
    read.body ||
    read.allHeaders ||
    uncovered.length === 0 ||
    (signed !== undefined && !covered) ||
    covered?.allHeaders
  ) {
    return null;
  }

  const [name] = uncovered;

  return `reads the time from the header ${name}, which the signature does not cover. Anyone with an old delivery could send it again with a new time. Add the header to signed, or read the time from the body`;
};

const signedGap = (signed: string | undefined): string | null => {
  const read = signed === undefined ? null : readsOf(signed);

  return read && !read.body
    ? 'leaves out the body. Anyone with an old delivery could send it again with another body. Add raw to it'
    : null;
};

const keyGap = (key: string): string | null =>
  piecesIn(key).some(({ written }) => {
    const read = readsOf(written);

    return read && (read.body || read.allHeaders || read.headers.size > 0);
  })
    ? 'comes from the delivery itself, so any sender could use a key of their own. Write the public key of the service here'
    : null;

/** Where the check of a signature lets through what the service never sent. */
export const verificationGaps = (
  verify: Verify | undefined,
): readonly VerificationGap[] => {
  const kind = verify?.hmac ? 'hmac' : 'asymmetric';
  const auth = verify?.hmac ?? verify?.asymmetric;

  if (!auth) {
    return [];
  }

  const at = FieldPath.of(['webhook', 'verify', kind]);
  const found: readonly (readonly [FieldPath, string | null])[] = [
    [at.to('key'), 'key' in auth ? keyGap(auth.key) : null],
    [at.to('signed'), signedGap(auth.signed)],
    [
      at.to('freshness', 'at'),
      auth.freshness ? freshnessGap(auth.freshness.at, auth.signed) : null,
    ],
  ];

  return found.flatMap(([place, reason]) =>
    reason === null ? [] : [{ at: place, reason }],
  );
};
