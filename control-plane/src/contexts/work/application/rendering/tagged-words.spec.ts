import { TaggedWords } from '@work/application/rendering/tagged-words';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { describe, expect, it } from 'vitest';

const SAID = '@Milo and @Juno: which file\n\nshould I read first?';

const read = (
  input: Partial<Parameters<typeof TaggedWords.read>[0]> = {},
): ChatMessageBody =>
  TaggedWords.read({
    said: ChatMessageBody.of(SAID),
    agent: 'Juno',
    tagged: ['Juno'],
    surroundings: null,
    earlier: null,
    ...input,
  });

describe('TaggedWords', () => {
  it.each([
    ['who else was tagged', { tagged: ['Milo', 'Juno'] }, 'Milo does it'],
    ['what is written there', { surroundings: 'Bea: it fails' }, '> Bea: it'],
    ['what it missed', { earlier: 'Milo: I am on it' }, '> Milo: I am on it'],
    ['long surroundings', { surroundings: 'a'.repeat(30_000) }, '…'],
    ['much that it missed', { earlier: 'a'.repeat(30_000) }, '> …'],
  ])('tells the agent %s apart from what was said', (_what, input, told) => {
    const body = read(input);

    expect(body.words).toBe(SAID);
    expect(body.notice).toContain(told);
    expect(body.value).toBe(`${SAID}\n\n${body.notice}`);
  });

  it('adds nothing where there is nothing to tell', () => {
    expect(read().notice).toBeNull();
  });

  it('leaves out what has no room under a long message', () => {
    const said = ChatMessageBody.of('a'.repeat(ChatMessageBody.MAX_LENGTH - 9));

    expect(
      read({
        said,
        tagged: ['Milo', 'Juno'],
        surroundings: 'Bea: it fails',
        earlier: 'Milo: I am on it',
      }).value,
    ).toBe(said.value);
  });

  it('keeps words of a person that read like a notice', () => {
    const said =
      'I saw this:\n\nWhat you missed in this thread:\n\n> hi\n\nwhy?';

    expect(
      read({ said: ChatMessageBody.of(said), tagged: ['Juno', 'Milo'] }).words,
    ).toBe(said);
  });
});
