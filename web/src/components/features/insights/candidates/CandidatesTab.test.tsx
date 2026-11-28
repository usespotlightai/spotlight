import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CandidatesTab } from '@/components/features/insights/candidates/CandidatesTab';
import type { LineResponseDto, StationResponseDto } from '@/lib/api';
import type { InsightsPeriod } from '@/lib/insights';
import { stationNamesOf } from '@/lib/insights';
import type { InsightsCandidates } from '@/lib/insights-candidates';
import { htmlElement } from '@/test/elements';
import { CANDIDATES } from '@/test/fixtures/insights-candidates';
import { partial } from '@/test/partial';

type Queried = {
  data: unknown;
  isPending: boolean;
  isFetching: boolean;
  errorUpdateCount: number;
  refetch: () => void;
};

const queried = (data: unknown, errorUpdateCount = 0): Queried => ({
  data,
  isPending: data === undefined && errorUpdateCount === 0,
  isFetching: false,
  errorUpdateCount,
  refetch: vi.fn(),
});

const LINES = [
  partial<LineResponseDto>({
    id: 'line_delivery',
    key: 'delivery',
    name: 'Delivery',
    repositories: [],
    reactions: [],
    stations: [
      partial<StationResponseDto>({
        id: 'station_implementation',
        key: 'implementation',
        name: 'Implementation',
        kind: 'work',
        color: '#000',
        position: 0,
      }),
      partial<StationResponseDto>({
        id: 'station_review',
        key: 'review',
        name: 'Code Review',
        kind: 'work',
        color: '#000',
        position: 1,
      }),
    ],
  }),
];

const answer: {
  candidates: Queried;
  lines: LineResponseDto[] | undefined;
  requested: unknown[];
} = {
  candidates: queried(undefined),
  lines: LINES,
  requested: [],
};

vi.mock('@/hooks/api/useInsightsCandidates', () => ({
  insightsCandidatesKeys: { forTeam: () => ['insights', 'candidates'] },
  useInsightsCandidates: (teamId: string, period: string) => {
    answer.requested.push({ teamId, period });
    return answer.candidates;
  },
}));
vi.mock('@/hooks/api/useLines', () => ({
  useLines: () => ({ data: answer.lines }),
}));

const showing = (period: InsightsPeriod = '30d') =>
  render(
    <MemoryRouter>
      <CandidatesTab
        slug="acme"
        teamId="team_1"
        period={period}
        names={stationNamesOf(answer.lines ?? [])}
      />
    </MemoryRouter>,
  );

const row = (name: string) =>
  htmlElement(
    screen.getByText(name).closest('[data-slot="replayed-candidate"]'),
  );

const withPrompt = (
  name: string,
  was: string,
  now: string,
): InsightsCandidates => ({
  ...CANDIDATES,
  stations: CANDIDATES.stations.map((station) => ({
    ...station,
    sets: station.sets.map((set) => ({
      ...set,
      candidates: set.candidates.map((each) =>
        each.name === name
          ? {
              ...each,
              changes: each.changes.map((change) =>
                change.part === 'prompt' ? { ...change, was, now } : change,
              ),
            }
          : each,
      ),
    })),
  })),
});

beforeEach(() => {
  answer.candidates = queried(CANDIDATES);
  answer.lines = LINES;
  answer.requested = [];
});

