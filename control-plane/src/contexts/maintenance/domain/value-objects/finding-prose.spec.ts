import { InvalidPatternError } from '@maintenance/domain/exceptions/invalid-pattern.error';
import {
  cleanedProse,
  type FindingProse,
  keptProse,
  listedParts,
  type ProseParagraph,
  type ProsePart,
  sameProse,
  station,
  text,
  value,
} from '@maintenance/domain/value-objects/finding-prose';
import {
  UsageFinding,
  type UsageFindingParts,
} from '@maintenance/domain/value-objects/usage-finding.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-01T00:00:00Z');

const REVIEW = { id: StationId.of('station_review'), name: 'Review' };

const PROSE: FindingProse = {
  headline: 'Implementation runs fail bash on 6 tasks',
  paragraphs: [
    [text('Runs at '), station(REVIEW), text(' fail '), value('bash')],
    [value(6), text(' of a '), value('run')],
  ],
  share: { part: 'failing', rest: 'the rest', percent: 40 },
  proposal: [text('Fix what makes '), value('bash'), text(' fail')],
  examplesLead: 'Runs that failed',
};

const partsOf = (prose: FindingProse | null): UsageFindingParts => ({
  detector: 'cost-outlier',
  stationId: StationId.of('station_build'),
  subject: null,
  summary: 'Implementation costs $0.84 per successful run',
  proposal: null,
  measure: { value: 6, threshold: 3, unit: 'USD', currency: 'USD' },
  runs: 6,
  tasks: 6,
  from: NOW,
  to: NOW,
  agentFingerprint: null,
  facts: [],
  examples: [],
  namedTasks: [],
  prose,
});

const kept = (change: Partial<FindingProse>) => () =>
  UsageFinding.of(partsOf({ ...PROSE, ...change }));

const paragraphOf = (count: number): ProseParagraph =>
  Array.from({ length: count }, (_, index) => value(index + 1));

const WRAPPED = '<tool_use_error>No such tool: bash</tool_use_error>';

const ONLY_TAGS = '<tool_use_error></tool_use_error>';

describe('the prose of a usage finding', () => {
  it('is kept when it fits every rule', () => {
    expect(UsageFinding.of(partsOf(PROSE)).prose).toEqual(PROSE);
    expect(() => keptProse(PROSE)).not.toThrow();
  });

  it('has a headline of 1 to 160 characters', () => {
    expect(kept({ headline: '' })).toThrow(InvalidPatternError);
    expect(kept({ headline: '   ' })).toThrow(InvalidPatternError);
    expect(kept({ headline: 'x'.repeat(161) })).toThrow(InvalidPatternError);
    expect(kept({ headline: 'x'.repeat(160) })).not.toThrow();
  });

  it('says what the runs show in 1 to 3 paragraphs', () => {
    expect(kept({ paragraphs: [] })).toThrow(InvalidPatternError);
    expect(
      kept({ paragraphs: Array.from({ length: 4 }, () => paragraphOf(1)) }),
    ).toThrow(InvalidPatternError);
    expect(
      kept({ paragraphs: Array.from({ length: 3 }, () => paragraphOf(1)) }),
    ).not.toThrow();
  });

  it('has at most 40 parts in a paragraph', () => {
    expect(kept({ paragraphs: [paragraphOf(41)] })).toThrow(
      InvalidPatternError,
    );
    expect(kept({ paragraphs: [paragraphOf(40)] })).not.toThrow();
    expect(kept({ proposal: paragraphOf(41) })).toThrow(InvalidPatternError);
  });

  it('has no empty text part and no blank value or station', () => {
    expect(kept({ paragraphs: [[value('bash'), text('')]] })).toThrow(
      InvalidPatternError,
    );
    expect(kept({ paragraphs: [[text('Runs fail '), value('  ')]] })).toThrow(
      InvalidPatternError,
    );
    expect(
      kept({
        paragraphs: [[text('Runs at '), station({ id: REVIEW.id, name: ' ' })]],
      }),
    ).toThrow(InvalidPatternError);
    expect(kept({ proposal: [text('Fix '), value('')] })).toThrow(
      InvalidPatternError,
    );
  });

  it('shows a share as a whole percent from 0 to 100, naming both parts', () => {
    const share = (change: Partial<NonNullable<FindingProse['share']>>) =>
      kept({
        share: { part: 'failing', rest: 'the rest', percent: 40, ...change },
      });

    for (const percent of [50.5, 101, -1]) {
      expect(share({ percent })).toThrow(InvalidPatternError);
    }
    expect(share({ part: ' ' })).toThrow(InvalidPatternError);
    expect(share({ rest: '' })).toThrow(InvalidPatternError);
    expect(share({ percent: 0 })).not.toThrow();
    expect(share({ percent: 100 })).not.toThrow();
    expect(kept({ share: null })).not.toThrow();
  });

  it('leads its example runs with a label of at most 40 characters, or with none', () => {
    expect(kept({ examplesLead: ' ' })).toThrow(InvalidPatternError);
    expect(kept({ examplesLead: 'x'.repeat(41) })).toThrow(InvalidPatternError);
    expect(kept({ examplesLead: 'x'.repeat(40) })).not.toThrow();
    expect(kept({ examplesLead: null })).not.toThrow();
  });

  it('is a copy, so a change to what it was made from does not reach the finding', () => {
    const first: ProsePart[] = [text('Runs fail '), value('bash')];
    const proposal: ProsePart[] = [text('Fix '), value('bash')];
    const paragraphs: ProseParagraph[] = [first];
    const share = { part: 'failing', rest: 'the rest', percent: 40 };
    const finding = UsageFinding.of(
      partsOf({ ...PROSE, paragraphs, proposal, share }),
    );

    first.push(value('again'));
    paragraphs.push([value('more')]);
    proposal.push(value('now'));
    share.percent = 90;

    expect(finding.prose?.paragraphs).toEqual([
      [text('Runs fail '), value('bash')],
    ]);
    expect(finding.prose?.proposal).toEqual([text('Fix '), value('bash')]);
    expect(finding.prose?.share?.percent).toBe(40);
  });

  it('is none when the finding has none', () => {
    expect(UsageFinding.of(partsOf(null)).prose).toBeNull();
    expect(UsageFinding.found(partsOf(null)).prose).toBeNull();
  });
});

