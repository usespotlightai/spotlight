import { pushNoteOf } from '@replays/application/rendering/push-note.text';
import { AskedPush } from '@replays/domain/value-objects/asked-push.vo';
import { PlannedRef } from '@replays/domain/value-objects/planned-ref.vo';
import { describe, expect, it } from 'vitest';

describe('pushNoteOf', () => {
  it('says that no commit was sent, as the check then has nothing else to go by', () => {
    const push = AskedPush.of(
      PlannedRef.of({ pullRequest: 42 }),
      'unknown',
      [],
    );

    expect(pushNoteOf(push)).toBe(
      'No commit was sent, so Spotlight could not tell if this is the newest push of PR #42. This check runs on its own. It does not stop other checks.',
    );
  });
});
