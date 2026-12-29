// src/components/StationHeader.tsx — the one header Scout, Analysis and the Lead
// dashboard share. Spacing, control sizes and the tab row live here, not in the
// stations, so switching between them never moves anything.
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Wifi, WifiOff } from 'lucide-react';
import { useOnline } from '@/sync/useOnline';
import { AccountMenu } from '@/components/AccountMenu';
import { StationMenu, type Station } from '@/components/StationMenu';
import { IconTabs, type IconTab } from '@/components/ui/IconTabs';
import { cn } from '@/lib/utils';

function ConnectionPill(): JSX.Element {
  const online = useOnline();
  const Icon = online ? Wifi : WifiOff;
  return (
    <Link
      to="/my-data"
      data-testid="connection-pill"
      aria-label={online ? 'Online. View sync status' : 'Offline. View sync status'}
      className={cn(
        'inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs',
        online ? 'bg-success/10 text-success' : 'bg-warning/15 text-warning',
      )}
    >
      <Icon aria-hidden className="size-3.5" />
      <span className="max-[430px]:sr-only md:max-lg:sr-only">{online ? 'Online' : 'Offline'}</span>
    </Link>
  );
}

export function StationHeader<T extends string>({
  current,
  title,
  subtitle,
  avatar,
  menuActions,
  tabs,
  tab,
  onTab,
  tabsLabel,
}: {
  current: Station;
  title: string;
  subtitle?: string;
  avatar: ReactNode;
  /** Extra actions in the station sheet. */
  menuActions?: ReactNode;
  tabs: IconTab<T>[];
  /** null when this page isn't one of the tabs. */
  tab: T | null;
  onTab: (tab: T) => void;
  tabsLabel: string;
}): JSX.Element {
  return (
    <div data-testid="station-header" className="flex min-w-0 flex-col gap-4">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <StationMenu current={current} title={title} subtitle={subtitle} avatar={avatar}>
          {menuActions}
        </StationMenu>
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <ConnectionPill />
          <AccountMenu />
        </div>
      </div>
      {/* Phones use the bottom tab bar instead. */}
      <IconTabs<T>
        ariaLabel={tabsLabel}
        value={tab}
        onChange={onTab}
        tabs={tabs}
        className="hidden md:grid md:[&_button]:flex-col md:[&_button]:gap-1 md:[&_button]:py-2 lg:[&_button]:flex-row lg:[&_button]:gap-2 lg:[&_button]:py-0"
      />
    </div>
  );
}
