import { InvalidPatternError } from '@maintenance/domain/exceptions/invalid-pattern.error';
import { withoutHarnessTags } from '@maintenance/domain/value-objects/harness-tags';
import { cut } from '@shared-kernel/domain/cut';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

const MAX_PROSE_PARAGRAPHS = 3;

const MAX_PROSE_PARTS = 40;

const MAX_HEADLINE_LENGTH = 160;

const MAX_LEAD_LENGTH = 40;

const PERCENT = 100;

export type ProsePart =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'value'; readonly text: string }
  | {
      readonly kind: 'station';
      readonly stationId: StationId;
      readonly name: string;
    };

export type ProseParagraph = readonly ProsePart[];

export interface ProseShare {
  readonly part: string;
  readonly rest: string;
  readonly percent: number;
}

export interface FindingProse {
  readonly headline: string;
  readonly paragraphs: readonly ProseParagraph[];
  readonly share: ProseShare | null;
  readonly proposal: ProseParagraph | null;
  readonly examplesLead: string | null;
}

export const text = (shown: string): ProsePart => ({
  kind: 'text',
  text: shown,
});

export const value = (shown: string | number): ProsePart => ({
  kind: 'value',
  text: String(shown),
});

export const station = (named: {
  readonly id: StationId;
  readonly name: string;
}): ProsePart => ({
  kind: 'station',
  stationId: named.id,
  name: named.name,
});

const shownOf = (part: ProsePart): string =>
  part.kind === 'station' ? part.name : part.text;

const partFits = (part: ProsePart): boolean =>
  part.kind === 'text' ? part.text.length > 0 : nonEmpty(shownOf(part).trim());

const paragraphFits = (paragraph: ProseParagraph): boolean =>
  paragraph.length > 0 &&
  paragraph.length <= MAX_PROSE_PARTS &&
  paragraph.every(partFits) &&
  paragraph.some((part) => nonEmpty(shownOf(part).trim()));

const shareFits = (share: ProseShare): boolean =>
  nonEmpty(share.part.trim()) &&
  nonEmpty(share.rest.trim()) &&
  Number.isInteger(share.percent) &&
  share.percent >= 0 &&
  share.percent <= PERCENT;

const ensureProseFits = (prose: FindingProse): void => {
  if (
    !nonEmpty(prose.headline.trim()) ||
    prose.headline.length > MAX_HEADLINE_LENGTH
  ) {
    throw new InvalidPatternError(
      `finding prose has a headline of at most ${MAX_HEADLINE_LENGTH} characters`,
    );
  }

  if (
    prose.paragraphs.length === 0 ||
    prose.paragraphs.length > MAX_PROSE_PARAGRAPHS ||
    !prose.paragraphs.every(paragraphFits)
  ) {
    throw new InvalidPatternError(
      `finding prose says what the runs show in 1 to ${MAX_PROSE_PARAGRAPHS} paragraphs, each with something to read and no empty part`,
    );
  }

  if (prose.proposal !== null && !paragraphFits(prose.proposal)) {
    throw new InvalidPatternError(
      'finding prose proposes a change with something to read, or proposes none',
    );
  }

  if (prose.share !== null && !shareFits(prose.share)) {
    throw new InvalidPatternError(
      'finding prose shows a share as a whole percent of a run, naming both parts',
    );
  }

  if (
    prose.examplesLead !== null &&
    (!nonEmpty(prose.examplesLead.trim()) ||
      prose.examplesLead.length > MAX_LEAD_LENGTH)
  ) {
    throw new InvalidPatternError(
      `finding prose leads its example runs with a label of at most ${MAX_LEAD_LENGTH} characters, or with none`,
    );
  }
};

const cleanedPart = (part: ProsePart): ProsePart | null => {
  if (part.kind !== 'value') {
    return part;
  }

  const cleaned = withoutHarnessTags(part.text);

  return nonEmpty(cleaned.trim()) ? { ...part, text: cleaned } : null;
};

const cleanedParagraph = (paragraph: ProseParagraph): ProseParagraph | null => {
  const cleaned = paragraph.map(cleanedPart);

  return cleaned.every((each) => each !== null) ? cleaned : null;
};

export const cleanedProse = (prose: FindingProse): FindingProse | null => {
  const cleaned = prose.paragraphs.map(cleanedParagraph);
  const paragraphs = cleaned.flatMap((each) => (each === null ? [] : [each]));
  const headline = cut(
    withoutHarnessTags(prose.headline).trim(),
    MAX_HEADLINE_LENGTH,
  );

  const lead = firstOf(cleaned);

  return lead === undefined || lead === null || !nonEmpty(headline)
    ? null
    : {
        headline,
        paragraphs,
        share: prose.share && { ...prose.share },
        proposal: prose.proposal && cleanedParagraph(prose.proposal),
        examplesLead: prose.examplesLead,
      };
};

const copiedProse = (prose: FindingProse): FindingProse => ({
  headline: prose.headline,
  paragraphs: prose.paragraphs.map((each) => each.map((part) => ({ ...part }))),
  share: prose.share && { ...prose.share },
  proposal: prose.proposal && prose.proposal.map((part) => ({ ...part })),
  examplesLead: prose.examplesLead,
});

export const keptProse = (prose: FindingProse): FindingProse => {
  ensureProseFits(prose);

  return copiedProse(prose);
};

const samePart = (a: ProsePart, b: ProsePart): boolean =>
  a.kind === b.kind &&
  shownOf(a) === shownOf(b) &&
  (a.kind !== 'station' ||
    (b.kind === 'station' && a.stationId.equals(b.stationId)));

const sameParagraph = (a: ProseParagraph, b: ProseParagraph): boolean =>
  a.length === b.length && a.every((each, index) => samePart(each, b[index]));

export const sameProse = (
  a: FindingProse | null,
  b: FindingProse | null,
): boolean => {
  if (a === null || b === null) {
    return a === b;
  }

  return (
    a.headline === b.headline &&
    a.paragraphs.length === b.paragraphs.length &&
    a.paragraphs.every((each, index) =>
      sameParagraph(each, b.paragraphs[index]),
    ) &&
    (a.proposal === null || b.proposal === null
      ? a.proposal === b.proposal
      : sameParagraph(a.proposal, b.proposal)) &&
    (a.share === null || b.share === null
      ? a.share === b.share
      : a.share.part === b.share.part &&
        a.share.rest === b.share.rest &&
        a.share.percent === b.share.percent) &&
    a.examplesLead === b.examplesLead
  );
};

export const listedParts = (
  items: readonly (readonly ProsePart[])[],
): ProsePart[] =>
  items.flatMap((each, index) => [
    ...(index === 0 ? [] : [text(index === items.length - 1 ? ' and ' : ', ')]),
    ...each,
  ]);
