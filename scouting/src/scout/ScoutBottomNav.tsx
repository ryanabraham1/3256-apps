// src/scout/ScoutBottomNav.tsx — the scout app's navigation. Phones get the
// persistent bottom tab bar; from `md` up ScoutHeader renders the desktop tabs
// and the bottom bar steps aside. My data (reports, sync, transfer) is opened
// from the account menu, not a tab. Plain client-side navigation so it works
// offline (no document reload).
import { Home, CalendarDays, ChartNoAxesColumn, ListOrdered, Wrench } from 'lucide-react';
import { BottomTabBar, type BottomTab } from '@/components/BottomTabBar';

export type ScoutTab = 'home' | 'matches' | 'analysis' | 'picklist';
export type ScoutDesktopTab = 'home' | 'matches' | 'pit' | 'picklist';

const TABS: readonly BottomTab<ScoutTab>[] = [
  { id: 'home', label: 'Home', href: '/scout', icon: Home },
  { id: 'matches', label: 'Matches', href: '/scout?tab=matches', icon: CalendarDays },
  { id: 'analysis', label: 'Analysis', href: '/analysis', icon: ChartNoAxesColumn },
  { id: 'picklist', label: 'Picklist', href: '/scout/picklist', icon: ListOrdered },
];

// Desktop has the station switch for Analysis, so its row trades that slot for
// Pit scouting, which phones reach from the home screen.
export const SCOUT_DESKTOP_TABS: readonly { id: ScoutDesktopTab; label: string; href: string; icon: typeof Home }[] = [
  { id: 'home', label: 'Home', href: '/scout', icon: Home },
  { id: 'matches', label: 'Matches', href: '/scout?tab=matches', icon: CalendarDays },
  { id: 'pit', label: 'Pit scouting', href: '/scout?mode=pit', icon: Wrench },
  { id: 'picklist', label: 'Picklist', href: '/scout/picklist', icon: ListOrdered },
];

export function ScoutBottomNav({ active }: { active: ScoutTab | null }): JSX.Element {
  return (
    <BottomTabBar
      tabs={TABS}
      active={active}
      ariaLabel="Scout tabs"
      testId="scout-bottom-nav"
      tabTestIdPrefix="scout-tab"
      desktop="hidden"
    />
  );
}

export default ScoutBottomNav;
