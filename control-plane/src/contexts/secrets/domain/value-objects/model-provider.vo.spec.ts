import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ModelProvider } from '@secrets/domain/value-objects/model-provider.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { describe, expect, it } from 'vitest';

interface Binding {
  readonly name: string;
  readonly host: string;
  readonly header: string;
  readonly prefix: string;
}

const isBinding = (value: unknown): value is Binding =>
  typeof value === 'object' &&
  value !== null &&
  ['name', 'host', 'header', 'prefix'].every(
    (field) => typeof Reflect.get(value, field) === 'string',
  );

const bindingsIn = (written: unknown): readonly Binding[] => {
  const bindings: unknown =
    typeof written === 'object' && written !== null && 'bindings' in written
      ? written.bindings
      : null;

  if (!Array.isArray(bindings) || !bindings.every(isBinding)) {
    throw new Error('harness-keys.json holds no list of bindings');
  }

  return bindings;
};

// The Go test of the same file holds the runner to it.
const bindings = bindingsIn(
  JSON.parse(
    readFileSync(
      join(
        __dirname,
        '../../../../../../data-plane/protocol/testdata/harness-keys.json',
      ),
      'utf8',
    ),
  ),
);

const SUBSCRIPTION_TOKEN = 'CLAUDE_CODE_OAUTH_TOKEN';

describe('ModelProvider', () => {
  it.each(ModelProvider.all.map((each) => [each.name, each] as const))(
    'injects a key of %s where the runner expects it',
    (_name, { secretName, binding }) => {
      expect(bindings).toContainEqual({
        name: secretName.value,
        host: binding.host.value,
        header: binding.target.name,
        prefix: binding.prefix,
      });
    },
  );

  it.each(ModelProvider.all.map((each) => [each.name, each] as const))(
    'knows each secret that a harness reads an API key of %s from',
    (_name, provider) => {
      const ofProvider = bindings.filter(
        ({ host, name }) =>
          host === provider.binding.host.value && name !== SUBSCRIPTION_TOKEN,
      );

      expect(
        bindings.filter(({ name }) => provider.keyIsNamed(SecretName.of(name))),
      ).toEqual(ofProvider);
    },
  );
});
