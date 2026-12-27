// src/dash/DashboardScreen.tsx — lightly protected controls for lead-only work.
// The PIN is intentionally a client-side guard against accidental edits, not an
// authentication boundary. Analysis lives separately at /analysis.
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import {
  Presentation,
  Bot,
  ClipboardList,
  Settings,
  UserCheck,
  Gavel,
  Lock,
  ShieldCheck,
  LayoutDashboard,
  Shapes,
} from 'lucide-react';
import { BottomTabBar, BOTTOM_BAR_CLEARANCE, type BottomTab } from '@/components/BottomTabBar';
import { IconTabs } from '@/components/ui/IconTabs';
import { StationMenu } from '@/components/StationMenu';
import { BackLink } from '@/components/ui/BackLink';
import { useActiveEvent } from '@/dash/useActiveEvent';
import { useEventLiveSync } from '@/dash/useEventData';
import './leadDashboard.css';
import { useLocation } from 'react-router-dom';
import { confirmSignOut, signOutDevice, useToolsAccess } from '@/auth/toolsSignIn';
import { ToolsSignInButton } from '@/auth/ToolsSignInScreen';
import StrategyView from '@/dash/strategy/StrategyView';

// Strategy is the default tab and ships in this chunk; the other tabs are
// loaded on first visit so a dashboard open only pays for what it shows
// (Setup alone carried ~57 KB of admin code plus the picklist's dnd-kit).
// The SW precaches every chunk, so the split costs nothing offline.
const PicklistView = lazy(() => import('@/dash/PicklistView'));
const ScoutersTab = lazy(() => import('@/dash/ScoutersTab'));
const SetupTab = lazy(() => import('@/dash/SetupTab'));
const DraftBoardView = lazy(() => import('@/dash/DraftBoardView'));
const AutoScoutTab = lazy(() => import('@/dash/AutoScoutTab'));
// Ryan's Board (infinite canvas) loads only when its tab is opened.
const RyansBoard = lazy(() => import('@/dash/board/RyansBoard'));

function TabLoading(): JSX.Element {
  return (
    <p role="status" className="text-sm text-muted-foreground">
      Loading…
    </p>
  );
}

type Tab = 'strategy' | 'board' | 'scouters' | 'picklist' | 'draft' | 'autoscout' | 'settings';


const TABS: readonly (BottomTab<Tab> & { needsEvent: boolean })[] = [
  { id: 'strategy', label: 'Strategy', icon: Presentation, needsEvent: true },
  { id: 'board', label: "Ryan's Board", icon: Shapes, needsEvent: true },
  { id: 'scouters', label: 'Scouters', icon: UserCheck, needsEvent: false },
  { id: 'picklist', label: 'Picklist', icon: ClipboardList, needsEvent: true },
  { id: 'draft', label: 'Draft', icon: Gavel, needsEvent: true },
  { id: 'autoscout', label: 'Auto-Scout', icon: Bot, needsEvent: true },
  { id: 'settings', label: 'Settings', icon: Settings, needsEvent: false },
];

const TAB_ALIASES: Record<string, Tab> = {
  setup: 'settings',
  scouter: 'scouters',
  roster: 'scouters',
  ryan: 'board',
};

function initialTab(): Tab {
  try {
    const query = new URLSearchParams(window.location.search).get('tab');
    if (query && TABS.some((tab) => tab.id === query)) return query as Tab;
    if (query && query in TAB_ALIASES) return TAB_ALIASES[query];
  } catch {
    // Browser history is unavailable during non-browser rendering.
  }
  return 'strategy';
}

// Leads are chosen in 3256 Tools (Settings → People → Scouting lead); the flag
// arrives with this device's sign-in. "Sign out" clears the device's sign-in.
function LeadGate({ children }: { children: (signOut: () => void) => ReactNode }): JSX.Element {
  const access = useToolsAccess();
  if (access?.lead) {
    return <>{children(() => confirmSignOut() && signOutDevice())}</>;
  }

  return (
    <main
      data-testid="lead-dashboard-lock"
      className="flex min-h-screen flex-col bg-background px-safe py-safe text-foreground"
    >
      <div className="flex items-center">
        <BackLink to="/" label="Home" icon="home" />
      </div>
      <div className="flex flex-1 items-center justify-center py-8">
        <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 shadow-xl sm:p-8">
          <span className="mb-5 flex size-12 items-center justify-center rounded-xl border border-energy/30 bg-energy/10 text-energy">
            <ShieldCheck className="size-6" aria-hidden />
          </span>
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-energy">Lead controls</p>
          <h1 className="mt-2 text-2xl font-bold tracking-tight">Leads only</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {access ? `${access.name} isn't a scouting lead yet. ` : ''}
            An admin can turn on <strong>Scouting lead</strong> for you in 3256 Tools (Settings →
            People). Then sign in again here.
          </p>
          <div className="mt-6">
            <ToolsSignInButton next="/dashboard" label="Sign in again" />
          </div>
        </div>
      </div>
    </main>
  );
}

