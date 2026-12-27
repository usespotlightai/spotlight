import { BUILT_IN_INTEGRATIONS } from '@integrations/domain/services/built-in-integrations';
import { compileIntegration } from '@integrations/infrastructure/integrations/integration.compile';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { describe, expect, it } from 'vitest';

const expressions = new CelExpressionEngine();

describe('the built-in integrations', () => {
  it.each(BUILT_IN_INTEGRATIONS.map((each) => [each.key.value, each] as const))(
    'compile %s without a problem or a warning',
    (key, { definition }) => {
      const compiled = compileIntegration(definition, expressions);

      expect(compiled).toMatchObject({ ok: true });
      expect('warnings' in compiled ? compiled.warnings : []).toEqual([]);
      expect(definition['integration']).toBe(key);
    },
  );
});
