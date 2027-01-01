"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useCompMode } from "./comp-mode";
import { Sheet } from "./sheet";
import { ThemeToggle } from "./theme-toggle";
import { WORK_COMMAND_EVENT, WORK_NAV_EVENT, WORK_NAV_STATE_EVENT } from "@/lib/work-events";
import { SlidingPill } from "./sliding-pill";

/** `short` is the label in the phone tab bar when `label` is too long for it. */
type NavItem = { href: string; label: string; short?: string; accessibleLabel?: string; icon: React.ReactNode };

const SETTINGS_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
  </svg>
);

const BATTERY_NAV: NavItem[] = [
  {
    href: "/battery",
    label: "Board",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <rect x="3" y="4" width="7" height="16" rx="1.5" />
        <rect x="14" y="4" width="7" height="9" rx="1.5" />
      </svg>
    ),
  },
  {
    href: "/battery/log",
    label: "Log",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M4 6h16M4 12h10M4 18h13" />
      </svg>
    ),
  },
  {
    href: "/battery/batteries",
    label: "All batteries",
    short: "All",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <rect x="2" y="7" width="17" height="10" rx="2" />
        <path d="M22 10v4M6 11v2M10 11v2" />
      </svg>
    ),
  },
  {
    href: "/battery/comp",
    label: "Comp",
    accessibleLabel: "Competition dashboard",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
      </svg>
    ),
  },
  {
    href: "/battery/settings",
    label: "Settings",
    icon: SETTINGS_ICON,
  },
];

/** Fab stock app tabs. */
const STOCK_NAV: NavItem[] = [
  {
    href: "/stock",
    label: "Rack",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <rect x="3" y="4" width="18" height="4" rx="1" />
        <rect x="3" y="10" width="13" height="4" rx="1" />
        <rect x="3" y="16" width="8" height="4" rx="1" />
      </svg>
    ),
  },
  {
    href: "/stock/shopping",
    label: "Shopping",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <circle cx="9" cy="20" r="1.5" />
        <circle cx="18" cy="20" r="1.5" />
        <path d="M2 3h3l2.7 12.4a2 2 0 0 0 2 1.6h7.8a2 2 0 0 0 1.9-1.5L21 8H6" />
      </svg>
    ),
  },
  {
    href: "/stock/log",
    label: "Log",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M4 6h16M4 12h10M4 18h13" />
      </svg>
    ),
  },
  {
    href: "/stock/kit",
    label: "Pit kit",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <rect x="2" y="8" width="20" height="12" rx="2" />
        <path d="M8 8V5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v3M2 13h20" />
      </svg>
    ),
  },
  { href: "/stock/setup", label: "Setup", icon: SETTINGS_ICON },
];

/** Fab tracker tabs: the team's two tracker sheets, the board, the cut plan, Onshape and machines. */
const TRACKER_NAV: (NavItem & { desktopOnly?: boolean })[] = [
  {
    href: "/tracker",
    label: "Machining",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M9 11l2 2 4-4" />
        <path d="M4 6h1M4 12h1M4 18h1M9 18h11M9 6h11" />
      </svg>
    ),
  },
  {
    href: "/tracker/print",
    label: "3D print",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <rect x="3" y="3" width="18" height="6" rx="1" />
        <path d="M12 9v4M9 13h6l-1 3h-4zM5 21h14" />
      </svg>
    ),
  },
  {
    href: "/tracker/board",
    label: "Board",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <rect x="3" y="4" width="5" height="16" rx="1" />
        <rect x="10" y="4" width="5" height="11" rx="1" />
        <rect x="17" y="4" width="4" height="7" rx="1" />
      </svg>
    ),
  },
  {
    href: "/tracker/plan",
    label: "Cut plan",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <rect x="3" y="3" width="18" height="18" rx="1.5" />
        <rect x="6" y="6" width="6" height="5" rx="0.5" />
        <circle cx="16" cy="9" r="2" />
        <rect x="6" y="14" width="11" height="4" rx="0.5" />
      </svg>
    ),
  },
  {
    href: "/tracker/designs",
    label: "Onshape",
    desktopOnly: true,
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M12 2l9 5v10l-9 5-9-5V7z" />
        <path d="M12 12l9-5M12 12v10M12 12L3 7" />
      </svg>
    ),
  },
  {
    href: "/tracker/bom",
    label: "COTS",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <circle cx="9" cy="20" r="1.5" />
        <circle cx="18" cy="20" r="1.5" />
        <path d="M2 3h3l2.7 12.4a2 2 0 0 0 2 1.6h7.8a2 2 0 0 0 1.9-1.5L21 8H6" />
      </svg>
    ),
  },
  // Phones reach these tools from the More tab.
  { href: "/tracker/machines", label: "Machines", icon: SETTINGS_ICON, desktopOnly: true },
];

