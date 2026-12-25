import { maskedOf } from '@maintenance/domain/services/shell-commands';
import {
  cpuMsOf,
  LINEAR_WITHIN_MS,
} from '@shared-kernel/domain/cpu-time.fake-spec';
import { describe, expect, it } from 'vitest';

describe('maskedOf', () => {
  it('hides each quoted part, and leaves a quote without an end', () => {
    expect(maskedOf(`echo "a \\" b" 'c "d' "e`)).toEqual({
      text: 'echo \uE0000\uE001 \uE0001\uE001 "e',
      hidden: ['a \\" b', 'c "d'],
    });
    expect(maskedOf(`"a \\" 'b' c`)).toEqual({
      text: `"a \\" \uE0000\uE001 c`,
      hidden: ['b'],
    });
  });

  it('hides the body of a heredoc, and finds none on the last line', () => {
    expect(maskedOf('cat <<EOF\nit is\nEOF\nls').text).toBe(
      'cat <<EOF \uE0000\uE001\nls',
    );
    expect(maskedOf('cat <<EOF').text).toBe('cat <<EOF');
  });

  it('reads many escaped quotes without an end quickly', () => {
    const quotes = '"\\'.repeat(100_000);

    expect(
      cpuMsOf(() => {
        expect(maskedOf(quotes).text).toBe(quotes);
      }),
    ).toBeLessThan(LINEAR_WITHIN_MS);
  });

  it('reads many openings of a heredoc on the last line quickly', () => {
    const openings = '<<a '.repeat(80_000);

    expect(
      cpuMsOf(() => {
        expect(maskedOf(openings).text).toBe(openings);
      }),
    ).toBeLessThan(LINEAR_WITHIN_MS);
  });
});
