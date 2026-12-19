import type { StationTheme } from '@replays/application/ports/station-themes.port';
import { clippedText } from '@replays/application/rendering/markdown-text';
import {
  draftsChange,
  type JudgeDraft,
} from '@replays/domain/services/judge-draft';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

const MAX_CLAIM = 160;

export interface DraftRunText {
  readonly runId: string;
  readonly title: string | null;
}

// The judge passes work people sent back: those runs, the pattern people sent them back for, and the claim drafted from it.
export interface SentBackDraftText {
  readonly runs: readonly DraftRunText[];
  readonly pattern: { readonly id: string; readonly key: string } | null;
  readonly claim: string | null;
}

// The judge fails work people accepted on a claim: those runs, and the claim reworded.
export interface AcceptedDraftText {
  readonly runs: readonly DraftRunText[];
  readonly claim: string;
  readonly rewrite: string;
}

// What a person can take instead of a judge search, as a config pull request (R11-P2-93, R11-P2-97).
export interface JudgeDraftText {
  readonly sentBack: SentBackDraftText | null;
  readonly accepted: AcceptedDraftText | null;
  // Whether the draft changes a claim a person can propose.
  readonly proposable: boolean;
  // The config pull request a person opened from this draft.
  readonly proposed: DraftProposedText | null;
}

// url: its link once the host has it. open: false once it closed or failed. failed: why Spotlight could not open it.
export interface DraftProposedText {
  readonly url: string | null;
  readonly open: boolean;
  readonly failed: string | null;
}

export interface JudgeDraftFacts {
  readonly draft: JudgeDraft<StationTheme>;
  readonly titles: ReadonlyMap<string, string | null>;
  readonly proposed: DraftProposedText | null;
}

// A quote that ends the sentence keeps its own full stop.
const endedSentence = (text: string): string =>
  /[.!?]”$/.test(text) ? text : `${text}.`;

const quoted = (text: string, max: number): string =>
  `“${clippedText(text.replace(/\s+/g, ' ').trim(), max)}”`;

const runsOf = (count: number): string =>
  `${count} ${count === 1 ? 'run' : 'runs'}`;

const runTextsOf = (
  runs: readonly RunId[],
  titles: ReadonlyMap<string, string | null>,
): readonly DraftRunText[] =>
  runs.map((each) => ({
    runId: each.value,
    title: titles.get(each.value) ?? null,
  }));

// What people corrected in the sent-back runs the judge passed, and the claim that fails them; one short sentence each.
const sentBackSaid = ({ sentBack }: JudgeDraft<StationTheme>): string[] => {
  if (!sentBack) {
    return [];
  }

  const { theme, corrected, passed, claim } = sentBack;

  return [
    ...(theme === null
      ? []
      : corrected > 0
        ? [
            `People sent ${corrected} of the ${runsOf(passed.length)} it passed back for ${theme.key}.`,
          ]
        : [`People send this station's work back for ${theme.key}.`]),
    ...(claim === null
      ? []
      : [
          `Propose the must-hold claim ${quoted(claim, MAX_CLAIM)} to fail them.`,
        ]),
  ];
};

// The rewording; the pull request quotes the judge's own reasons.
const acceptedSaid = ({ accepted }: JudgeDraft<StationTheme>): string[] =>
  accepted
    ? [
        endedSentence(
          `Propose rewording ${quoted(accepted.claim, MAX_CLAIM)} as ${quoted(accepted.rewrite, MAX_CLAIM)}`,
        ),
      ]
    : [];

export const judgeDraftSentences = (
  draft: JudgeDraft<StationTheme>,
  shortfall: 'success' | 'sent-back',
): readonly string[] =>
  shortfall === 'sent-back' ? sentBackSaid(draft) : acceptedSaid(draft);

export const judgeDraftText = ({
  draft,
  titles,
  proposed,
}: JudgeDraftFacts): JudgeDraftText => ({
  sentBack: draft.sentBack && {
    runs: runTextsOf(draft.sentBack.passed, titles),
    pattern: draft.sentBack.theme && {
      id: draft.sentBack.theme.id,
      key: draft.sentBack.theme.key,
    },
    claim: draft.sentBack.claim,
  },
  accepted: draft.accepted && {
    runs: runTextsOf(draft.accepted.failed, titles),
    claim: draft.accepted.claim,
    rewrite: draft.accepted.rewrite,
  },
  proposable: draftsChange(draft),
  proposed,
});
