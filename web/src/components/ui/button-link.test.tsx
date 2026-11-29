import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import { ButtonLink } from '@/components/ui/button-link';

const renderLink = (link: ReactNode) =>
  render(<MemoryRouter>{link}</MemoryRouter>);

describe('ButtonLink', () => {
  it('links inside the app', () => {
    renderLink(<ButtonLink to="/acme">Open the team</ButtonLink>);

    const link = screen.getByRole('link', { name: 'Open the team' });

    expect(link).toHaveAttribute('href', '/acme');
    expect(link).toHaveAttribute('data-slot', 'button-link');
    expect(link).not.toHaveAttribute('target');
  });

  it('opens an outside page in a new tab', () => {
    renderLink(
      <ButtonLink href="https://github.com/acme">Open on GitHub</ButtonLink>,
    );

    const link = screen.getByRole('link', { name: 'Open on GitHub' });

    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('keeps noopener and noreferrer when a caller adds its own rel', () => {
    renderLink(
      <ButtonLink href="https://github.com/acme" rel="external">
        Open on GitHub
      </ButtonLink>,
    );

    expect(screen.getByRole('link', { name: 'Open on GitHub' })).toHaveAttribute(
      'rel',
      'external noopener noreferrer',
    );
  });

  it('opens an outside page in the same tab when asked', () => {
    renderLink(
      <ButtonLink href="https://github.com/apps/acme" target="_self">
        Install on GitHub
      </ButtonLink>,
    );

    const link = screen.getByRole('link', { name: 'Install on GitHub' });

    expect(link).toHaveAttribute('target', '_self');
    expect(link).not.toHaveAttribute('rel');
  });
});