const VERIFY_BANNER_DELAY_MS = 1_500;

function LeadDashboard({ lockDashboard }: { lockDashboard: () => void }): JSX.Element {
  const { eventKey, loading, verifying, authoritative, serverUnreachable } = useActiveEvent();
  useEventLiveSync(eventKey);
  // The cached event renders instantly while the server confirms it. A normal
  // check lands in a few hundred ms, so only explain the paused edits if it is
  // still running after a beat — otherwise the banner flashes on every launch.
  const [slowVerify, setSlowVerify] = useState(false);
  useEffect(() => {
    if (!verifying) {
      setSlowVerify(false);
      return;
    }
    const timer = setTimeout(() => setSlowVerify(true), VERIFY_BANNER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [verifying]);
  const [tab, setTab] = useState<Tab>(initialTab);
  const location = useLocation();
  useEffect(() => { setTab(initialTab()); }, [location.search]);

  function selectTab(next: Tab): void {
    setTab(next);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', next);
      window.history.pushState(null, '', `${url.pathname}${url.search}${url.hash}`);
    } catch {
      // URL history is unavailable during non-browser rendering.
    }
  }

  useEffect(() => {
    const onPopState = () => setTab(initialTab());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const current = TABS.find((item) => item.id === tab);
  const dataGated = current?.needsEvent ?? true;

  return (
    <div
      data-testid="dashboard"
      className={`lead-dashboard lead-tab-${tab} flex min-h-screen min-w-0 flex-col gap-3 overflow-x-clip bg-background px-safe py-safe text-foreground sm:gap-4 ${BOTTOM_BAR_CLEARANCE}`}
    >
      <header className="flex min-w-0 items-center justify-between gap-3">
        <StationMenu
          current="lead"
          title="Lead dashboard"
          subtitle={eventKey ?? undefined}
          avatar={<LayoutDashboard aria-hidden="true" />}
        >
          <button
            type="button"
            aria-label="Sign out"
            onClick={lockDashboard}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border px-3 text-sm font-medium hover:bg-accent"
          >
            <Lock className="size-4" aria-hidden />
            Sign out
          </button>
        </StationMenu>
      </header>

      <IconTabs<Tab>
        ariaLabel="Lead Dashboard sections"
        value={tab}
        onChange={selectTab}
        tabs={TABS.map(({ id, label, icon: Icon }) => ({ value: id, label, icon: <Icon /> }))}
        className="hidden md:grid"
      />

      {!authoritative && eventKey && (!verifying || slowVerify) ? (
        <div
          role="status"
          data-testid="dashboard-event-unverified"
          className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning"
        >
          Showing cached event {eventKey} while server authority is being verified. Destructive
          event-scoped edits are paused.
        </div>
      ) : serverUnreachable && eventKey ? (
        <div
          role="status"
          data-testid="dashboard-server-unreachable"
          className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground"
        >
          Can&apos;t reach the server. Showing cached event {eventKey}; retrying in the
          background.
        </div>
      ) : null}

      <Suspense fallback={<TabLoading />}>
        {tab === 'scouters' && <ScoutersTab eventKey={eventKey} />}
        {tab === 'settings' && <SetupTab onLock={lockDashboard} />}
      </Suspense>

      {dataGated &&
        (loading ? (
          <p data-testid="dashboard-loading" className="text-muted-foreground">Loading event…</p>
        ) : !eventKey ? (
          <p data-testid="dashboard-no-event" className="text-muted-foreground">
            No active event. Set one in Settings.
          </p>
        ) : (
          <section className="min-w-0 flex-1">
            {tab === 'strategy' && <StrategyView eventKey={eventKey} />}
            <Suspense fallback={<TabLoading />}>
              {tab === 'picklist' && (
                <PicklistView eventKey={eventKey} readOnly={!authoritative} />
              )}
              {tab === 'draft' && <DraftBoardView eventKey={eventKey} />}
              {tab === 'board' && <RyansBoard eventKey={eventKey} />}
              {tab === 'autoscout' && <AutoScoutTab eventKey={eventKey} />}
            </Suspense>
          </section>
        ))}
      <BottomTabBar
        tabs={TABS}
        active={tab}
        onSelect={selectTab}
        ariaLabel="Lead dashboard sections"
        testId="dashboard-bottom-nav"
        tabTestIdPrefix="dashboard-tab"
        desktop="hidden"
      />
    </div>
  );
}

export default function DashboardScreen(): JSX.Element {
  return <LeadGate>{(lockDashboard) => <LeadDashboard lockDashboard={lockDashboard} />}</LeadGate>;
}
