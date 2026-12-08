"use client";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { dateLabel, done, milestoneProgress, progress, today as todayKey, type WorkItem } from "@/lib/work";
import { laneSlots } from "@/lib/work-timeline";
import { Avatar, Empty } from "./collections";
import { Icon, MilestoneIcon, StatusPill } from "./icons";
import { useMilestoneMenu, type MilestoneActions } from "./milestone-menu";
import { useItemMenuShow } from "./item-menu";
import "./work-timeline.css";

const DAY = 86_400_000;
const SIDE = 248;
/** Row geometry, in px from the top of a row: the date bar, a line of milestone markers, then their labels in up to two lines. */
const BAR_TOP = 14;
const MARK_TOP = 46;
const LABEL_TOP = 66;
const LANE = 20;
const ZOOMS = [
  { value: "week", label: "Weeks", short: "Weeks", px: 28 },
  { value: "month", label: "Months", short: "Months", px: 9 },
  { value: "fit", label: "Whole season", short: "Season", px: 0 },
] as const;
type Zoom = (typeof ZOOMS)[number]["value"];

/** The sticky project column is narrower on phones, so measure it. */
const sideWidth = (el: HTMLElement) => el.querySelector<HTMLElement>(".wtl-corner")?.offsetWidth ?? SIDE;
const utc = (key: string) => Date.parse(`${key.slice(0, 10)}T00:00:00Z`);
const monthName = (t: number, withYear: boolean) =>
  new Date(t).toLocaleDateString("en-US", { month: "long", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" });

/** Project roadmap: one row per project with a progress-filled date bar and its milestones underneath. */
export function Timeline({
  projects,
  items,
  onOpen,
  onPreview,
  milestoneActions,
}: {
  onPreview?: (i: WorkItem) => void;
  projects: WorkItem[];
  items: WorkItem[];
  onOpen: (i: WorkItem) => void;
  milestoneActions: MilestoneActions;
}) {
  const milestoneMenu = useMilestoneMenu(milestoneActions);
  const menuFor = useItemMenuShow();
  const [zoom, setZoom] = useState<Zoom>("month");
  const scroller = useRef<HTMLDivElement>(null);
  const scrollHintId = useId();
  const [geometry, setGeometry] = useState({ paneWidth: 1100, projectWidth: SIDE });
  // How far the calendar is scrolled, so the first month's name stays readable beside the project column.
  const [scrollX, setScrollX] = useState(0);
  const scrollFrame = useRef(0);
  const { paneWidth, projectWidth } = geometry;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const paneWidth = el.clientWidth;
      const projectWidth = sideWidth(el);
      setGeometry((previous) => previous.paneWidth === paneWidth && previous.projectWidth === projectWidth
        ? previous
        : { paneWidth, projectWidth });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [projects.length]);

  const now = todayKey();
  const today = utc(now);
  const milestones = items.filter(
    (i) => i.kind === "milestone" && !i.archived && !i.deleted_at && projects.some((p) => p.id === i.data.project),
  );
  const dates = [...projects.flatMap((p) => [p.data.start, p.data.due]), ...milestones.map((m) => m.data.due)]
    .filter((d): d is string => !!d)
    .map(utc);
  // Whole season plus some breathing room; snap the start to a Monday so week lines line up.
  const rawMin = Math.min(today - 21 * DAY, ...dates) - 7 * DAY;
  const min = rawMin - ((new Date(rawMin).getUTCDay() + 6) % 7) * DAY;
  const seasonEnd = Math.max(today + 45 * DAY, ...dates) + 14 * DAY;
  const trackWidth = Math.max(1, paneWidth - projectWidth);
  const fitPx = trackWidth / ((seasonEnd - min) / DAY);
  const pxPerDay = zoom === "fit" ? fitPx : ZOOMS.find((z) => z.value === zoom)!.px;
  // A short season still fills the pane: the calendar runs on to the right edge.
  const max = zoom === "fit" ? seasonEnd : Math.max(seasonEnd, min + Math.ceil(trackWidth / pxPerDay) * DAY);
  const days = (max - min) / DAY;
  const width = Math.round(days * pxPerDay);
  const x = (t: number) => ((t - min) / DAY) * pxPerDay;
  const overflow = projectWidth + width > paneWidth + 1;

  // Keep today in view when the page opens or the zoom changes.
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = Math.max(0, x(today) - (el.clientWidth - sideWidth(el)) / 3);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom, projects.length, projectWidth]);

  if (!projects.length) return <Empty title="No projects yet" description="Create a project to start planning your roadmap." icon="timeline" />;

  const months: { t: number; left: number; width: number; label: string }[] = [];
  for (let d = new Date(min); d.getTime() < max; ) {
    const start = Math.max(min, Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
    const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    const end = Math.min(max, next);
    months.push({ t: start, left: x(start), width: x(end) - x(start), label: monthName(start, months.length === 0 || new Date(start).getUTCMonth() === 0) });
    d = new Date(next);
  }
  const weeks: number[] = [];
  for (let t = min; t < max; t += 7 * DAY) weeks.push(t);
  const showWeekLabels = pxPerDay * 7 >= 36;

  function jumpToday() {
    const el = scroller.current;
    if (el) el.scrollTo({ left: Math.max(0, x(today) - (el.clientWidth - sideWidth(el)) / 3), behavior: "smooth" });
  }

  return (
    <div className="wtl">
      <div className="wtl-toolbar">
        <div className="wtl-zoom" role="group" aria-label="Timeline zoom">
          {ZOOMS.map((z) => (
            <button key={z.value} aria-pressed={zoom === z.value} aria-label={z.label} onClick={() => setZoom(z.value)}>
              {/* Phones show the short name so the zoom and Today fit on one line. */}
              <span className="wtl-label-long">{z.label}</span>
              <span className="wtl-label-short" aria-hidden>{z.short}</span>
            </button>
          ))}
        </div>
        <button className="wtl-today-button" aria-label="Today" title="Scroll to today" onClick={jumpToday}>
          <Icon name="target" size={14} /> <span className="wtl-label-long">Today</span>
        </button>
        <div className="wtl-legend" aria-label="Milestone key">
          <span><MilestoneIcon complete /> Done</span>
          <span><MilestoneIcon overdue /> Overdue</span>
          <span><MilestoneIcon /> Upcoming</span>
        </div>
      </div>

      {overflow && <p className="wtl-scroll-hint" id={scrollHintId}><span aria-hidden>↔</span> Scroll sideways to see more</p>}
      <div
        className="wtl-scroll"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          cancelAnimationFrame(scrollFrame.current);
          scrollFrame.current = requestAnimationFrame(() => setScrollX(el.scrollLeft));
        }}
        role="region" aria-label="Project timeline" aria-describedby={overflow ? scrollHintId : undefined} tabIndex={overflow ? 0 : undefined}>
        <div className="wtl-grid" style={{ width: projectWidth + width }}>
          <div className="wtl-head">
            <div className="wtl-corner">Project</div>
            <div className="wtl-head-track" style={{ width }}>
              <div className="wtl-months">
                {months.map((m, i) => {
                  // A month partly behind the project column prints its name in the part still showing,
                  // and only when the whole name fits there.
                  const shift = Math.max(0, scrollX - m.left);
                  return (
                    <span key={m.t} data-alt={i % 2 === 1} style={{ left: m.left, width: m.width, paddingLeft: 8 + shift }}>
                      {m.width - shift > m.label.length * 7.5 + 16 ? m.label : ""}
                    </span>
                  );
                })}
              </div>
              <div className="wtl-weeks">
                {weeks.map((t) => (
                  <span key={t} style={{ left: x(t) }}>
                    {/* Leave room for the Today pill, and skip dates half-hidden behind the project column. */}
                    {showWeekLabels && Math.abs(x(t) + 8 - x(today)) > 40 && x(t) >= scrollX - 2 ? new Date(t).getUTCDate() : ""}
                  </span>
                ))}
              </div>
              <span className="wtl-today-pill" style={{ left: x(today) }}>
                Today
              </span>
            </div>
          </div>

          {projects.map((p) => {
            const stages = milestones.filter((m) => m.data.project === p.id);
            const projectDates = [p.data.start, p.data.due, ...stages.map((m) => m.data.due)].filter((d): d is string => !!d).map(utc);
            const start = p.data.start ? utc(p.data.start) : projectDates.length ? Math.min(...projectDates) : null;
            const end = p.data.due ? utc(p.data.due) : projectDates.length ? Math.max(...projectDates) : null;
            const tasks = items.filter((i) => i.kind === "issue" && !i.archived && !i.deleted_at && i.data.project === p.id);
            const pct = progress(tasks);
            const color = p.data.color || "var(--purple)";
            const slots = laneSlots(stages, x, width);
            const lanesUsed = slots.some((s) => s.width && s.lane === 1) ? 2 : slots.some((s) => s.width) ? 1 : 0;
            const undated = stages.filter((m) => !m.data.due);
            const barLeft = start !== null ? x(start) : 0;
            const barWidth = start !== null && end !== null ? Math.max(20, x(end + DAY) - barLeft) : 0;
            const lead = items.find((i) => i.id === p.data.assignee)?.title;
            const dateRange = (p.data.start || p.data.due) && `${dateLabel(p.data.start) || "No start"} – ${dateLabel(p.data.due) || "No end"}`;
            const dated = stages.some((m) => m.data.due);
            const rowHeight = 56 + (dated ? 14 + lanesUsed * LANE : 0) + (undated.length ? 28 : 0);
            return (
              <div className="wtl-row" key={p.id} style={{ minHeight: rowHeight }}>
                <div className="wtl-side">
                  <button className="wtl-project" onContextMenu={menuFor(p)} onClick={() => onOpen(p)}>
                    <span className="wtl-project-icon" style={{ color }}>
                      <Icon name={p.data.icon || "projects"} size={14} />
                    </span>
                    <b>{p.title}</b>
                    {lead && <Avatar small name={lead} />}
                  </button>
                  <div className="wtl-side-meta">
                    <StatusPill status={p.data.status || "Planned"} />
                    <span>{tasks.length ? `${pct}% · ${tasks.filter(done).length}/${tasks.length} done` : "No tasks yet"}</span>
                  </div>
                  {dateRange && <span className="wtl-project-dates">{dateRange}</span>}
                </div>
                <div className="wtl-track" style={{ width }}>
                  <span className="wtl-past" style={{ width: x(today) }} />
                  {months.map((m, i) => i % 2 === 1 && <span key={m.t} className="wtl-band" style={{ left: m.left, width: m.width }} />)}
                  {weeks.map((t) => (
                    <span key={t} className="wtl-guide" style={{ left: x(t) }} />
                  ))}
                  {months.map((m, i) => i > 0 && <span key={m.t} className="wtl-month-line" style={{ left: m.left }} />)}
                  <span className="wtl-today-line" style={{ left: x(today) }} />
                  {start !== null && end !== null && (
                    <button
                      className="wtl-bar"
                      data-narrow={barWidth < 170}
                      style={{ left: barLeft, top: BAR_TOP, width: barWidth, ["--bar" as string]: color }}
                      onClick={() => onOpen(p)}
                      onContextMenu={menuFor(p)}
                      aria-label={`Open ${p.title}${dateRange ? `, ${dateRange}` : ""}`}
                      title={`${p.title}${dateRange ? `: ${dateRange}` : ""} · ${pct}% done`}
                    >
                      <span className="wtl-bar-fill" style={{ width: `${pct}%` }} />
                      <span className="wtl-bar-label">
                        <b>{p.title}</b>
                        {dateRange && <span>{dateRange}</span>}
                      </span>
                    </button>
                  )}
                  {start === null && !dated && (
                    <button className="wtl-nodates" style={{ left: x(today) + 14, top: BAR_TOP }} aria-label="Set dates" onClick={() => (onPreview ?? onOpen)(p)}>
                      <span className="wtl-label-long">No dates yet. Set a start and target</span>
                      <span className="wtl-label-short" aria-hidden>Set dates</span>
                    </button>
                  )}
                  {slots.map(({ m, left, lane, width: labelWidth }) => {
                    const status = milestoneProgress(m, items);
                    const overdue = !status.complete && m.data.due! < now;
                    const title = `${m.title} · ${dateLabel(m.data.due)} · ${status.completed}/${status.total} ${status.total === 1 ? "task" : "tasks"} done${status.complete ? " · Done" : overdue ? " · Overdue" : ""}`;
                    return (
                      <div key={m.id} className="wtl-milestone">
                        <button
                          className="wtl-marker"
                          style={{ left, top: MARK_TOP }}
                          onClick={() => onOpen(m)}
                          onContextMenu={(e) => milestoneMenu.show(m, e)}
                          title={title}
                          aria-label={title}
                        >
                          <MilestoneIcon percent={status.percent} complete={status.complete} overdue={overdue} size={13} />
                        </button>
                        {labelWidth > 0 && (
                          <button
                            className="wtl-milestone-label"
                            data-overdue={overdue}
                            data-done={status.complete}
                            style={{ left: left + 7, top: LABEL_TOP + lane * LANE, width: labelWidth }}
                            onClick={() => onOpen(m)}
                            onContextMenu={(e) => milestoneMenu.show(m, e)}
                            title={title}
                            tabIndex={-1}
                          >
                            <span>{m.title}</span>
                            <small>{dateLabel(m.data.due)}</small>
                          </button>
                        )}
                        {labelWidth > 0 && <span className="wtl-stem" style={{ left, top: MARK_TOP + 18, height: LABEL_TOP - MARK_TOP - 8 + lane * LANE }} />}
                      </div>
                    );
                  })}
                  {!!undated.length && (
                    <div className="wtl-undated" style={{ left: Math.max(8, x(today) + 14), top: rowHeight - 28 }}>
                      <span>No date:</span>
                      {undated.map((m) => (
                        <button key={m.id} onClick={() => onOpen(m)} onContextMenu={(e) => milestoneMenu.show(m, e)}>
                          {m.title}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {milestoneMenu.element}
    </div>
  );
}
