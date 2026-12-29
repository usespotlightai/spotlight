import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { mentionedPeople } from '@work/domain/services/mentioned-people';
import { describe, expect, it } from 'vitest';

const person = (id: string, name: string) => ({ id: UserId.of(id), name });

const TEAM = [
  person('ada', 'Ada Lovelace'),
  person('ann', 'Ann'),
  person('anna', 'Anna Berg'),
  person('bob1', 'Bob Stone'),
  person('bob2', 'Bob Field'),
  person('zoe', 'Zoë Meyer'),
];

describe('mentionedPeople', () => {
  it.each([
    ['@Ada Lovelace Shall I open it?', ['ada']],
    ['I can do that, @ada.', ['ada']],
    ['@Ann and @Anna, please look', ['ann', 'anna']],
    ['@Annabel is somebody else', []],
    ['@Bob which of you?', []],
    ['@Bob Field, please look', ['bob2']],
    ['@Zoë, please look. @Zoë Meyer?', ['zoe']],
    ['Write to mail@ada.example', []],
    ['Add `@Ada` to the file\n```\n@Ann\n```', []],
  ])('finds in “%s”: %o', (text, ids) => {
    expect(mentionedPeople(text, TEAM).map((each) => each.value)).toEqual(ids);
  });
});
