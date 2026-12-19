import type { StationTheme } from '@replays/application/ports/station-themes.port';
import { clippedText } from '@replays/application/rendering/markdown-text';
import { shownReasonOf } from '@replays/application/rendering/shown-reason.text';
import {
  draftsShortfall,
  type JudgeDraft,
} from '@replays/domain/services/judge-draft';
import type { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import {
  type ConfigPullRequestState,
  OPEN_CONFIG_PULL_REQUEST_STATES,
} from '@replays/domain/value-objects/config-pull-request-state';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

const MAX_CLAIM = 160;

const MAX_PATTERN = 100;

export interface DraftRunText {
  readonly runId: string;
  readonly title: string | null;
}

// The judge passes work people sent back: those runs, the pattern people sent them back for, and the claim drafted from it.
export interface SentBackDraftText {
  readonly runs: readonly DraftRunText[];
  readonly pattern: {
    readonly id: string;
    readonly key: string;
    readonly summary: string;
  } | null;
  readonly claim: string | null;
}

// The judge fails work people accepted on a claim: those runs, and the claim limited to the task.
export interface AcceptedDraftText {
  readonly runs: readonly DraftRunText[];
  readonly claim: string;
  readonly rewrite: string;
}

// The config pull request a person opened from the draft: its link once the host has it, its state, and why it is blocked or failed.
export interface DraftProposedText {
  readonly url: string | null;
  readonly state: ConfigPullRequestState;
  readonly reason: string | null;
}

// What a person can take instead of a judge search, as a config pull request (R11-P2-93, R11-P2-97).
export interface JudgeDraftText {
  readonly sentBack: SentBackDraftText | null;
  readonly accepted: AcceptedDraftText | null;
  // Whether a person can propose the draft now.
  readonly proposable: boolean;
  readonly proposed: DraftProposedText | null;
}

interface DraftPullRequestFacts {
  readonly url: string | null;
  readonly state: ConfigPullRequestState;
  readonly reason: ConfigPullRequestReason | null;
}

export interface JudgeDraftFacts {
  readonly draft: JudgeDraft<StationTheme>;
  readonly titles: ReadonlyMap<string, string | null>;
  readonly proposable: boolean;
  readonly pullRequest: DraftPullRequestFacts | null;
}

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

const firstSentenceOf = (message: string): string =>
  (message.split(/(?<=\.)\s/)[0] ?? message).trim().replace(/\.$/, '');

// Why the pull request is blocked or failed, in one sentence; null in any other state.
const reasonTextOf = ({
  state,
  reason,
}: DraftPullRequestFacts): string | null => {
  if (state !== 'blocked' && state !== 'failed') {
    return null;
  }

  const shown = shownReasonOf(reason);
  const lead =
    state === 'blocked'
      ? 'Spotlight cannot open the pull request yet'
      : 'Spotlight could not open the pull request';

  return nonEmpty(shown) ? `${lead}: ${firstSentenceOf(shown)}.` : `${lead}.`;
};

// A take that is open or merged stands in for the fix by hand; one that closed gives it back.
const alive = (pullRequest: DraftPullRequestFacts | null): boolean =>
  pullRequest !== null &&
  (pullRequest.state === 'merged' ||
    OPEN_CONFIG_PULL_REQUEST_STATES.some((each) => each === pullRequest.state));

// Whether the draft stands in for the fix by hand of this figure: a person can propose it, or a take of it is open or merged.
export const draftTakesOver = (
  facts: JudgeDraftFacts,
  shortfall: 'success' | 'sent-back',
): boolean =>
  draftsShortfall(facts.draft, shortfall) &&
  (facts.proposable || alive(facts.pullRequest));

// What people corrected in the sent-back runs the judge passed, then the claim to propose while a person can.
const sentBackSaid = ({ draft, proposable }: JudgeDraftFacts): string[] => {
  const { sentBack } = draft;

  if (!sentBack) {
    return [];
  }

  const { theme, corrected, passed, claim } = sentBack;

  return [
    ...(theme === null || corrected === 0
      ? []
      : [
          `People sent back ${corrected} of these ${runsOf(passed.length)} for ${quoted(theme.summary, MAX_PATTERN)}.`,
        ]),
    ...(claim === null || !proposable
      ? []
      : [
          `Propose the must-hold claim ${quoted(claim, MAX_CLAIM)} to fail them.`,
        ]),
  ];
};

// The figure names the claim; the pull request quotes the judge's own reasons.
const acceptedSaid = ({ draft, proposable }: JudgeDraftFacts): string[] =>
  draft.accepted && proposable
    ? ['Propose limiting it to where the task asks for it.']
    : [];

export const judgeDraftSentences = (
  facts: JudgeDraftFacts,
  shortfall: 'success' | 'sent-back',
): readonly string[] =>
  shortfall === 'sent-back' ? sentBackSaid(facts) : acceptedSaid(facts);

export const judgeDraftText = (facts: JudgeDraftFacts): JudgeDraftText => {
  const { draft, titles, pullRequest } = facts;

  return {
    sentBack: draft.sentBack && {
      runs: runTextsOf(draft.sentBack.passed, titles),
      pattern: draft.sentBack.theme && {
        id: draft.sentBack.theme.id,
        key: draft.sentBack.theme.key,
        summary: draft.sentBack.theme.summary,
      },
      claim: draft.sentBack.claim,
    },
    accepted: draft.accepted && {
      runs: runTextsOf(draft.accepted.failed, titles),
      claim: draft.accepted.claim,
      rewrite: draft.accepted.rewrite,
    },
    proposable: facts.proposable,
    proposed: pullRequest && {
      url: pullRequest.url,
      state: pullRequest.state,
      reason: reasonTextOf(pullRequest),
    },
  };
};
