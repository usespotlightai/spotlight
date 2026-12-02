import { withoutHarnessTags } from '@maintenance/domain/value-objects/harness-tags';
import { describe, expect, it } from 'vitest';

describe('withoutHarnessTags', () => {
  it('drops a harness wrapper anywhere in the text, with its closing tag', () => {
    expect(
      withoutHarnessTags(
        'Implementation runs fail bash on 6 tasks in 14 days: <tool_use_error>Error: No such tool available: bash.</tool_use_error>',
      ),
    ).toBe(
      'Implementation runs fail bash on 6 tasks in 14 days: Error: No such tool available: bash.',
    );
  });

  it('drops a wrapper whose closing tag was cut off', () => {
    expect(
      withoutHarnessTags(
        'Stop a tool call failing in the runs: Implementation runs fail bash on 6 tasks in 14 days: <tool_use_error>Error: No such tool available: bash. Tool …',
      ),
    ).toBe(
      'Stop a tool call failing in the runs: Implementation runs fail bash on 6 tasks in 14 days: Error: No such tool available: bash. Tool …',
    );
  });

  it('keeps other markup', () => {
    expect(
      withoutHarnessTags(
        'Error: <stdin> line 3: Type Array<string> is not <error>here</error>',
      ),
    ).toBe(
      'Error: <stdin> line 3: Type Array<string> is not <error>here</error>',
    );
  });

  it('leaves text without a wrapper as it is', () => {
    expect(withoutHarnessTags('Runs retry Bash 4 times')).toBe(
      'Runs retry Bash 4 times',
    );
  });
});