describe('the prose of a finding a detector makes', () => {
  it('leaves the harness wrapper out of a value', () => {
    const finding = UsageFinding.found(
      partsOf({ ...PROSE, paragraphs: [[text('Runs say '), value(WRAPPED)]] }),
    );

    expect(finding.prose?.paragraphs).toEqual([
      [text('Runs say '), value('No such tool: bash')],
    ]);
  });

  it('drops a later paragraph whose value held only the wrapper, and keeps the others', () => {
    const finding = UsageFinding.found(
      partsOf({
        ...PROSE,
        paragraphs: [
          [text('Runs fail '), value('bash')],
          [text('Runs say '), value(ONLY_TAGS)],
        ],
      }),
    );

    expect(finding.prose?.paragraphs).toEqual([
      [text('Runs fail '), value('bash')],
    ]);
  });

  it('is none when its first paragraph held only the wrapper, since the others lean on it', () => {
    const prose = {
      ...PROSE,
      paragraphs: [
        [text('Runs say '), value(ONLY_TAGS)],
        [text('Runs fail '), value('bash')],
      ],
    };

    expect(cleanedProse(prose)).toBeNull();
  });

  it('cuts a headline that a long name makes too long, and keeps the finding', () => {
    const finding = UsageFinding.found(
      partsOf({
        ...PROSE,
        headline: `Implementation runs fail ${'x'.repeat(200)}`,
      }),
    );

    expect(finding.prose?.headline.length).toBeLessThanOrEqual(160);
    expect(finding.prose?.headline).toMatch(/^Implementation runs fail x+ …$/u);
  });

  it('proposes nothing when its proposal held only the wrapper', () => {
    const cleaned = cleanedProse({
      ...PROSE,
      proposal: [text('Fix '), value(ONLY_TAGS)],
    });

    expect(cleaned?.proposal).toBeNull();
    expect(
      UsageFinding.found(
        partsOf({ ...PROSE, proposal: [text('Fix '), value(ONLY_TAGS)] }),
      ).prose?.proposal,
    ).toBeNull();
  });

  it('is none when no paragraph is left', () => {
    const prose = {
      ...PROSE,
      paragraphs: [[text('Runs say '), value(ONLY_TAGS)]],
    };

    expect(cleanedProse(prose)).toBeNull();
    expect(UsageFinding.found(partsOf(prose)).prose).toBeNull();
  });

  it('keeps the spacing of its template text', () => {
    const cleaned = cleanedProse({
      ...PROSE,
      paragraphs: [[value(6), text(' of a '), value(WRAPPED)]],
    });

    expect(cleaned?.paragraphs).toEqual([
      [value(6), text(' of a '), value('No such tool: bash')],
    ]);
  });
});

describe('two finding proses', () => {
  it('are the same when both are none, and not when only one is', () => {
    expect(sameProse(null, null)).toBe(true);
    expect(sameProse(null, PROSE)).toBe(false);
    expect(sameProse(PROSE, null)).toBe(false);
    expect(sameProse(PROSE, keptProse(PROSE))).toBe(true);
  });

  it('differ when a station of the same name is another station', () => {
    const at = (id: string): FindingProse => ({
      ...PROSE,
      paragraphs: [
        [text('Runs at '), station({ id: StationId.of(id), name: 'Review' })],
      ],
    });

    expect(sameProse(at('station_review'), at('station_review'))).toBe(true);
    expect(sameProse(at('station_review'), at('station_other'))).toBe(false);
  });

  it('differ by their share or their proposal', () => {
    expect(
      sameProse(PROSE, {
        ...PROSE,
        share: { part: 'failing', rest: 'the rest', percent: 41 },
      }),
    ).toBe(false);
    expect(sameProse(PROSE, { ...PROSE, share: null })).toBe(false);
    expect(
      sameProse(PROSE, {
        ...PROSE,
        proposal: [text('Fix what makes '), value('sh'), text(' fail')],
      }),
    ).toBe(false);
    expect(sameProse(PROSE, { ...PROSE, proposal: null })).toBe(false);
  });

  it('make two findings differ', () => {
    const finding = UsageFinding.of(partsOf(PROSE));

    expect(finding.equals(UsageFinding.of(partsOf(PROSE)))).toBe(true);
    expect(finding.equals(UsageFinding.of(partsOf(null)))).toBe(false);
  });
});

describe('listed parts', () => {
  it('join one, two and three items as a sentence does', () => {
    const items = [[value('a')], [value('b')], [value('c')]];

    expect(listedParts(items.slice(0, 1))).toEqual([value('a')]);
    expect(listedParts(items.slice(0, 2))).toEqual([
      value('a'),
      text(' and '),
      value('b'),
    ]);
    expect(listedParts(items)).toEqual([
      value('a'),
      text(', '),
      value('b'),
      text(' and '),
      value('c'),
    ]);
  });
});
