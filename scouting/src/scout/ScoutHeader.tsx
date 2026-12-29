import { useNavigate } from 'react-router-dom';
import { ClipboardList } from 'lucide-react';
import { useSession } from '@/auth/useSession';
import { useActiveEvent } from '@/dash/useActiveEvent';
import { StationHeader } from '@/components/StationHeader';
import NotificationPermissionPrompt from '@/capture/NotificationPermissionPrompt';
import { SCOUT_DESKTOP_TABS, type ScoutDesktopTab } from './ScoutBottomNav';

/** Shared scout chrome: content width must never determine navigation geometry. */
export function ScoutHeader({
  active,
  scoutName,
  eventKey,
}: {
  /** null on pages that aren't a tab (My data, QR transfer). */
  active: ScoutDesktopTab | null;
  scoutName?: string;
  eventKey?: string | null;
}): JSX.Element {
  const { scout } = useSession();
  const { eventKey: activeEvent } = useActiveEvent();
  const navigate = useNavigate();
  const name = scoutName ?? scout?.display_name ?? 'Scout';

  return (
    <header data-testid="scout-header" className="sticky top-0 z-20 w-full shrink-0 bg-background/95 px-safe pt-safe pb-2 backdrop-blur">
      <StationHeader<ScoutDesktopTab>
        current="scout"
        title={`Hi, ${name.trim().split(/\s+/)[0] || 'Scout'}`}
        subtitle={eventKey ?? activeEvent ?? 'No active event'}
        avatar={<ClipboardList aria-hidden="true" />}
        menuActions={<NotificationPermissionPrompt />}
        tabsLabel="Scout sections"
        tab={active}
        onTab={(id) => {
          const tab = SCOUT_DESKTOP_TABS.find((t) => t.id === id);
          if (tab) navigate(tab.href);
        }}
        tabs={SCOUT_DESKTOP_TABS.map(({ id, label, icon: Icon }) => ({ value: id, label, icon: <Icon /> }))}
      />
    </header>
  );
}
