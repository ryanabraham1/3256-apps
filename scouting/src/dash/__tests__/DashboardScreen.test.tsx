import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { TeamLink } from '@/components/ui/TeamLink';

vi.mock('@/dash/useActiveEvent', () => ({
  useActiveEvent: () => ({ eventKey: '2026demo', loading: false, authoritative: true }),
}));
vi.mock('@/dash/useEventData', () => ({ useEventLiveSync: () => {} }));
vi.mock('@/dash/strategy/StrategyView', () => ({
  default: () => <div data-testid="view-strategy" />,
}));
vi.mock('@/dash/PicklistView', () => ({
  default: () => (
    <div data-testid="view-picklist">
      <TeamLink team={254} />
    </div>
  ),
}));
vi.mock('@/dash/DraftBoardView', () => ({ default: () => <div data-testid="view-draft" /> }));
vi.mock('@/dash/ScoutersTab', () => ({ default: () => <div data-testid="scouters-tab" /> }));
vi.mock('@/dash/SetupTab', () => ({ default: () => <div data-testid="settings-tab" /> }));

import DashboardScreen from '../DashboardScreen';

function renderDashboard(): ReturnType<typeof render> {
  return render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <DashboardScreen />
    </MemoryRouter>,
  );
}

// This device signed in with 3256 Tools as a scouting lead (src/auth/toolsSignIn.ts).
function signInAs(lead: boolean): void {
  localStorage.setItem('tools_sign_in', JSON.stringify({ name: 'Casey', lead }));
}

beforeEach(() => {
  localStorage.clear();
  signInAs(true);
  window.history.replaceState({}, '', '/dashboard');
});

describe('DashboardScreen', () => {
  it('stays locked for a signed-in scout who is not a lead', () => {
    signInAs(false);
    renderDashboard();
    expect(screen.getByTestId('lead-dashboard-lock')).toHaveTextContent("Casey isn't a scouting lead yet");
    expect(screen.getByTestId('tools-sign-in')).toHaveTextContent('Sign in again');
    expect(screen.queryByTestId('dashboard')).not.toBeInTheDocument();
  });

  it('opens for a scouting lead', () => {
    renderDashboard();
    expect(screen.getByTestId('dashboard')).toBeInTheDocument();
    expect(screen.getByTestId('view-strategy')).toBeInTheDocument();
  });

  it('keeps four sections in the phone bar and the rest under More', async () => {
    renderDashboard();
    expect(Array.from(screen.getByTestId('dashboard-bottom-nav').querySelectorAll('button')).map((tab) => tab.textContent?.trim())).toEqual([
      'Strategy',
      'Scouters',
      'Picklist',
      'Draft',
      'More',
    ]);
    fireEvent.click(screen.getByTestId('dashboard-tab-more'));
    const sheet = screen.getByTestId('dashboard-bottom-nav-more');
    expect([...sheet.querySelectorAll('li')].map((tab) => tab.textContent?.trim())).toEqual([
      "Ryan's Board",
      'Auto-Scout',
      'Settings',
    ]);
    fireEvent.click(screen.getByTestId('dashboard-tab-settings'));
    expect(await screen.findByTestId('settings-tab')).toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-bottom-nav-more')).toBeNull();
    expect(screen.getByTestId('dashboard-tab-more')).toHaveAttribute('aria-current', 'page');
  });

  it('keeps old Setup links working as Settings', async () => {
    window.history.replaceState({}, '', '/dashboard?tab=setup');
    renderDashboard();
    expect(await screen.findByTestId('settings-tab')).toBeInTheDocument();
  });

  it('signs the device out from the account menu', async () => {
    renderDashboard();
    fireEvent.click(screen.getByTestId('account-menu-trigger'));
    fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(screen.getByTestId('lead-dashboard-lock')).toBeInTheDocument();
    expect(localStorage.getItem('tools_sign_in')).toBeNull();
  });

  it('opens Picklist team details on the Analysis page', async () => {
    function LocationProbe(): JSX.Element {
      const location = useLocation();
      return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
    }

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <Routes>
          <Route path="/dashboard" element={<DashboardScreen />} />
          <Route path="/analysis" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByTestId('dashboard-tab-picklist'));
    fireEvent.click(await screen.findByRole('link', { name: '254' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/analysis?tab=team&team=254');
  });
});
