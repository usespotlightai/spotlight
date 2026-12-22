import { HookRequestDto } from '@integrations/presentation/http/dto/hook-resource.response.dto';
import { describe, expect, it } from 'vitest';

const requestWith = (runners: readonly string[]) =>
  JSON.parse(
    JSON.stringify(
      new HookRequestDto({
        url: 'https://dba.acme.internal/',
        headers: {},
        body: undefined,
        from: 'network',
        runners,
      }),
    ),
  ) as unknown;

describe('HookRequestDto', () => {
  it('leaves runners out when there are none, as released Terraform providers expect', () => {
    expect(requestWith([])).not.toHaveProperty('runners');
    expect(requestWith(['vpc-internal'])).toMatchObject({
      runners: ['vpc-internal'],
    });
  });
});
