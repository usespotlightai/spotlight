import {
  changeStatusOf,
  reverseOf,
} from '@replays/domain/services/change-status';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { describe, expect, it } from 'vitest';

const block = (fields: Record<string, unknown> = {}) =>
  StationBlock.of({ key: 'implementation', kind: 'work', ...fields });

const SEED = block({
  tools: ['checks'],
  prompt: 'Build it.',
  judge: { claims: ['It builds.'] },
});

// R11-P2-95's no-checks-tool: it writes only the tools.
const NO_CHECKS = { from: SEED, to: block({ ...SEED.value, tools: [] }) };

describe('changeStatusOf', () => {
  it('is pending while the fields the change writes are as it was proved on, though the live config changed others, as a team adding a judge claim', () => {
    const live = block({
      ...SEED.value,
      prompt: 'Build it, carefully.',
      judge: { claims: ['It builds.', 'It passes its tests.'] },
    });

    expect(changeStatusOf(NO_CHECKS, SEED)).toEqual({ kind: 'pending' });
    expect(changeStatusOf(NO_CHECKS, live)).toEqual({ kind: 'pending' });
  });

  it('names the fields the change writes that the live config moved on from', () => {
    expect(
      changeStatusOf(
        NO_CHECKS,
        block({ ...SEED.value, tools: ['checks', 'web'] }),
      ),
    ).toEqual({ kind: 'drift', fields: ['tools'] });
    expect(
      changeStatusOf(
        {
          from: SEED,
          to: block({ ...SEED.value, tools: [], prompt: 'Build it, small.' }),
        },
        block({ ...SEED.value, prompt: 'Build it, fast.', tools: ['web'] }),
      ),
    ).toEqual({ kind: 'drift', fields: ['prompt', 'tools'] });
  });

  it('is live once the live config took the change, beside a team’s edit to another field, and counts an empty field as unset', () => {
    const { tools: _dropped, ...unset } = SEED.value;

    expect(changeStatusOf(NO_CHECKS, block(unset))).toEqual({ kind: 'live' });
    expect(changeStatusOf(NO_CHECKS, NO_CHECKS.to)).toEqual({ kind: 'live' });
    expect(
      changeStatusOf(
        NO_CHECKS,
        block({ ...NO_CHECKS.to.value, judge: { claims: ['Other.'] } }),
      ),
    ).toEqual({ kind: 'live' });
  });

  it('reads a revert the other way: live once the pick’s fields are back', () => {
    expect(changeStatusOf(reverseOf(NO_CHECKS), SEED)).toEqual({
      kind: 'live',
    });
    expect(changeStatusOf(reverseOf(NO_CHECKS), NO_CHECKS.to)).toEqual({
      kind: 'pending',
    });
  });

  it('cannot tell when the blocks show no field the change writes', () => {
    expect(changeStatusOf({ from: SEED, to: SEED }, block())).toBeNull();
  });

  it('takes a field for unwritten that the change only stores with its accents in the other form', () => {
    const from = block({ prompt: 'Pr\u00fcfe es.', tools: ['checks'] });
    const accents = block({ prompt: 'Pru\u0308fe es.', tools: ['checks'] });
    const both = block({ prompt: 'Pru\u0308fe es.', tools: [] });
    const edited = { prompt: 'Pr\u00fcfe es, bitte.' };

    expect(changeStatusOf({ from, to: accents }, from)).toBeNull();
    expect(changeStatusOf({ from: accents, to: from }, accents)).toBeNull();
    expect(
      changeStatusOf({ from, to: both }, block({ ...from.value, ...edited })),
    ).toEqual({ kind: 'pending' });
    expect(
      changeStatusOf({ from, to: both }, block({ ...both.value, ...edited })),
    ).toEqual({ kind: 'live' });
  });
});