/** Pit checklist tabs: run the checklists, log problems, review after the event. */
const PIT_NAV: NavItem[] = [
  {
    href: "/pit",
    label: "Checklist",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <rect x="5" y="4" width="14" height="17" rx="2" />
        <path d="M9 4V3h6v1M9 12l2 2 4-4" />
      </svg>
    ),
  },
  {
    href: "/pit/problems",
    label: "Problems",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
        <path d="M12 9v4M12 17h.01" />
      </svg>
    ),
  },
  {
    href: "/pit/review",
    label: "Review",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
      </svg>
    ),
  },
  { href: "/pit/setup", label: "Setup", icon: SETTINGS_ICON },
];

const SEARCHABLE = ["/stock", "/tracker/board"];

/** The first tab of each app (board / rack) is exact, so it doesn't light up for the other tabs. */
const SUBPAGES: Record<string, RegExp> = {
  "/battery": /^\/battery\/./,
  "/stock": /^\/stock\/(log|shopping|kit|setup)(\/|$)/,
  "/tracker": /^\/tracker\/./,
  "/pit": /^\/pit\/./,
};

function isActive(href: string, pathname: string) {
  const sub = SUBPAGES[href];
  // A checklist run (/pit/run/<id>) sits under Checklist.
  if (href === "/pit" && pathname.startsWith("/pit/run/")) return true;
  // The rack tab also covers material pages (/stock/<id>), but not the other stock tabs.
  if (sub) return pathname === href || (href === "/stock" && pathname.startsWith(`${href}/`) && !sub.test(pathname));
  // A part's page (/tracker/<id>) sits under the board.
  if (href === "/tracker/board" && /^\/tracker\/[0-9a-f-]{36}$/i.test(pathname)) return true;
  return pathname === href || pathname.startsWith(`${href}/`);
}

const isStockPath = (pathname: string) => pathname === "/stock" || pathname.startsWith("/stock/");
const isTrackerPath = (pathname: string) => pathname === "/tracker" || pathname.startsWith("/tracker/");
const isPitPath = (pathname: string) => pathname === "/pit" || pathname.startsWith("/pit/");

/**
 * Inside a nav link: marks it while its page is on the way, so a tap lights the tab up at once
 * and the old page fades (globals.css) instead of nothing happening until the server answers.
 */
function LinkPending() {
  const { pending } = useLinkStatus();
  return <span hidden className="link-pending" data-on={pending || undefined} />;
}

