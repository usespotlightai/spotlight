import { withSourceCautions } from '@replays/application/rendering/source-cautions.text';
import { describe, expect, it } from 'vitest';

const EDITED = {
  teamKey: 'core',
  lineKey: 'delivery',
  cautions: ['owner-unknown'],
  leftFiles: [
    { field: 'prompt', path: 'prompts/build.md', instead: 'prompts/new.md' },
  ],
  movedComments: [
    { field: 'skills', comment: '# why', was: '"a"', now: '"b"' },
  ],
} as const;

const headed = (body: string): string[] =>
  withSourceCautions(body, EDITED)
    .split('\n\n')
    .map((each) => each.slice(0, 24));

describe('withSourceCautions', () => {
  it('asks for a check in a section of its own, before the others and after everything that belongs to none', () => {
    expect(
      headed('What it is.\n\nNot calibrated.\n\n## What changes\n\nA prompt.'),
    ).toEqual(
      [
        'What it is.',
        'The new prompt is in `pro',
        'Not calibrated.',
        '## Check whose line this',
        'Terraform works out whic',
        '## Check the comments',
        '- In `skills`, the comment',
        '## What changes',
        'A prompt.',
      ].map((each) => each.slice(0, 24)),
    );
  });

  it('asks for it last where the description has no sections', () => {
    expect(headed('What it is.\n\nWhy.').slice(2)).toEqual([
      'Why.',
      '## Check whose line this',
      'Terraform works out whic',
      '## Check the comments',
      '- In `skills`, the comme',
    ]);
  });
});