describe('the Candidates tab', () => {
  it('requests the candidates replayed in its period', () => {
    showing('7d');

    expect(answer.requested).toContainEqual({ teamId: 'team_1', period: '7d' });
  });

  it('shows a faithful skeleton while it loads', () => {
    answer.candidates = queried(undefined);

    showing();

    expect(
      screen.getByRole('status', { name: 'Loading the candidates' }),
    ).toBeInTheDocument();
  });

  it('offers to try again where it could not load', async () => {
    answer.candidates = queried(undefined, 1);

    showing();

    await userEvent.click(screen.getByRole('button', { name: /try again/i }));

    expect(answer.candidates.refetch).toHaveBeenCalled();
  });

  it('explains replays and leads to the line where nothing was replayed', () => {
    answer.candidates = queried({ ...CANDIDATES, stations: [] });

    showing();

    expect(
      screen.getByText('No candidates replayed in this period'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /Spotlight replays the candidates of each automatic search/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the line' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/lines/line_delivery',
    );
  });

  it('notes when the oldest replays were left out', () => {
    answer.candidates = queried({ ...CANDIDATES, truncated: true });

    showing();

    expect(screen.getByRole('note')).toHaveTextContent(
      'Only the latest replays in this period are counted',
    );
  });

  it('groups the candidates in one table by station, showing the health of the station’s replay set', () => {
    showing();

    const groups = [
      ...document.querySelectorAll('[data-slot="nested-group"]'),
    ].map((each) => each.textContent);
    expect(groups).toEqual([
      expect.stringMatching(
        /^ImplementationDelivery24 tasks replayed, 27 runs/,
      ),
      expect.stringMatching(/^Code ReviewDelivery12 tasks replayed/),
    ]);
    expect(
      screen.queryByRole('link', { name: 'Replay set' }),
    ).not.toBeInTheDocument();
    expect(
      document.querySelectorAll('[data-slot="replay-set-health"]'),
    ).toHaveLength(2);
  });

  it('collapses a station and expands it again', async () => {
    showing();

    await userEvent.click(
      screen.getByRole('button', { name: 'Collapse Implementation' }),
    );
    expect(screen.queryByText('opus-with-migrations-skill')).toBeNull();
    expect(screen.getByText('review-against-spec')).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: 'Expand Implementation' }),
    );
    expect(screen.getByText('opus-with-migrations-skill')).toBeInTheDocument();
  });

  it('charts each replay set in place of its candidates, under the same collapsible rows', async () => {
    showing();

    await userEvent.click(screen.getByRole('button', { name: 'Chart' }));

    expect(
      document.querySelectorAll('[data-slot="candidate-chart"]'),
    ).toHaveLength(2);
    expect(
      document.querySelector('[data-slot="replayed-candidate"]'),
    ).toBeNull();
  });

  it('lists each candidate with what changed, its success and cost beside live', () => {
    showing();

    const picked = row('opus-with-migrations-skill');
    expect(
      within(picked).getByRole('list', { name: 'What changed' }),
    ).toHaveTextContent(/model\s*=\s*"sonnet"\s*->\s*"opus"/);
    expect(
      within(picked).getByLabelText('Best for the cost'),
    ).toBeInTheDocument();
    expect(picked).toHaveTextContent('SourceSearch');
    expect(picked).toHaveTextContent('Candidate72%Live56%Better+16 pts');
    expect(picked.querySelector('[data-slot="gain-track"]')).toHaveAttribute(
      'data-significance',
      'better',
    );
    expect(picked).toHaveTextContent('Cost per run$0.82Live cost$0.60');
    expect(picked).toHaveTextContent('Runs18');
    expect(
      within(row('sonnet-plan-first')).queryByRole('list', {
        name: 'What changed',
      }),
    ).toBeNull();
    expect(
      document.querySelector('[data-slot="replayed-baseline"]'),
    ).toHaveTextContent('Live54%Cost per run–Live cost$0.62');
  });

  it('sets a candidate’s mean run usage beside live behind its cost', async () => {
    const user = userEvent.setup();
    showing();

    await user.hover(
      within(row('opus-with-migrations-skill')).getByRole('button', {
        name: '$0.82',
      }),
    );

    const usage = await screen.findByText(
      'Mean of 18 compared runs',
      undefined,
      {
        timeout: 2000,
      },
    );
    const tip = htmlElement(usage.closest('[data-slot="candidate-usage"]'));
    expect(tip).toHaveTextContent('Cost$0.82$0.60+$0.22');
    expect(tip).toHaveTextContent('Harness tokens1.8M1.3M+480k');
    expect(tip).toHaveTextContent('Wall time6m 3s5m 6s+57s');
    expect(tip).not.toHaveTextContent('Tool models');
  });

  it('names what tools spent on models where a candidate or live spent any', async () => {
    const user = userEvent.setup();
    showing();

    await user.hover(
      within(row('review-against-spec')).getByRole('button', {
        name: '$0.24',
      }),
    );

    const usage = await screen.findByText(
      'Mean of 12 compared runs',
      undefined,
      {
        timeout: 2000,
      },
    );
    expect(
      htmlElement(usage.closest('[data-slot="candidate-usage"]')),
    ).toHaveTextContent('Tool models$0.05$0.02+$0.03');
  });

  it('shows the held-out score in one column for every set', () => {
    showing();

    expect(row('opus-with-migrations-skill')).toHaveTextContent('Held out67%');
    expect(row('sonnet-terse-prompt')).toHaveTextContent('Held out–');
    expect(row('review-against-spec')).toHaveTextContent('Held out–');
  });

  it('leads to the config pull request where there is one, and nowhere else', () => {
    showing();

    const link = within(row('opus-with-migrations-skill')).getByRole('link', {
      name: 'Pull request',
    });

    expect(link).toHaveAttribute(
      'href',
      'https://github.com/acme/spotlight-config/pull/42',
    );
    expect(link).toHaveAttribute('target', '_blank');
    expect(
      within(row('sonnet-terse-prompt')).queryByRole('link'),
    ).not.toBeInTheDocument();
    expect(row('review-against-spec')).toHaveTextContent('SourceSearch');
  });

  it('says a candidate was not compared with live where no task was compared', () => {
    const [station] = CANDIDATES.stations;
    answer.candidates = queried({
      ...CANDIDATES,
      stations: [
        {
          ...station,
          sets: station.sets.map((set) => ({
            ...set,
            candidates: set.candidates.map((each) => ({
              ...each,
              gainOverLive: null,
              regressions: 0,
              compared: 0,
            })),
          })),
        },
      ],
    });

    showing();

    expect(row('opus-with-migrations-skill')).toHaveTextContent(
      'Live56%Not compared',
    );
  });

  it('still leads somewhere where the team’s lines have not loaded', () => {
    answer.candidates = queried({ ...CANDIDATES, stations: [] });
    answer.lines = undefined;

    showing();

    expect(
      screen.getByRole('link', { name: 'Open the team’s lines' }),
    ).toHaveAttribute('href', '/w/acme/team/team_1');
  });

  it('expands a candidate whose changes run past the row, and collapses it again', async () => {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(80);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(48);
    showing();

    const name = screen.getByRole('button', {
      name: 'opus-with-migrations-skill',
    });
    expect(name).toHaveAttribute('aria-expanded', 'false');

    await userEvent.click(name);
    expect(name).toHaveAttribute('aria-expanded', 'true');
    expect(row('opus-with-migrations-skill')).toHaveAttribute(
      'data-expanded',
      'true',
    );

    await userEvent.click(name);
    expect(name).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows a changed prompt as a diff under its row', async () => {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(80);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(48);
    answer.candidates = queried(
      withPrompt(
        'sonnet-terse-prompt',
        'Review it.\nBe thorough.',
        'Review it.\nBe brief.',
      ),
    );
    showing();

    const detail = htmlElement(
      row('sonnet-terse-prompt').querySelector('[data-slot="row-detail"]'),
    );
    expect(within(detail).queryByText('Be thorough.')).toBeNull();
    expect(
      row('opus-with-migrations-skill').querySelector(
        '[data-slot="row-detail"]',
      ),
    ).toBeNull();

    const name = screen.getByRole('button', { name: 'sonnet-terse-prompt' });
    await userEvent.click(name);
    expect(row('sonnet-terse-prompt')).toHaveAttribute('data-expanded', 'true');
    expect(within(detail).getByText('Be thorough.')).toBeInTheDocument();
    expect(within(detail).getByText('Be brief.')).toBeInTheDocument();

    await userEvent.click(name);
    expect(name).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps a candidate that shows all of it from expanding', () => {
    showing();

    expect(
      screen.queryByRole('button', { name: 'opus-with-migrations-skill' }),
    ).toBeNull();
  });
});