export function Header({ isAdmin = false }: { isAdmin?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const sp = useSearchParams();
  const { compMode, setCompMode, matchLabel } = useCompMode();
  const urlQ = sp.get("q") ?? "";
  const [q, setQ] = useState(urlQ);
  const [lastUrlQ, setLastUrlQ] = useState(urlQ);
  if (urlQ !== lastUrlQ) {
    // sync the box when the URL changes (e.g. Clear / back nav)
    setLastUrlQ(urlQ);
    setQ(urlQ);
  }
  // Mobile search expands below the app switcher.
  const [searchOpen, setSearchOpen] = useState(!!urlQ);
  const [moreOpen, setMoreOpen] = useState(false);
  const mobileInput = useRef<HTMLInputElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const accountId = useId();
  const account = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const observer = new ResizeObserver(() => {
      document.documentElement.style.setProperty("--app-header-height", `${header.getBoundingClientRect().height}px`);
    });
    observer.observe(header);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty("--app-header-height");
    };
  }, []);
  useEffect(() => {
    if (searchOpen) mobileInput.current?.focus();
  }, [searchOpen]);

  const home = pathname === "/";
  const stockApp = isStockPath(pathname);
  const trackerApp = isTrackerPath(pathname);
  const pitApp = isPitPath(pathname);
  const workApp = pathname === "/work" || pathname.startsWith("/work/");
  const workPhoneControls = workApp && pathname !== "/work/login";
  const [workNavOpen, setWorkNavOpen] = useState(false);
  useEffect(() => {
    const onState = (e: Event) => setWorkNavOpen(!!(e as CustomEvent<boolean>).detail);
    window.addEventListener(WORK_NAV_STATE_EVENT, onState);
    return () => window.removeEventListener(WORK_NAV_STATE_EVENT, onState);
  }, []);
  const logsApp = pathname === "/logs" || pathname.startsWith("/logs/");
  const adminApp = pathname === "/admin" || pathname.startsWith("/admin/");
  const learnApp = pathname === "/learn";
  const batteryApp = pathname === "/battery" || pathname.startsWith("/battery/");
  const NAV = home || workApp || logsApp || adminApp || learnApp ? [] : stockApp ? STOCK_NAV : trackerApp ? TRACKER_NAV : pitApp ? PIT_NAV : BATTERY_NAV;
  const canSearch = batteryApp || SEARCHABLE.includes(pathname);
  const searchTarget = stockApp ? "/stock" : trackerApp ? "/tracker/board" : pathname.startsWith("/battery/batteries") ? "/battery/batteries" : "/battery";
  const searchWhat = stockApp ? "stock" : trackerApp ? "parts" : "batteries";

  function search(e: FormEvent) {
    e.preventDefault();
    router.push(q ? `${searchTarget}?q=${encodeURIComponent(q)}` : searchTarget);
  }

  function clearSearch() {
    setQ("");
    setSearchOpen(false);
    if (urlQ) router.push(searchTarget);
  }

  const compPill = (
    <button
      type="button"
      onClick={() => setCompMode(!compMode)}
      className="pill h-11 max-w-[160px] sm:max-w-[280px] overflow-hidden text-ellipsis whitespace-nowrap rounded-[10px] px-2 sm:px-3"
      style={{
        ...(compMode
          ? { background: "var(--warn-soft)", color: "var(--warn)", border: "1px solid color-mix(in srgb, var(--warn) 40%, transparent)" }
          : { background: "var(--surface)", color: "var(--muted)", border: "1px solid var(--line)" }),
      }}
      title={compMode && matchLabel ? `Competition mode · ${matchLabel}` : "Competition mode"}
      aria-label="Competition mode"
      data-tour="battery-comp-mode"
      aria-pressed={compMode}
    >
      <span className="sm:hidden">Comp:</span><span className="hidden sm:inline xl:hidden">Comp mode:</span><span className="hidden xl:inline">Competition mode:</span>&nbsp;{compMode ? "on" : "off"}
      {compMode && matchLabel && <span className="hidden min-w-0 truncate sm:inline">· {matchLabel}</span>}
    </button>
  );

  return (
    <>
      <header
        ref={headerRef}
        className="sticky top-0 z-30 border-b pt-safe"
        style={{ background: "var(--surface)", borderColor: "var(--line)" }}
      >
        <a href="#main-content" className="skip-link">
          Skip to content
        </a>
        <div className="mx-auto max-w-[1400px] px-4 sm:px-6 py-2.5 grid grid-cols-[auto_minmax(0,1fr)] sm:flex sm:flex-wrap items-center gap-x-2 sm:gap-x-3 gap-y-1.5 min-h-[56px]">
          <div className="contents sm:flex sm:items-center sm:gap-2 min-w-0 sm:min-h-[44px]">
            {/* Home: the 3256 Tools dashboard */}
            <Link href="/" prefetch={false} className="flex items-center gap-2 min-h-[44px]" aria-label="3256 Tools home" aria-current={home ? "page" : undefined}>
              <span className="px-2 py-1 rounded-[9px] text-sm font-bold" style={{ background: "var(--purple-fill)", color: "#fff" }}>
                3256
              </span>
              {/* Same on every page: dropped only where the tablet header needs the room, so the nav never jumps. */}
              <span className="text-[17px] font-bold tracking-tight hidden max-sm:inline min-[1150px]:inline">Tools</span>
            </Link>
            {/* App switcher: batteries ↔ fab stock */}
            <nav className="pill-nav col-span-full row-start-2 flex sm:inline-flex gap-0.5 sm:gap-1 rounded-xl p-1 sm:overflow-x-auto min-w-0" style={{ background: "var(--neutral-soft)" }} aria-label="App">
              <SlidingPill id="app" className="app-pill" />
              {(
                [
                  ["/battery", "Batteries", "Batteries", batteryApp],
                  ["/stock", "Fab stock", "Stock", stockApp],
                  ["/tracker", "Tracker", "Tracker", trackerApp],
                  ["/pit", "Pit", "Pit", pitApp],
                  ["/work", "Work", "Work", workApp],
                  ["/logs", "Robot logs", "Logs", logsApp],
                ] as const
              ).map(([href, label, short, on]) => (
                <Link
                  key={href}
                  href={href}
                  prefetch={false}
                  className={`app-tab flex-auto sm:flex-none min-w-9 rounded-[9px] px-0.5 min-[380px]:px-1 sm:px-3.5 flex items-center justify-center text-[13px] min-[380px]:text-[14px] sm:text-[15px] whitespace-nowrap min-h-11 sm:min-h-10 ${on ? "font-semibold" : "font-medium"}`}
                  style={{ background: on ? "var(--surface)" : "transparent", color: on ? "var(--ink)" : "var(--muted)", boxShadow: on ? "var(--shadow-sm)" : undefined }}
                  aria-label={label}
                  aria-current={on ? "page" : undefined}
                >
                  <span className="hidden sm:inline">{label}</span>
                  <span className="sm:hidden">{short}</span>
                  <LinkPending />
                </Link>
              ))}
            </nav>
          </div>


          <div className="col-start-2 row-start-1 ml-auto flex min-w-0 max-w-full justify-end sm:shrink-0 items-center gap-1 sm:gap-2">
            {/* Competition mode goes first so the search box sits in the same spot (next to Tutorials) on every tool. */}
            {batteryApp && compPill}
            {canSearch && (
              <form onSubmit={search} className="hidden context:block">
                <input
                  className="input py-1.5 w-32 min-[1100px]:w-40 min-[1280px]:w-52"
                  style={{ minHeight: 40, fontSize: 15 }}
                  placeholder="Search…"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  aria-label={`Search ${searchWhat}`}
                  enterKeyHint="search"
                />
              </form>
            )}
            {canSearch && (
              <button
                type="button"
                className="context:hidden flex items-center justify-center w-11 h-11 shrink-0 rounded-full"
                style={{ color: searchOpen || urlQ ? "var(--purple-dark)" : "var(--muted)", background: searchOpen || urlQ ? "var(--purple-soft)" : "transparent" }}
                onClick={() => (searchOpen ? clearSearch() : setSearchOpen(true))}
                aria-label={searchOpen ? "Close search" : `Search ${searchWhat}`}
                aria-expanded={searchOpen}
              >
                {searchOpen ? (
                  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                    <circle cx="11" cy="11" r="7" />
                    <path d="M20 20l-3.5-3.5" />
                  </svg>
                )}
              </button>
            )}
            {/* Work on a phone: its navigation and search live here instead of in a second bar under the header. */}
            {workPhoneControls && (
              <>
                <button type="button" className="md:hidden flex items-center justify-center w-11 h-11 shrink-0 rounded-full" style={{ color: "var(--muted)" }} aria-label="Open command menu" onClick={() => window.dispatchEvent(new Event(WORK_COMMAND_EVENT))}>
                  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                    <circle cx="11" cy="11" r="7" />
                    <path d="M20 20l-3.5-3.5" />
                  </svg>
                </button>
                <button type="button" className="md:hidden flex items-center justify-center w-11 h-11 shrink-0 rounded-full" style={{ color: "var(--muted)" }} aria-label="Open navigation" aria-expanded={workNavOpen} onClick={() => window.dispatchEvent(new Event(WORK_NAV_EVENT))}>
                  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                    <path d="M4 6h16M4 12h16M4 18h16" />
                  </svg>
                </button>
              </>
            )}
            {/* Tutorials stay one click away from tablet width up; on phones they're in the account menu. */}
            <span className="hidden context:contents">
              <Link href="/learn" prefetch={false} className="theme-toggle shrink-0" aria-label="Tutorials" title="Tutorials" aria-current={learnApp ? "page" : undefined}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M12 7v13M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z" />
                </svg>
              </Link>
            </span>
            <button
              type="button"
              className="theme-toggle shrink-0"
              popoverTarget={accountId}
              aria-label="Account menu"
              title="Account menu"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                account.current?.style.setProperty("inset", `${rect.bottom + 6}px ${window.innerWidth - rect.right}px auto auto`);
              }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
                <circle cx="12" cy="8" r="3.5" /><path d="M5 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1" />
              </svg>
            </button>
            <div ref={account} id={accountId} popover="auto" className="account-popover card p-2">
              <Link href="/learn" prefetch={false} className="account-action" onClick={() => account.current?.hidePopover()} aria-current={learnApp ? "page" : undefined}>
                Tutorials
              </Link>
              <ThemeToggle showLabel />
              {isAdmin && (
                <Link href="/admin" className="account-action" onClick={() => account.current?.hidePopover()} aria-current={adminApp ? "page" : undefined}>
                  Admin
                </Link>
              )}
              <form action="/auth/work/sign-out" method="post">
                <button type="submit" className="account-action" title="Sign out of all team tools on this device">
                  Sign out
                </button>
              </form>
            </div>
          </div>

          {/* Tool tabs: after the right-hand controls in the DOM so Tab follows the rows top to bottom (order-last puts them on their own row). */}
          {NAV.length > 0 && <nav className="pill-nav hidden context:flex order-last basis-full items-center gap-1" aria-label="Primary" data-tour="tabs">
            <SlidingPill key={NAV[0].href} id={NAV[0].href} className="tool-pill" />
            {NAV.map((n) => {
              const active = isActive(n.href, pathname);
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  className={`tool-tab text-[15px] px-3 py-2 min-h-10 inline-flex items-center rounded-[9px] whitespace-nowrap ${active ? "font-semibold" : "font-medium"}`}
                  aria-label={n.accessibleLabel}
                  aria-current={active ? "page" : undefined}
                  style={{
                    color: active ? "var(--purple-dark)" : "var(--muted)",
                    background: active ? "var(--purple-soft)" : "transparent",
                  }}
                >
                  {n.label}
                  <LinkPending />
                </Link>
              );
            })}
          </nav>}
        </div>
        {canSearch && searchOpen && (
          <form onSubmit={search} className="context:hidden px-4 pb-2.5 fade-in">
            <div className="relative">
              <input
                ref={mobileInput}
                className="input pr-11"
                placeholder={stockApp ? "2x1, 1/4 poly, hex…" : trackerApp ? "Search parts…" : "Search batteries…"}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                aria-label={`Search ${searchWhat}`}
                enterKeyHint="search"
                autoCapitalize="none"
              />
              <button
                type="submit"
                className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center rounded-md"
                style={{ color: "var(--purple)" }}
                aria-label="Go"
              >
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M5 12h14M13 6l6 6-6 6" />
                </svg>
              </button>
            </div>
          </form>
        )}
      </header>

      {/* Mobile bottom tab bar (the home dashboard has none) */}
      {NAV.length > 0 && (
      <nav
        className="context:hidden fixed bottom-0 inset-x-0 z-30 border-t pb-safe"
        style={{ background: "var(--surface)", borderColor: "var(--line)" }}
        aria-label="Primary"
        data-tour="tabs"
      >
        <div className="flex items-stretch gap-1 px-2 py-1">
          {NAV.filter((n) => trackerApp ? !["/tracker/bom", "/tracker/designs", "/tracker/machines"].includes(n.href) : !("desktopOnly" in n && n.desktopOnly)).map((n) => {
            const active = isActive(n.href, pathname);
            return (
              <Link key={n.href} href={n.href} className="tabbar-item" data-active={active} aria-label={n.accessibleLabel ?? (n.short ? n.label : undefined)} aria-current={active ? "page" : undefined}>
                {n.icon}
                <span>{n.short ?? n.label}</span>
                <LinkPending />
              </Link>
            );
          })}
          {trackerApp && (
            <button type="button" className="tabbar-item" data-active={["/tracker/bom", "/tracker/designs", "/tracker/machines"].some(href => isActive(href, pathname))} aria-label="More tracker tools" aria-expanded={moreOpen} onClick={() => setMoreOpen(true)}>
              <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>
              <span>More</span>
            </button>
          )}
        </div>
      </nav>
      )}
      {trackerApp && <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} title="Tracker tools">
        <div className="grid gap-2">
          {TRACKER_NAV.filter(n => ["/tracker/bom", "/tracker/designs", "/tracker/machines"].includes(n.href)).map(n => (
            <Link key={n.href} href={n.href} onClick={() => setMoreOpen(false)} className="tile flex items-center gap-3 min-h-14" aria-current={isActive(n.href, pathname) ? "page" : undefined} data-selected={isActive(n.href, pathname)}>
              <span className="w-6 h-6 shrink-0" style={{ color: "var(--purple)" }}>{n.icon}</span>
              <span className="font-medium">{n.label}</span>
              <span className="ml-auto" aria-hidden>→</span>
            </Link>
          ))}
        </div>
      </Sheet>}
    </>
  );
}
