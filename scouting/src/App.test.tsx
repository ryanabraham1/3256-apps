// App smoke test — the default route (/) now renders the landing page chooser,
// which lets the user pick Scout, Analysis, or Lead Dashboard.
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, it, expect, vi } from 'vitest';

vi.mock('./auth/useSession', () => ({
  useSession: () => ({ loading: false, scout: null }),
}));

// Keep the smoke test hermetic: no network, no draft IO noise.
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) }),
  },
}));

import App from './App';

describe('App', () => {
  beforeEach(() => localStorage.clear());

  it('shows the sign-in page until the device signs in with 3256 Tools', async () => {
    render(<App />);
    expect(await screen.findByTestId('sign-in-page')).toBeInTheDocument();
    expect(screen.getByTestId('tools-sign-in')).toHaveTextContent('Sign in with 3256 Tools');
    expect(screen.queryByTestId('home-screen')).not.toBeInTheDocument();
  });

  it('renders without crashing and shows the landing chooser once signed in', async () => {
    localStorage.setItem('tools_sign_in', JSON.stringify({ name: 'Casey', lead: false }));
    render(<App />);
    expect(await screen.findByTestId('home-screen')).toBeInTheDocument();
    expect(screen.getByTestId('home-go-scout')).toBeInTheDocument();
    expect(screen.getByTestId('home-go-analysis')).toBeInTheDocument();
    expect(screen.getByTestId('home-go-dashboard')).toBeInTheDocument();
  });
});
