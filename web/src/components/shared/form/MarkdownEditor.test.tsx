import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { MarkdownEditor } from '@/components/shared/form/MarkdownEditor';
import { write } from '@/test/lexical';

const LINES = 'QUESTION 1: Which repository?\nQUESTION 2: Which channel?';

const shown = (keepLineBreaks?: boolean) => {
  render(
    <MarkdownEditor
      readOnly
      keepLineBreaks={keepLineBreaks}
      initialValue={LINES}
      placeholder=""
      ariaLabel="Note"
    />,
  );

  return screen.getByRole('textbox', { name: 'Note' });
};

describe('MarkdownEditor', () => {
  it('flows hard-wrapped lines into one paragraph when it is read-only', () => {
    const text = shown();

    expect(text.querySelector('br')).toBeNull();
    expect(text).toHaveTextContent(
      'QUESTION 1: Which repository? QUESTION 2: Which channel?',
    );
  });

  it('keeps each line on its own line when it keeps line breaks', () => {
    expect(shown(true).querySelectorAll('br')).toHaveLength(1);
  });

  it('shows inline code as one box, so a flag like --json does not break across lines', () => {
    render(
      <MarkdownEditor
        readOnly
        initialValue="- Tasks: `probe: --json flag`"
        placeholder=""
        ariaLabel="Brief"
      />,
    );

    const code = screen.getByText('probe: --json flag');

    expect(code.closest('code')).not.toBeNull();
    expect(code).toHaveClass('inline-block', 'max-w-full');
  });

  it('keeps inline code inline while a person edits, so the caret moves through it', () => {
    render(
      <MarkdownEditor
        initialValue="Run `probe --json` first"
        placeholder=""
        ariaLabel="Brief"
      />,
    );

    expect(screen.getByText('probe --json')).not.toHaveClass('inline-block');
  });

  const editing = (initialValue: string) => {
    const onChange = vi.fn<(markdown: string) => void>();
    render(
      <MarkdownEditor
        initialValue={initialValue}
        onChange={onChange}
        placeholder=""
        ariaLabel="Description"
      />,
    );

    return {
      editor: screen.getByRole('textbox', { name: 'Description' }),
      written: () => onChange.mock.lastCall?.[0],
    };
  };

  it('does not add a second bullet when a dash is typed in a bullet list', async () => {
    const { editor, written } = editing('- first\n- ');

    await write(editor, '-');
    await write(editor, ' ');
    await write(editor, 'item');

    expect(written()).toBe('- first\n- item');
  });

  it('does not add a second number when one is typed in a numbered list', async () => {
    const { editor, written } = editing('1. first\n2. ');

    await write(editor, '2.');
    await write(editor, ' ');
    await write(editor, 'item');

    expect(written()).toBe('1. first\n2. item');
  });

  it('keeps a dash typed later in a list item', async () => {
    const { editor, written } = editing('- first');

    await write(editor, ' - ');

    expect(written()).toBe('- first - ');
  });

  it.each([
    '<script>window.ran = true</script>',
    '<img src="x" onerror="window.ran = true">',
    '<svg onload="window.ran = true"><circle /></svg>',
    '<iframe srcdoc="<script>window.ran = true</script>"></iframe>',
    '<details open ontoggle="window.ran = true"><summary>a</summary></details>',
    '<a href="javascript:window.ran = true">a</a>',
    'See <table></table> there<br><style>p { color: red }</style>',
  ])('shows the HTML in a text as the text it is: %s', async (html) => {
    const editor = (value: string) => (
      <MarkdownEditor
        readOnly
        initialValue={value}
        placeholder=""
        ariaLabel="Note"
      />
    );
    const { rerender } = render(editor(html));
    const text = screen.getByRole('textbox', { name: 'Note' });
    const expectPlain = (shown: string) => {
      expect(text).toHaveTextContent(shown);
      expect(
        text.querySelector(
          'script, img, svg, iframe, details, table, style, [href], [onerror], [onload], [ontoggle]',
        ),
      ).toBeNull();
      expect(window).not.toHaveProperty('ran');
    };

    expectPlain(html);
    rerender(editor(`Again: ${html}`));
    await waitFor(() => expectPlain(`Again: ${html}`));
  });

  it('gives a link to a script no address to run', () => {
    render(
      <MarkdownEditor
        readOnly
        initialValue="[a](javascript:alert(1))"
        placeholder=""
        ariaLabel="Note"
      />,
    );

    expect(
      screen
        .getByRole('textbox', { name: 'Note' })
        .querySelector('[href^="javascript"]'),
    ).toBeNull();
  });
});
