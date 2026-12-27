import { SlackAppPicture } from '@integrations/domain/value-objects/slack-app-picture.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';
import { describe, expect, it } from 'vitest';

describe('SlackAppPicture', () => {
  it('is the shape and the color of an avatar', () => {
    const picture = SlackAppPicture.of({ shape: 'star', color: 'amber' });

    expect(picture.value).toBe('star-amber');
    expect(picture.equals(SlackAppPicture.rehydrate('star-amber'))).toBe(true);
    expect(picture.equals(SlackAppPicture.rehydrate('star-teal'))).toBe(false);
  });

  it.each(['../star', 'Star', ''])('refuses the shape "%s"', (shape) => {
    expect(() => SlackAppPicture.of({ shape, color: 'amber' })).toThrow(
      InvalidIdentifierError,
    );
    expect(() => SlackAppPicture.rehydrate(`${shape}-amber`)).toThrow(
      InconsistentStateError,
    );
  });
});
