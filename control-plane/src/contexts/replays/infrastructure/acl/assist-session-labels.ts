import type {
  AssistSessionLabelSource,
  LabelledSession,
  SessionLabel,
} from '@assist/application/ports/assist-session-labels.port';
import { JudgeSessionTitles } from '@replays/application/rendering/judge-session.text';
import {
  CHANGE_JUDGE_PURPOSE,
  SIDE_BY_SIDE_JUDGE_PURPOSE,
} from '@replays/infrastructure/judging/assist-rounds';

/** Names the assist sessions replays orders, by their purpose. */
export class ReplaysSessionLabels implements AssistSessionLabelSource {
  readonly context = 'replays';

  labelOf(session: LabelledSession): SessionLabel | null {
    switch (session.purpose) {
      case CHANGE_JUDGE_PURPOSE:
        return JudgeSessionTitles.judging(session.basedOn);
      case SIDE_BY_SIDE_JUDGE_PURPOSE:
        return JudgeSessionTitles.comparing(session.basedOn);
      default:
        return null;
    }
  }
}
