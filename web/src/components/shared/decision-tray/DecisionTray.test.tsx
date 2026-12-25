import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import { DecisionTray } from '@/components/shared/decision-tray/DecisionTray';
import { Dockable } from '@/components/shared/decision-tray/Dockable';
import { DecisionActions } from '@/components/shared/DecisionActions';
import { DecisionButton } from '@/components/shared/DecisionButton';
import { DecisionControls } from '@/components/shared/DecisionControls';
import { useDecisionTray } from '@/hooks/useDecisionTray';
import { DecisionTrayContext, type DockedDecision } from '@/lib/decision-tray';
import { htmlElement } from '@/test/elements';

const decision = (id: string, label: string): DockedDecision => ({
  id,
  kind: label,
  label,
  groupId: label,
  group: `${label}s`,
  content: <p>{`Decide ${id}`}</p>,
});

const APPROVAL: DockedDecision = {
  id: 'approval',
  kind: 'Approval',
  label: 'Approval',
  groupId: 'approvals',
  group: 'Approvals',
  content: (
    <>
      <DecisionActions
        copy={{ text: 'linear.comment', label: 'Copy linear.comment' }}
        editLabel="Edit linear.comment"
        pending={false}
        onEdit={() => {}}
      />
      <p>Decide approval</p>
      <DecisionControls>
        <DecisionButton>Dismiss</DecisionButton>
        <DecisionButton variant="default">Approve</DecisionButton>
      </DecisionControls>
    </>
  ),
};
const CONNECTION: DockedDecision = {
  ...decision('connection', 'Connect GitHub'),
  kind: 'Connection',
};
const task = (id: string): DockedDecision => ({
  ...decision(id, `Task ${id}`),
  kind: 'Task proposal',
  groupId: 'tasks',
  group: 'Tasks proposed',
});

function Docking({
  conversation = 'task-1',
  decisions,
}: {
  conversation?: string;
  decisions: readonly DockedDecision[];
}) {
  const tray = useDecisionTray(conversation, decisions);

  return (
    <DecisionTrayContext value={tray}>
      <ol aria-label="Thread">
        {[APPROVAL, CONNECTION, decision('setup', 'Setup')].map((each) => (
          <li key={each.id}>
            <Dockable id={each.id}>{`In the thread: ${each.id}`}</Dockable>
          </li>
        ))}
      </ol>
      <DecisionTray tray={tray}>
        <textarea aria-label="Reply" />
      </DecisionTray>
    </DecisionTrayContext>
  );
}

function Thread({ decisions }: { decisions: readonly DockedDecision[] }) {
  const tray = useDecisionTray('task-1', decisions);
  const ids = ['first', 'second', 'between', 'third'];

  return (
    <DecisionTrayContext value={tray}>
      <ol aria-label="Thread">
        {ids.map((id) => (
          <li key={id}>
            <Dockable id={id}>{`In the thread: ${id}`}</Dockable>
          </li>
        ))}
      </ol>
      <DecisionTray tray={tray} />
    </DecisionTrayContext>
  );
}

const tray = () => document.querySelector('[data-slot=decision-tray]');
const pill = (name: string) =>
  within(screen.getByRole('group', { name: 'Waiting for you' })).getByRole(
    'button',
    { name: `Show ${name}` },
  );
const trayShows = (text: string) =>
  screen.getByText(text, { selector: '[data-slot=decision-tray] p' });

