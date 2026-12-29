// src/components/BottomTabBar.tsx — the app-wide bottom tab bar. Each station
// (scout, analysis, lead) passes its own tabs; tabs are either router links
// (work offline, no reload) or in-page selections.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, MoreHorizontal } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Sheet } from '@/components/ui/Sheet';
import { cn } from '@/lib/utils';

export interface BottomTab<T extends string> {
  id: T;
  label: string;
  icon: LucideIcon;
  /** Navigate here (client-side). Omit to handle the tap with `onSelect`. */
  href?: string;
  disabled?: boolean;
  /**
   * Keep this tab in a "More" sheet instead of the bar: past five tabs the labels
   * wrap and crowd on a phone. For `onSelect` tabs, not links.
   */
  more?: boolean;
}

export interface BottomTabBarProps<T extends string> {
  tabs: readonly BottomTab<T>[];
  /** null when none of the tabs is the current page. */
  active: T | null;
  onSelect?: (id: T) => void;
  ariaLabel: string;
  testId: string;
  /** Prefix for each tab's data-testid (`${prefix}-${id}`). */
  tabTestIdPrefix: string;
  /**
   * What the bar does from `md` up, where it is not a phone. `footer` (default)
   * drops into the page flow at the bottom so it can never cover content;
   * `hidden` removes it for screens that render their own desktop tabs.
   */
  desktop?: 'footer' | 'hidden';
}

const ITEM =
  'flex min-h-[56px] w-full flex-col items-center justify-center gap-0.5 text-[11px] transition-colors';

/** Bottom padding screens need so content clears the fixed (phone-only) bar. */
export const BOTTOM_BAR_CLEARANCE = 'pb-24 md:pb-6';

export function BottomTabBar<T extends string>({
  tabs,
  active,
  onSelect,
  ariaLabel,
  testId,
  tabTestIdPrefix,
  desktop = 'footer',
}: BottomTabBarProps<T>): JSX.Element {
  const [moreOpen, setMoreOpen] = useState(false);
  const barTabs = tabs.filter((t) => !t.more);
  const moreTabs = tabs.filter((t) => t.more);
  const inMore = moreTabs.some((t) => t.id === active);
  return (
    <nav
      aria-label={ariaLabel}
      data-testid={testId}
      className={cn(
        'fixed inset-x-0 bottom-0 z-20 border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur',
        desktop === 'hidden'
          ? 'md:hidden'
          : 'md:static md:mt-auto md:bg-transparent md:pb-0 md:backdrop-blur-none',
      )}
    >
      <ul
        className="mx-auto grid max-w-2xl"
        style={{ gridTemplateColumns: `repeat(${barTabs.length + (moreTabs.length ? 1 : 0)}, minmax(0, 1fr))` }}
      >
        {barTabs.map(({ id, label, icon: Icon, href, disabled }) => {
          const cls = cn(
            ITEM,
            active === id ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            disabled && 'opacity-40',
          );
          const inner = (
            <>
              <Icon className="size-[22px]" aria-hidden="true" />
              {label}
            </>
          );
          return (
            <li key={id}>
              {href ? (
                <Link
                  to={href}
                  data-testid={`${tabTestIdPrefix}-${id}`}
                  aria-current={active === id ? 'page' : undefined}
                  className={cls}
                >
                  {inner}
                </Link>
              ) : (
                <button
                  type="button"
                  data-testid={`${tabTestIdPrefix}-${id}`}
                  aria-current={active === id ? 'page' : undefined}
                  disabled={disabled}
                  onClick={() => onSelect?.(id)}
                  className={cls}
                >
                  {inner}
                </button>
              )}
            </li>
          );
        })}
        {moreTabs.length ? (
          <li>
            <button
              type="button"
              data-testid={`${tabTestIdPrefix}-more`}
              aria-haspopup="dialog"
              aria-current={inMore ? 'page' : undefined}
              onClick={() => setMoreOpen(true)}
              className={cn(ITEM, inMore ? 'text-foreground' : 'text-muted-foreground hover:text-foreground')}
            >
              <MoreHorizontal className="size-[22px]" aria-hidden="true" />
              More
            </button>
          </li>
        ) : null}
      </ul>
      <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} side="bottom" title="More" data-testid={`${testId}-more`}>
        <ul>
          {moreTabs.map(({ id, label, icon: Icon, disabled }) => (
            <li key={id} className="border-t border-border first:border-t-0">
              <button
                type="button"
                data-testid={`${tabTestIdPrefix}-${id}`}
                aria-current={active === id ? 'page' : undefined}
                disabled={disabled}
                onClick={() => {
                  setMoreOpen(false);
                  onSelect?.(id);
                }}
                className="flex min-h-[56px] w-full items-center gap-3 text-left text-sm disabled:opacity-40"
              >
                <Icon className={cn('size-5', active === id ? 'text-brand' : 'text-muted-foreground')} aria-hidden="true" />
                <span className="flex-1">{label}</span>
                {active === id ? <Check className="size-4 text-brand" aria-hidden="true" /> : null}
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    </nav>
  );
}

export default BottomTabBar;
