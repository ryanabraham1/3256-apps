import Link from "next/link";
import type { ReactNode } from "react";
import { getAllEvents, getBoardData } from "@/lib/data";
import { getFabEvents, getKits, getLocations, getMaterials, getOrders, getStockPieces, getUnits } from "@/lib/fab-data";
import { sortReady } from "@/lib/health";
import { EVENT_LABEL, STATES, STATE_LABEL, STATE_TONE } from "@/lib/types";
import {
  describeEvent as describeFabEvent,
  FAB_EVENT_LABEL,
  FAB_EVENT_TONE,
  fmtAmount,
  kitStatus,
  sizeLabel,
  summarize,
} from "@/lib/fab";
import { fmtNum, timeAgo } from "@/lib/format";
import { describeEvent as describeBatteryEvent, EVENT_TONE } from "@/components/event-row";
import { getParts } from "@/lib/parts-data";
import { trackerOf } from "@/lib/parts";
import { isDone, priorityLabel, TRACKER_LABEL } from "@/lib/tracker";
import { getWorkHome } from "@/lib/work-data";
import { getWorkUser } from "@/lib/work-auth";
import { AccountCard } from "@/components/account-card";
import { activeWorkItems, done, issueCode } from "@/lib/work";
import { getPitEvents, getPitProblems, getPitRuns } from "@/lib/pit-data";
import { runTitle, SEVERITY_LABEL } from "@/lib/pit";

export const dynamic = "force-dynamic";

