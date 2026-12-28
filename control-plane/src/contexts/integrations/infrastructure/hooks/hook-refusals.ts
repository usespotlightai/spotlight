import { hookAt } from '@integrations/application/rendering/hook-problems';
import type { HookFile } from '@integrations/infrastructure/hooks/hook.schema';
import { piecesIn } from '@integrations/infrastructure/integrations/templating';
import {
  MOST_ADDRESS_CHARACTERS,
  withoutPasswords,
} from '@shared-kernel/domain/address-without-password';
import { firstOf } from '@shared-kernel/domain/item-at';
import { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';

const HAS_SCHEME = /^https?:/i;

// The start of a scheme, whose rest an expression can still write.
const STARTS_A_SCHEME = /^([a-z][a-z0-9+.-]*)?$/i;

const LINE_BREAK = /[\r\n]/;

const urlProblem = (raw: string): string | null => {
  const pieces = piecesIn(raw);
  const first = firstOf(pieces);
  const start = raw.slice(0, first?.at).trimStart();

  if (
    !HAS_SCHEME.test(start) &&
    (first === undefined || !STARTS_A_SCHEME.test(start))
  ) {
    return 'must start with https://. Use http:// only for requests that a host in the team’s network sends';
  }

  // What an expression says is not part of the address yet.
  const fixed = pieces.reduce(
    (text, { written }) => text.replace(written, () => 'x'),
    raw.trimStart(),
  );

  const address = URL.canParse(fixed) ? new URL(fixed) : null;

  if ((address?.href ?? fixed).length > MOST_ADDRESS_CHARACTERS) {
    return `can have at most ${MOST_ADDRESS_CHARACTERS} characters once it is encoded`;
  }

  const hasUserInfo = address
    ? address.username !== '' || address.password !== ''
    : withoutPasswords(fixed) !== fixed;

  return hasUserInfo
    ? 'must not have a user or a password in it. Send them in a header instead'
    : null;
};

const headerProblem = (raw: string, fromNetwork: boolean): string | null => {
  const fixed = piecesIn(raw).reduce(
    (text, { written }) => text.replace(written, () => 'x'),
    raw,
  );

  // Spotlight sends a header without the space around it. A host sends it as it is.
  return LINE_BREAK.test(fromNetwork ? fixed : fixed.trim())
    ? 'has a line break in it. A header must be on one line'
    : null;
};

/**
 * What no new hook may say: its requests would fail. One from the network with a password in its address would go out,
 * but the password would be stored with the call and with the hook, for all to read. A stored hook stays as it is.
 */
export const hookRefusals = (
  file: HookFile,
): readonly ConfigurationProblem[] => {
  const problems: ConfigurationProblem[] = [];
  const refuse = (at: FieldPath, reason: string | null): void => {
    if (reason !== null) {
      problems.push(
        ConfigurationProblem.of({ path: hookAt(file.key), at, reason }),
      );
    }
  };

  file.steps.forEach(({ request }, index) => {
    if (!request) {
      return;
    }

    const at = FieldPath.of(['steps', index, 'request']);

    refuse(at.to('url'), urlProblem(request.url));

    for (const [name, value] of Object.entries(request.headers)) {
      refuse(
        at.to('headers', name),
        headerProblem(value, request.from === 'network'),
      );
    }
  });

  return problems;
};
