import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ModelKeyForm } from '@/components/features/onboarding/ModelKeyForm';

const KEY = 'sk-ant-api03-not-a-real-key';

const role = vi.fn<() => string>();
const mutate =
  vi.fn<(key: string, options: { onSuccess: () => void }) => void>();
const reset = vi.fn<() => void>();
const setting = {
  isPending: false,
  isError: false,
  error: null as Error | null,
  mutate,
  reset,
};

vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({ data: { role: role() } }),
}));

vi.mock('@/hooks/api/useSetModelKey', () => ({
  useSetModelKey: () => setting,
}));

const field = () => screen.getByLabelText('API key');

beforeEach(() => {
  role.mockReturnValue('owner');
  mutate.mockReset();
  reset.mockReset();
  Object.assign(setting, { isPending: false, isError: false, error: null });
});

describe('ModelKeyForm', () => {
  it.each(['owner', 'admin'])('lets an %s send a key', async (as) => {
    role.mockReturnValue(as);
    render(<ModelKeyForm slug="acme" />);
    const save = screen.getByRole('button', { name: 'Save key' });

    expect(save).toBeDisabled();
    await userEvent.type(field(), KEY);
    await userEvent.click(save);

    expect(mutate).toHaveBeenCalledExactlyOnceWith(KEY, expect.anything());
  });

  it('tells a member whom to ask', () => {
    role.mockReturnValue('member');
    render(<ModelKeyForm slug="acme" />);

    expect(
      screen.getByText('Ask an owner or admin to add the key.'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('API key')).toBeNull();
  });

  it('hides the key, and forgets it once it is saved', async () => {
    mutate.mockImplementation((_key, { onSuccess }) => onSuccess());
    render(<ModelKeyForm slug="acme" />);

    expect(field()).toHaveAttribute('type', 'password');
    await userEvent.type(field(), `${KEY}{Enter}`);

    expect(field()).toHaveValue('');
  });

  it('says why the key was refused until the person changes it', async () => {
    Object.assign(setting, {
      isError: true,
      error: new Error('OpenAI does not accept this key.'),
    });
    render(<ModelKeyForm slug="acme" />);

    expect(screen.getByRole('alert')).toHaveTextContent(
      'OpenAI does not accept this key.',
    );
    expect(field()).toBeInvalid();
    await userEvent.type(field(), 's');

    expect(reset).toHaveBeenCalled();
  });

  it('waits while the key is checked', () => {
    setting.isPending = true;
    render(<ModelKeyForm slug="acme" />);

    expect(field()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Checking…' })).toBeDisabled();
  });
});
