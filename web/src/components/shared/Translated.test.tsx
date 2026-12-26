import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Translated } from '@/components/shared/Translated';
import { i18n } from '@/lib/i18n';

const textOf = (key: string, values: Record<string, string>) => {
  i18n.addResource('en', 'translation', 'probe', key);
  const { container } = render(
    <Translated
      // @ts-expect-error The probe is not in the messages of the app.
      message="probe"
      values={values}
      parts={{ station: <b>Build</b>, page: <i /> }}
    />,
  );

  return container.innerHTML;
};

describe('Translated', () => {
  it('puts the elements where the message has their tags', () => {
    expect(textOf('Open <page>it</page> at <station/>.', {})).toBe(
      'Open <i>it</i> at <b>Build</b>.',
    );
  });

  it('shows a tag in a value as text', () => {
    expect(textOf('{{title}} at <station/>', { title: '<page>a & b' })).toBe(
      '&lt;page&gt;a &amp; b at <b>Build</b>',
    );
  });
});