/** 3256 Tools home: one glance at every tool, then a tap into the one you need. */
export default async function Home() {
  const [board, batteryEvents, materials, pieces, orders, locations, { kits, items: kitItems }, fabEvents, units, parts, work, user, pit] = await Promise.all([
    getBoardData(),
    getAllEvents({ limit: 8 }),
    getMaterials(),
    getStockPieces(),
    getOrders({ open: true }),
    getLocations(),
    getKits(),
    getFabEvents({ limit: 8 }),
    getUnits(),
    // null until the tracker tables are set up, so the dashboard still loads
    getParts({ outlines: false }).catch(() => null),
    getWorkHome(),
    getWorkUser(),
    // null until the pit tables are set up
    getPitEvents()
      .then(async (events) => {
        const event = events.find((e) => e.active) ?? null;
        const [runs, problems] = await Promise.all([getPitRuns({ eventId: event?.id, limit: 20 }), getPitProblems({ eventId: event?.id })]);
        return { event, runs, problems };
      })
      .catch(() => null),
  ]);

  const workIssues = activeWorkItems(work.items).filter((i) => i.kind === "issue" && !done(i));
  const myIssues = workIssues.filter((i) => i.data.assignee === work.memberId);
  const inProgress = workIssues.filter((i) => i.data.status?.toLowerCase() === "in progress");
  const workProjects = work.items.filter((i) => i.kind === "project" && !done(i));
  const nextIssues = [...(myIssues.length ? myIssues : workIssues)].sort((a, b) =>
    (a.data.priority || 5) - (b.data.priority || 5) ||
    (a.data.due || "9999").localeCompare(b.data.due || "9999") ||
    b.updated_at.localeCompare(a.updated_at),
  );
  const nextIssue = nextIssues[0];

  // ── Batteries ──
  const live = board.items.filter((i) => i.battery.status !== "retired");
  const byState = Object.fromEntries(STATES.map((s) => [s, live.filter((i) => i.battery.state === s)]));
  const ready = sortReady(byState.ready);
  const grab = ready.find((i) => i.battery.status === "active" && i.health.restRemainingMin === 0) ?? ready[0];
  // One line per battery: its warnings together, the worst ones first.
  const alerts = live
    .filter((i) => i.health.warnings.length > 0)
    .map((i) => ({ name: i.battery.name, text: batteryWarnings(i.health.warnings.map((w) => w.text)), level: i.health.warnings.some((w) => w.level === "fail") ? "fail" : "warn" }))
    .sort((a, b) => (a.level === b.level ? 0 : a.level === "fail" ? -1 : 1));
  const nameById = new Map(board.items.map((i) => [i.battery.id, i.battery.name]));

  // ── Fab stock ──
  const summaries = summarize(materials, pieces, orders);
  const low = summaries.filter((s) => s.low);
  const matById = new Map(materials.map((m) => [m.id, m]));
  const pitIds = new Set(locations.filter((l) => l.kind === "pit").map((l) => l.id));
  const kitNeed = kitItems.reduce((n, i) => n + i.count, 0);
  const kitPacked = [...kitStatus(kitItems, matById, pieces, pitIds).values()].reduce((n, s) => n + s.packed.length, 0);

  // ── Fab tracker ──
  const jobList = (parts ?? []).filter((p) => p.kind !== "cots");
  const jobsDone = jobList.filter((j) => isDone(j.status)).length;
  const openJobs = jobList.filter((j) => !isDone(j.status));
  const jobsActive = openJobs.filter((j) => j.status === "in_progress").length;
  const unclaimed = openJobs.filter((j) => j.status === "in_progress" && j.assignees.length === 0).length;
  const urgent = openJobs.filter((j) => j.priority !== null && j.priority <= 1).sort((a, b) => a.priority! - b.priority!);

  // ── Pit ──
  const pitOpen = (pit?.problems ?? []).filter((p) => p.status === "open");
  const pitRunning = (pit?.runs ?? []).filter((r) => !r.completed_at);
  const pitGaps = (pit?.problems ?? []).filter((p) => !p.item_id).length;

  // ── Recent activity across both tools ──
  const recent = [
    ...batteryEvents.map((e) => ({
      id: `b-${e.id}`,
      at: e.occurred_at,
      app: "Batteries",
      href: `/battery/batteries/${encodeURIComponent(nameById.get(e.battery_id) ?? "")}`,
      who: nameById.get(e.battery_id) ?? "?",
      pill: EVENT_TONE[e.type],
      label: EVENT_LABEL[e.type],
      text: describeBatteryEvent(e),
      undone: false,
    })),
    ...fabEvents.map((e) => {
      const m = matById.get(e.material_id);
      return {
        id: `f-${e.id}`,
        at: e.occurred_at,
        app: "Fab stock",
        href: m ? `/stock/${m.id}` : "/stock/log",
        who: m ? `${m.material} ${sizeLabel(m)}` : "Archived material",
        pill: `pill-${FAB_EVENT_TONE[e.type]}`,
        label: FAB_EVENT_LABEL[e.type],
        text: describeFabEvent(e, m, units),
        undone: !!e.undone_at,
      };
    }),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 10);

  const today = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

  return (
    <>
      <div className="mb-5">
        <p className="eyebrow" style={{ color: "var(--muted)" }}>
          FRC 3256 · {today}
        </p>
        <h1 className="display text-5xl sm:text-6xl">Team tools</h1>
        <p className="mt-1 text-[15px]" style={{ color: "var(--muted)" }}>
          New here, or new to a tool?{" "}
          <Link prefetch={false} href="/learn" className="underline max-sm:inline-block max-sm:py-3 max-sm:-my-3" style={{ color: "var(--purple)" }}>
            Take a short tutorial
          </Link>
        </p>
      </div>

      <section aria-label="Up next" className="grid gap-3 sm:grid-cols-2 mb-4">
        <article className="rounded-xl p-4" style={{ background: "var(--purple-soft)" }}>
          <h2 className="eyebrow" style={{ color: "var(--purple-dark)" }}>
            Work · {work.state === "ready" ? "Pick up next" : "Your workspace"}
          </h2>
          {nextIssue ? (
            <Link prefetch={false} href={`/work/issues/${nextIssue.id}`} className="block mt-1 hover:underline">
              <span className="mono text-xs" style={{ color: "var(--purple-dark)" }}>{issueCode(nextIssue, work.items)}</span>
              <span className="block text-xl font-semibold leading-snug mt-1 break-words">{nextIssue.title}</span>
            </Link>
          ) : (
            <p className="text-sm mt-1" style={{ color: "var(--muted)" }}>
              {work.state === "signed-out" ? "Sign in to see your assigned tasks and what needs attention." :
                work.state === "error" ? "The work summary is unavailable. Open the workspace to try again." :
                "No open tasks. Open the workspace to plan what’s next."}
            </p>
          )}
        </article>
        <article className="rounded-xl p-4" style={{ background: grab ? "var(--good-soft)" : "var(--paper)" }}>
          <h2 className="eyebrow" style={{ color: grab ? "var(--good)" : "var(--muted)" }}>
            Batteries · Grab next
          </h2>
          {grab ? (
            <div className="flex items-end justify-between gap-3 flex-wrap mt-1">
              <Link prefetch={false} href={`/battery/batteries/${encodeURIComponent(grab.battery.name)}`} className="display text-3xl hover:underline break-all inline-block py-1 -my-1">
                {grab.battery.name}
              </Link>
              <div className="flex gap-1.5 flex-wrap">
                {grab.health.score !== null && (
                  <span className={`pill ${grab.health.badge === "good" ? "pill-good" : grab.health.badge === "watch" ? "pill-warn" : "pill-bad"}`}>
                    Health {grab.health.score}
                  </span>
                )}
                {grab.health.lastVoltage && <span className="pill pill-muted">{fmtNum(grab.health.lastVoltage.v, 2)} V</span>}
                {grab.health.restRemainingMin > 0 && <span className="pill pill-warn">Resting {grab.health.restRemainingMin}m</span>}
              </div>
            </div>
          ) : (
            <p className="text-sm mt-1" style={{ color: "var(--muted)" }}>
              Nothing is ready right now.
            </p>
          )}
        </article>
      </section>

      {/* The dashboard links to many dynamic pages. Fetch them on navigation. */}
      <div className="grid gap-4 lg:grid-cols-2 items-stretch">
        <ToolCard href="/work" name="Work" tagline="Tasks and project planning" icon={<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M4 5h16M4 12h16M4 19h16" /></svg>} links={[["/work/issues", "Tasks"], ["/work/projects", "Projects"]]} open="Open workspace">
          {work.state === "ready" && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <Link prefetch={false} href="/work/my-issues" className="rounded-lg hover:bg-[var(--paper)]"><Stat label="My open tasks" value={myIssues.length} tone={myIssues.length ? "info" : undefined} /></Link>
              <Link prefetch={false} href="/work/issues" className="rounded-lg hover:bg-[var(--paper)]"><Stat label="Open tasks" value={workIssues.length} /></Link>
              <Link prefetch={false} href="/work/issues" className="rounded-lg hover:bg-[var(--paper)]"><Stat label="In progress" value={inProgress.length} tone={inProgress.length ? "info" : undefined} /></Link>
              <Link prefetch={false} href="/work/projects" className="rounded-lg hover:bg-[var(--paper)]"><Stat label="Projects" value={workProjects.length} /></Link>
            </div>
          )}
          {/* Below 360px three tiles across wrap their text onto three lines; stack them as one-line rows instead. */}
          <div className="grid grid-cols-1 min-[360px]:grid-cols-3 gap-2">
            {[
              ["/work/my-issues", "My work", "Assigned to you"],
              ["/work/inbox", "Inbox", "Updates & mentions"],
              ["/work/documents", "Documents", "Team notes & plans"],
            ].map(([href, label, description]) => (
              <Link prefetch={false} key={href} href={href} className="rounded-lg p-3 max-[359px]:py-2 max-[359px]:min-h-11 max-[359px]:flex max-[359px]:items-center max-[359px]:gap-2 min-w-0 hover:bg-[var(--paper)]" style={{ border: "1px solid var(--line)" }}>
                <span className="flex items-center justify-between gap-1 text-sm font-semibold shrink-0">{label}<span aria-hidden className="hidden sm:inline">→</span></span>
                <span className="block text-xs mt-1 max-[359px]:mt-0" style={{ color: "var(--muted)" }}>{description}</span>
              </Link>
            ))}
          </div>
          {nextIssues.length > 1 && (
            <AlertList
              empty="No open tasks."
              rows={nextIssues.slice(1, 3).map((i) => ({ key: i.id, strong: issueCode(i, work.items), text: i.title, bad: i.data.priority === 1, href: `/work/issues/${i.id}` }))}
              more={nextIssues.length - 3}
              moreHref={myIssues.length ? "/work/my-issues" : "/work/issues"}
            />
          )}
        </ToolCard>
        {/* Batteries */}
        <ToolCard
          href="/battery"
          name="Batteries"
          tagline="Which one to grab next"
          icon={
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <rect x="2" y="7" width="17" height="10" rx="2" />
              <path d="M22 10v4M6 11v2M10 11v2" />
            </svg>
          }
          links={[
            ["/battery/log", "Log"],
            ["/battery/comp", "Comp"],
          ]}
          open="Open board"
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {STATES.map((s) => (
              <Stat key={s} label={STATE_LABEL[s]} value={byState[s].length} tone={byState[s].length ? STATE_TONE[s] : undefined} />
            ))}
          </div>

          <AlertList
            empty="No battery warnings."
            title={`${alerts.length} ${alerts.length === 1 ? "battery has" : "batteries have"} warnings`}
            rows={alerts.slice(0, 3).map((a) => ({ key: `${a.name}-${a.text}`, strong: a.name, text: a.text, bad: a.level === "fail" }))}
            more={alerts.length - 3}
            moreHref="/battery/batteries"
          />
        </ToolCard>

        {/* Fab stock */}
        <ToolCard
          href="/stock"
          name="Fab stock"
          tagline="Tube, bar, hex and sheet on the rack"
          icon={
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <rect x="3" y="4" width="18" height="4" rx="1" />
              <rect x="3" y="10" width="13" height="4" rx="1" />
              <rect x="3" y="16" width="8" height="4" rx="1" />
            </svg>
          }
          links={[
            ["/stock/shopping", "Shopping"],
            ["/stock/kit", "Pit kit"],
            ["/stock/log", "Log"],
          ]}
          open="Open rack"
        >
          <div className="rounded-lg p-4" style={{ background: "var(--purple-soft)" }}>
            <p className="eyebrow" style={{ color: "var(--purple-dark)" }}>
              On the rack
            </p>
            <div className="flex items-baseline gap-3 flex-wrap mt-1">
              <span className="display text-3xl">{pieces.length}</span>
              <span className="text-sm" style={{ color: "var(--muted)" }}>
                {pieces.length === 1 ? "piece" : "pieces"} across {materials.length} {materials.length === 1 ? "material" : "materials"}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <Stat label="Low stock" value={low.length} tone={low.length ? "bad" : undefined} />
            <Stat label="On order" value={orders.length} tone={orders.length ? "warn" : undefined} />
            <Stat
              label="Pit kit"
              value={kits.length ? `${kitPacked}/${kitNeed}` : "—"}
              tone={kits.length ? (kitNeed > 0 && kitPacked >= kitNeed ? "good" : "warn") : undefined}
            />
          </div>

          <AlertList
            empty={materials.length ? "Nothing is running low." : "No materials yet — add the first one from the rack."}
            rows={low.slice(0, 3).map((s) => ({
              key: s.material.id,
              strong: `${s.material.material} ${sizeLabel(s.material)}`,
              text: `${fmtAmount(s.material, s.total, units)} left`,
              bad: true,
              href: `/stock/${s.material.id}`,
            }))}
            more={low.length - 3}
            moreHref="/stock/shopping"
          />
        </ToolCard>

        {/* Fab tracker */}
        <ToolCard
          href="/tracker"
          name="Tracker"
          tagline="The machining and 3D printing tracker"
          icon={
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M9 11l2 2 4-4" />
              <path d="M4 6h1M4 12h1M4 18h1M9 18h11M9 6h11" />
            </svg>
          }
          links={[
            ["/tracker/board", "Board"],
            ["/tracker/print", "3D printing"],
            ["/tracker/plan", "Cut plan"],
          ]}
          open="Open tracker"
        >
          <div className="rounded-lg p-4" style={{ background: "var(--good-soft)" }}>
            <p className="eyebrow" style={{ color: "var(--good)" }}>
              Finished
            </p>
            <div className="flex items-baseline gap-3 flex-wrap mt-1">
              <span className="display text-3xl">
                {jobsDone}/{jobList.length}
              </span>
              <span className="text-sm" style={{ color: "var(--muted)" }}>
                {parts === null ? "tracker not set up yet" : "parts made"}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <Stat label="Still to make" value={openJobs.length} />
            <Stat label="In progress" value={jobsActive} tone={jobsActive ? "info" : undefined} />
            <Stat label="No one on it" value={unclaimed} tone={unclaimed ? "warn" : undefined} />
          </div>

          <AlertList
            empty={jobList.length ? "Nothing urgent." : "Nothing tracked yet — import the tracker sheet or sync Onshape."}
            rows={urgent.slice(0, 3).map((j) => ({
              key: j.id,
              strong: `${priorityLabel(j.priority)} ${j.name}`,
              text: `${TRACKER_LABEL[trackerOf(j.kind)]}${j.bot ? ` · ${j.bot}` : ""}`,
              bad: j.priority === 0,
              href: `/tracker/${j.id}`,
            }))}
            more={urgent.length - 3}
            moreHref="/tracker"
          />
        </ToolCard>

        {/* Pit checklist */}
        <ToolCard
          href="/pit"
          name="Pit"
          tagline="Checklists and problems at competition"
          icon={
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <rect x="5" y="4" width="14" height="17" rx="2" />
              <path d="M9 4V3h6v1M9 12l2 2 4-4" />
            </svg>
          }
          links={[
            ["/pit/problems", "Problems"],
            ["/pit/review", "Review"],
          ]}
          open="Open checklists"
        >
          <div className="rounded-lg p-4" style={{ background: pitRunning.length ? "var(--purple-soft)" : "var(--paper)" }}>
            <p className="eyebrow" style={{ color: pitRunning.length ? "var(--purple-dark)" : "var(--muted)" }}>
              {pit?.event ? pit.event.name : "Practice"}
            </p>
            {pitRunning.length ? (
              <Link prefetch={false} href={`/pit/run/${pitRunning[0].id}`} className="block text-xl font-semibold mt-1 hover:underline">
                {runTitle(pitRunning[0])} in progress
              </Link>
            ) : (
              <p className="text-sm mt-1" style={{ color: "var(--muted)" }}>
                {pit === null ? "Pit checklist not set up yet." : "No checklist running."}
              </p>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2">
            <Stat label="Open problems" value={pitOpen.length} tone={pitOpen.length ? "bad" : undefined} />
            <Stat label="Runs" value={(pit?.runs ?? []).filter((r) => r.completed_at).length} />
            <Stat label="Not on list" value={pitGaps} tone={pitGaps ? "warn" : undefined} />
          </div>

          <AlertList
            empty="No open pit problems."
            rows={pitOpen.slice(0, 3).map((p) => ({
              key: p.id,
              strong: p.title,
              text: [SEVERITY_LABEL[p.severity], p.match_label].filter(Boolean).join(" · "),
              bad: p.severity !== "minor",
              href: `/pit/problems?id=${p.id}`,
            }))}
            more={pitOpen.length - 3}
            moreHref="/pit/problems"
          />
        </ToolCard>
      </div>

      <div className="mt-4">
        <Link prefetch={false} href="/logs" className="block rounded-xl border p-4 mb-4" style={{ borderColor: "var(--line)", background: "var(--surface)" }}><strong>Robot logs</strong><span className="ml-3 text-sm" style={{ color: "var(--muted)" }}>Open recordings, replay signals, and inspect power analysis →</span></Link>
        {user && <AccountCard user={user} />}
      </div>

      <div className="card mt-4">
        <div className="px-4 pt-4 pb-1 flex items-center justify-between">
          <p className="eyebrow" style={{ color: "var(--muted)" }}>
            Recent activity
          </p>
        </div>
        {recent.length === 0 ? (
          <p className="px-4 pb-4 text-sm" style={{ color: "var(--muted)" }}>
            Nothing logged yet.
          </p>
        ) : (
          <ul className="px-4">
            {recent.map((r) => (
              <li key={r.id} className="py-2.5 border-t first:border-t-0 sm:flex sm:gap-3 sm:items-start" style={{ borderColor: "var(--line)" }}>
                {/* Mobile: tags + time on one row, text below. Desktop: one row. */}
                <div className="flex items-center justify-between gap-2 sm:contents">
                  <span className={`pill ${r.undone ? "pill-muted" : r.pill} shrink-0 sm:mt-0.5`}>{r.undone ? "Undone" : r.label}</span>
                  <span className="flex items-center gap-2 shrink-0 sm:order-last sm:mt-0.5">
                    <span className="chip">{r.app}</span>
                    <span className="mono text-[11px]" style={{ color: "var(--muted)" }}>
                      {timeAgo(r.at)}
                    </span>
                  </span>
                </div>
                <p className="text-sm min-w-0 flex-1 mt-1.5 sm:mt-0 break-words" style={r.undone ? { opacity: 0.55, textDecoration: "line-through" } : undefined}>
                  <Link prefetch={false} href={r.href} className="font-semibold hover:underline mr-1.5">
                    {r.who}
                  </Link>
                  {r.text}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

function ToolCard({
  href,
  name,
  tagline,
  icon,
  links,
  open,
  children,
}: {
  href: string;
  name: string;
  tagline: string;
  icon: ReactNode;
  links: [string, string][];
  open: string;
  children: ReactNode;
}) {
  return (
    <section className="card p-4 sm:p-5 flex flex-col gap-4">
      <Link prefetch={false} href={href} className="flex items-center gap-3 group">
        <span className="w-11 h-11 rounded-lg flex items-center justify-center shrink-0" style={{ background: "var(--plum)", color: "var(--plum-text)" }}>
          {icon}
        </span>
        <span className="min-w-0">
          <span className="block text-2xl font-medium tracking-tight leading-tight group-hover:underline">{name}</span>
          <span className="block text-sm" style={{ color: "var(--muted)" }}>
            {tagline}
          </span>
        </span>
      </Link>
      {children}
      <div className="mt-auto flex gap-2 flex-wrap pt-1">
        <Link prefetch={false} href={href} className="btn btn-primary text-sm w-full sm:w-auto">
          {open} <span aria-hidden>→</span>
        </Link>
        {links.map(([h, label]) => (
          <Link prefetch={false} key={h} href={h} className="btn btn-ghost text-sm flex-1 sm:flex-none">
            {label}
          </Link>
        ))}
      </div>
    </section>
  );
}

function Stat({ label, value, tone }: { label: string; value: number | string; tone?: string }) {
  return (
    <div className="rounded-lg p-2.5 max-[359px]:px-2 min-w-0" style={{ border: "1px solid var(--line)" }}>
      <p className="mono text-2xl font-semibold leading-none" style={{ color: tone ? `var(--${tone})` : "var(--ink)" }}>
        {value}
      </p>
      {/* Wraps only between words: "Open problems" never splits as "problem / s". */}
      <p className="eyebrow mt-1.5 text-xs leading-tight" style={{ color: "var(--muted)" }}>
        {label}
      </p>
    </div>
  );
}

/** A battery's warnings as one phrase: "Never Beak or CBA tested", "Never Beak tested, low voltage". */
function batteryWarnings(texts: string[]): string {
  const never = texts.filter((t) => /^Never \w+ tested$/.test(t)).map((t) => t.split(" ")[1]);
  const rest = texts.filter((t) => !/^Never \w+ tested$/.test(t));
  const parts = [...(never.length ? [`Never ${never.join(" or ")} tested`] : []), ...rest];
  return parts.map((t, i) => (i && /^[A-Z][a-z]/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t)).join(", ");
}

function AlertList({
  rows,
  empty,
  more,
  moreHref,
  title,
}: {
  rows: { key: string; strong: string; text: string; bad: boolean; href?: string }[];
  empty: string;
  /** Optional caption over the list, e.g. how many batteries it covers. */
  title?: string;
  more: number;
  moreHref: string;
}) {
  if (!rows.length) {
    return (
      <p className="text-sm flex items-center gap-2" style={{ color: "var(--good)" }}>
        <span aria-hidden>✓</span> {empty}
      </p>
    );
  }
  const list = (
    <ul className="flex flex-col gap-1.5 max-sm:gap-0">
      {rows.map((r) => (
        <li key={r.key} className="text-sm flex gap-2 items-baseline">
          <span className="w-1.5 h-1.5 rounded-full shrink-0 translate-y-[-2px]" style={{ background: r.bad ? "var(--bad)" : "var(--warn)" }} />
          <span className="min-w-0">
            {/* A linked row is one link, a full-size tap on a phone. */}
            {r.href ? (
              <Link prefetch={false} href={r.href} className="group max-sm:flex max-sm:items-center max-sm:min-h-11">
                <span>
                  <span className="font-semibold group-hover:underline">{r.strong}</span>{" "}
                  <span style={{ color: "var(--muted)" }}>{r.text}</span>
                </span>
              </Link>
            ) : (
              <>
                <span className="font-semibold">{r.strong}</span>{" "}
                <span style={{ color: "var(--muted)" }}>{r.text}</span>
              </>
            )}
          </span>
        </li>
      ))}
      {more > 0 && (
        <li>
          <Link prefetch={false} href={moreHref} className="text-xs underline max-sm:inline-flex max-sm:items-center max-sm:min-h-11 max-sm:min-w-11" style={{ color: "var(--muted)" }}>
            +{more} more
          </Link>
        </li>
      )}
    </ul>
  );
  if (!title) return list;
  return (
    <div>
      <p className="text-xs font-semibold mb-1.5" style={{ color: "var(--muted)" }}>
        {title}
      </p>
      {list}
    </div>
  );
}
