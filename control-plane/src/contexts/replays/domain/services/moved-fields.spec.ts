import { movedFields } from '@replays/domain/services/moved-fields';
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

describe('movedFields', () => {
  it('names none when the live config changed only fields the change leaves alone, as a team adding a judge claim', () => {
    const live = block({
      ...SEED.value,
      prompt: 'Build it, carefully.',
      judge: { claims: ['It builds.', 'It passes its tests.'] },
    });

    expect(movedFields(NO_CHECKS, live)).toEqual([]);
  });

  it('names the fields the change writes that the live config moved on from', () => {
    expect(
      movedFields(
        NO_CHECKS,
        block({ ...SEED.value, tools: ['checks', 'web'] }),
      ),
    ).toEqual(['tools']);
    expect(
      movedFields(
        {
          from: SEED,
          to: block({ ...SEED.value, tools: [], prompt: 'Build it, small.' }),
        },
        block({ ...SEED.value, prompt: 'Build it, fast.', tools: ['web'] }),
      ),
    ).toEqual(['prompt', 'tools']);
  });

  it('names none once the live config already took the change, and counts an empty field as unset', () => {
    const { tools: _dropped, ...unset } = SEED.value;

    expect(movedFields(NO_CHECKS, block(unset))).toEqual([]);
    expect(movedFields(NO_CHECKS, NO_CHECKS.to)).toEqual([]);
  });

  it('cannot tell when the blocks show no field the change writes', () => {
    expect(movedFields({ from: SEED, to: SEED }, block())).toBeNull();
  });
});
