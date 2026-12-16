import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { LinePatterns } from '@/components/features/maintenance/LinePatterns';
import type { LineMaintenanceResponseDto } from '@/lib/api';
import { DELIVERY_ID, INCIDENTS_ID } from '@/mocks/world';
import { lineMaintenanceOf } from '@/mocks/world/patterns';

const found = vi.hoisted(() => ({
  line: null as LineMaintenanceResponseDto | null,
}));

vi.mock('@/hooks/api/useMaintenance', () => ({
  useLineMaintenance: () => ({
    data: found.line,
    isPending: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
  }),
  useDecidePattern: () => ({ isPending: false, mutate: vi.fn() }),
}));

const showing = (line: LineMaintenanceResponseDto) => {
  found.line = line;
  render(
    <MemoryRouter>
      <LinePatterns
        slug="acme"
        teamId="team_1"
        lineId={line.lineId}
        name="Incidents"
      />
    </MemoryRouter>,
  );
};

describe('LinePatterns', () => {
  it('keeps maintenance on, and says code fixes wait for a named station, on a line with several work stations and no maintenance block (R11 F13)', () => {
    showing(lineMaintenanceOf(INCIDENTS_ID, []));

    expect(screen.queryByText('Maintenance is off')).toBeNull();
    expect(
      screen.getByText(
        /Code fixes wait until the line names a maintenance station\./,
      ),
    ).toHaveTextContent('Line setting: maintenance.station');
  });

  it('warns of a maintenance station from which no pull request can open, next to the setting (R7-6)', () => {
    showing({
      ...lineMaintenanceOf(DELIVERY_ID, []),
      stationWarning:
        "Glossary can't open pull requests, nor can any station it hands to.",
      stationDelivers: 'never',
    });

    expect(
      screen.getByText(/Glossary can't open pull requests/),
    ).toHaveTextContent('Line setting: maintenance.station');
  });

  it('lists each pattern as a row that opens it beside the table, and leaves the decision to the panel', () => {
    const line = lineMaintenanceOf(DELIVERY_ID, []);
    showing({
      ...line,
      patterns: [
        {
          id: 'pattern_1',
          lineId: DELIVERY_ID,
          key: 'missing-null-check',
          summary: 'Agents read optional settings without a null check',
          type: 'codebase',
          state: 'surfaced',
          source: 'corrections',
          rank: 1,
          seen: 3,
          tasks: 2,
          recentSeen: 3,
          recentTasks: 2,
          lastSeenAt: '2026-11-27T10:00:00.000Z',
          surfacedAt: '2026-11-27T10:00:00.000Z',
          fixingSince: null,
          searchEnd: null,
          searchRefusal: null,
          searchBlock: null,
          searchPullRequest: null,
          configFix: null,
          fixRevert: null,
          handBack: null,
          fixProofs: [],
          dismissedUntil: null,
          dismissedReason: null,
          verdictWait: null,
          outsideChange: null,
          changeVerdict: null,
          route: null,
          filesTo: 'task',
          stationIds: ['station_build'],
          link: null,
          linked: [],
          linkRoute: null,
          waitingReason: null,
          merges: [],
          threshold: { seen: 3, tasks: 2, withinDays: 14 },
          historyCheck: null,
          fix: null,
          addressed: null,
        },
      ],
    });

    const list = screen.getByRole('list', { name: 'Patterns' });
    expect(
      within(list).getByRole('link', {
        name: 'Agents read optional settings without a null check',
      }),
    ).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/insights?tab=patterns&pattern=pattern_1',
    );
    expect(within(list).getByText('Waiting for the team')).toBeInTheDocument();
    expect(within(list).getByText('Corrections')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
  });

  it('lists a watched pattern of corrections with its count towards surfacing, and hides a watched usage pattern', () => {
    const line = lineMaintenanceOf(DELIVERY_ID, []);
    const watched = {
      id: 'pattern_watched',
      lineId: DELIVERY_ID,
      key: 'cli-error-messages',
      summary: 'CLI error messages do not match the sibling commands',
      type: 'codebase' as const,
      state: 'watching' as const,
      source: 'corrections' as const,
      rank: (2 / 3) * (2 / 2),
      seen: 2,
      tasks: 2,
      recentSeen: 2,
      recentTasks: 2,
      lastSeenAt: '2026-11-27T10:00:00.000Z',
      surfacedAt: null,
      fixingSince: null,
      searchEnd: null,
      searchRefusal: null,
      searchBlock: null,
      searchPullRequest: null,
      configFix: null,
      fixRevert: null,
      handBack: null,
      fixProofs: [],
      dismissedUntil: null,
      dismissedReason: null,
      verdictWait: null,
      outsideChange: null,
      changeVerdict: null,
      route: null,
      filesTo: 'task' as const,
      stationIds: ['station_build'],
      link: null,
      linked: [],
      linkRoute: null,
      waitingReason: null,
      merges: [],
      threshold: { seen: 3, tasks: 2, withinDays: 14 },
      historyCheck: null,
      fix: null,
      addressed: null,
    };
    showing({
      ...line,
      patterns: [
        watched,
        {
          ...watched,
          id: 'pattern_usage',
          key: 'usage:cost-outlier:station_build',
          summary: 'Implementation costs more than its baseline',
          type: 'station',
          source: 'usage',
          detector: 'cost-outlier',
          stationId: 'station_build',
          filesTo: 'search',
          settling: null,
          finding: { proposal: null, prose: null, facts: [], examples: [] },
        },
      ],
    });

    const list = screen.getByRole('list', { name: 'Patterns' });
    expect(
      within(list).getByText(
        'Watching: 2 of 3 corrections, 2 of 2 tasks in 14 days',
      ),
    ).toBeInTheDocument();
    expect(
      within(list).queryByText('Implementation costs more than its baseline'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(
        'No repeated correction and no usage pattern in the runs.',
      ),
    ).not.toBeInTheDocument();
  });

  it('shows a linked pattern right under the one it is filed with, and why (R7-7)', () => {
    const line = lineMaintenanceOf(DELIVERY_ID, []);
    const base = {
      id: 'pattern_1',
      lineId: DELIVERY_ID,
      key: 'key',
      summary: 'summary',
      type: 'codebase' as const,
      state: 'surfaced' as const,
      source: 'corrections' as const,
      rank: 1,
      seen: 3,
      tasks: 2,
      recentSeen: 3,
      recentTasks: 2,
      lastSeenAt: '2026-11-27T10:00:00.000Z',
      surfacedAt: '2026-11-27T10:00:00.000Z',
      fixingSince: null,
      searchEnd: null,
      searchRefusal: null,
      searchBlock: null,
      searchPullRequest: null,
      configFix: null,
      fixRevert: null,
      handBack: null,
      fixProofs: [],
      dismissedUntil: null,
      dismissedReason: null,
      verdictWait: null,
      outsideChange: null,
      changeVerdict: null,
      route: null,
      filesTo: 'task' as const,
      stationIds: ['station_build'],
      link: null,
      linked: [],
      linkRoute: null,
      waitingReason: null,
      merges: [],
      threshold: { seen: 3, tasks: 2, withinDays: 14 },
      historyCheck: null,
      fix: null,
      addressed: null,
    };
    const reason = 'Same failing command, bash, on the same tasks';
    showing({
      ...line,
      patterns: [
        {
          ...base,
          id: 'pattern_loop',
          summary: 'Glossary runs repeat bash up to 4 times in a row',
          link: { patternId: 'pattern_failing', reason, at: base.lastSeenAt },
        },
        { ...base, id: 'pattern_other', summary: 'Another cause' },
        {
          ...base,
          id: 'pattern_failing',
          summary: 'Glossary runs fail bash on 4 tasks',
        },
      ],
    });

    const rows = within(screen.getByRole('list', { name: 'Patterns' }))
      .getAllByRole('link')
      .map((each) => each.textContent);
    expect(rows).toEqual([
      'Another cause',
      'Glossary runs fail bash on 4 tasks',
      'Glossary runs repeat bash up to 4 times in a row',
    ]);
    expect(screen.getByText(`Linked: ${reason}`)).toBeInTheDocument();
  });

  it('asks for no station where the line files maintenance at one', () => {
    showing(lineMaintenanceOf(DELIVERY_ID, []));

    expect(
      screen.queryByText(/Maintenance needs a station/),
    ).not.toBeInTheDocument();
  });
});