describe('DecisionTray', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('docks an open decision above the text bar, and keeps a pill in the thread', () => {
    render(<Docking decisions={[APPROVAL]} />);

    expect(tray()).toBeVisible();
    expect(trayShows('Decide approval')).toBeVisible();
    expect(
      within(screen.getByRole('list', { name: 'Thread' })).getByRole('button', {
        name: 'Waiting for you Approval',
      }),
    ).toBeVisible();
    expect(screen.getByText('In the thread: setup')).toBeVisible();
  });

  it('puts the pager and the decision buttons in one row under the decision, and leaves out copy', () => {
    render(<Docking decisions={[APPROVAL, CONNECTION]} />);

    const row = htmlElement(tray()?.querySelector('footer'));
    expect(within(row).getByText('1 of 2')).toBeVisible();
    expect(within(row).getByRole('button', { name: 'Approve' })).toBeVisible();
    expect(within(row).getByRole('button', { name: 'Dismiss' })).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Edit linear.comment' }),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Copy linear.comment' }),
    ).not.toBeInTheDocument();
  });

  it('collapses into one pill per type, named by the type, and a pill opens its decision', async () => {
    const user = userEvent.setup();
    render(<Docking decisions={[APPROVAL, CONNECTION]} />);

    await user.click(screen.getByRole('button', { name: 'Collapse' }));

    expect(tray()).not.toBeVisible();
    const pills = within(
      screen.getByRole('group', { name: 'Waiting for you' }),
    ).getAllByRole('button');
    expect(pills.map((pill) => pill.textContent)).toEqual([
      'Approval',
      'Connection',
    ]);

    await user.click(pills[1]);

    expect(tray()).toBeVisible();
    expect(trayShows('Decide connection')).toBeVisible();
    expect(
      screen.queryByRole('group', { name: 'Waiting for you' }),
    ).not.toBeInTheDocument();
  });

  it('pages through the decisions it holds', async () => {
    const user = userEvent.setup();
    render(<Docking decisions={[APPROVAL, CONNECTION]} />);

    expect(screen.getByText('1 of 2')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(screen.getByText('2 of 2')).toBeVisible();
    expect(trayShows('Decide connection')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  it('stays collapsed on a new decision, and shows it when opened', async () => {
    const user = userEvent.setup();
    const shown = render(<Docking decisions={[APPROVAL]} />);
    await user.click(screen.getByRole('button', { name: 'Collapse' }));

    shown.rerender(<Docking decisions={[APPROVAL, CONNECTION]} />);

    expect(tray()).not.toBeVisible();
    await user.click(pill('Connection'));
    expect(trayShows('Decide connection')).toBeVisible();
  });

  it('opens expanded in another conversation, and stays collapsed in the one you collapsed', async () => {
    const user = userEvent.setup();
    const first = render(<Docking decisions={[APPROVAL]} />);
    await user.click(screen.getByRole('button', { name: 'Collapse' }));
    first.unmount();

    const second = render(
      <Docking conversation="task-2" decisions={[CONNECTION]} />,
    );
    expect(trayShows('Decide connection')).toBeVisible();
    second.unmount();

    render(<Docking decisions={[APPROVAL]} />);
    expect(tray()).not.toBeVisible();
  });

  it('opens again in a conversation once you open a decision there', async () => {
    const user = userEvent.setup();
    const first = render(<Docking decisions={[APPROVAL]} />);
    await user.click(screen.getByRole('button', { name: 'Collapse' }));
    await user.click(pill('Approval'));
    first.unmount();

    render(<Docking decisions={[APPROVAL]} />);
    expect(trayShows('Decide approval')).toBeVisible();
  });

  it('shows a decision that comes back when opened', async () => {
    const user = userEvent.setup();
    const shown = render(<Docking decisions={[APPROVAL, CONNECTION]} />);
    shown.rerender(<Docking decisions={[CONNECTION]} />);
    await user.click(screen.getByRole('button', { name: 'Collapse' }));

    shown.rerender(<Docking decisions={[APPROVAL, CONNECTION]} />);

    expect(tray()).not.toBeVisible();
    await user.click(pill('Approval'));
    expect(trayShows('Decide approval')).toBeVisible();
  });

  it('moves a decided decision back to the thread', () => {
    const shown = render(<Docking decisions={[APPROVAL, CONNECTION]} />);

    shown.rerender(<Docking decisions={[CONNECTION]} />);

    expect(screen.getByText('In the thread: approval')).toBeVisible();
    expect(trayShows('Decide connection')).toBeVisible();
    expect(screen.queryByText('1 of 2')).not.toBeInTheDocument();
  });

  it('shows nothing above the text bar when no decision is open', () => {
    render(<Docking decisions={[]} />);

    expect(tray()).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Reply' })).toBeVisible();
  });

  it('keeps one row in the thread for each docked decision, and a row opens its decision', async () => {
    const user = userEvent.setup();
    render(
      <Thread decisions={[task('first'), task('second'), task('third')]} />,
    );
    const thread = screen.getByRole('list', { name: 'Thread' });

    const rows = within(thread).getAllByRole('button');
    expect(rows).toHaveLength(3);
    for (const [at, name] of ['first', 'second', 'third'].entries()) {
      expect(rows[at]).toHaveAccessibleName(`Waiting for you Task ${name}`);
    }
    expect(within(thread).getByText('In the thread: between')).toBeVisible();

    await user.click(
      within(thread).getByRole('button', {
        name: 'Waiting for you Task third',
      }),
    );

    expect(trayShows('Decide third')).toBeVisible();
    expect(
      within(thread).getByRole('button', {
        name: 'Waiting for you Task third',
      }),
    ).toHaveAttribute('aria-expanded', 'true');
    expect(
      within(thread).getByRole('button', {
        name: 'Waiting for you Task first',
      }),
    ).toHaveAttribute('aria-expanded', 'false');
  });

  it('collapses the decision when its row is clicked while it is shown', async () => {
    const user = userEvent.setup();
    render(<Thread decisions={[task('first'), task('second')]} />);
    const row = within(screen.getByRole('list', { name: 'Thread' })).getByRole(
      'button',
      { name: 'Waiting for you Task first' },
    );

    await user.click(row);

    expect(tray()).not.toBeVisible();
    expect(row).toHaveAttribute('aria-expanded', 'false');

    await user.click(row);

    expect(trayShows('Decide first')).toBeVisible();
  });

  it('collapses decisions of one type into one pill, which opens the one shown', async () => {
    const user = userEvent.setup();
    render(
      <Thread decisions={[task('first'), task('second'), task('third')]} />,
    );
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Collapse' }));

    const pills = within(
      screen.getByRole('group', { name: 'Waiting for you' }),
    ).getAllByRole('button');
    expect(pills.map((pill) => pill.textContent)).toEqual(['Tasks proposed']);

    await user.click(pills[0]);

    expect(trayShows('Decide second')).toBeVisible();
  });
});
