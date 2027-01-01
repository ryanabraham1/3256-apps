"use client";
import { useEffect, useId, useState, type ReactNode } from "react";
import { assignableMember, byBoardOrder, filterIssues, isBlocked, type WorkData, type WorkFilter, type WorkItem } from "@/lib/work";
import { Empty, IssueBoard, IssueList } from "./collections";
import { IssueFilterFields, type FilterKey } from "./filter-fields";
import { Icon, statusLabel } from "./icons";
import type { IssueActions } from "./issue-menu";
import { PropertyPicker } from "./property-picker";
import { SlidingPill } from "../sliding-pill";

/** An empty `sort` is the layout's own: the order cards were dragged into on the board, priority in the list. */
export type IssueView = { filter: WorkFilter; layout: "list" | "board"; group: string; sort: string };
export const DEFAULT_ISSUE_VIEW: IssueView = { filter: {}, layout: "list", group: "status", sort: "" };

/** "blocked" is the filter's own value (see filterIssues); the rest are statuses. */
const STATUS_FILTERS: [string, string][] = [["In progress", "In progress"], ["Todo", "To do"], ["blocked", "Blocked"], ["Backlog", "Backlog"], ["Done", "Done"]];
const statusCount = (rows: WorkItem[], value: string) =>
  value === "blocked" ? rows.filter(isBlocked).length
      : rows.filter((i) => (i.data.status || "Backlog").toLowerCase() === value.toLowerCase()).length;
const SORTS: Record<string, string> = { manual: "Manual", priority: "Priority", created: "Newest", due: "Due date", title: "Title" };
const GROUPS: Record<string, string> = { status: "Status", project: "Project", none: "None" };
const BULK_STATUSES = ["Backlog", "Todo", "In progress", "In review", "Done", "Canceled"];

/**
 * The task browser: status filters, search, filters, sort, grouping, list/board and bulk actions.
 * The Tasks pages and a project's Tasks tab both render this, so a change here shows up in both.
 */
export function IssueBrowser({
  items,
  scope,
  only,
  view,
  onView,
  actions,
  onCreate,
  hide = [],
  extraFilters,
  extraActive = 0,
  onClear,
  embedded = false,
  empty,
}: {
  items: WorkItem[];
  /** Filters this page always applies (a saved view, a project). The person's own filters go on top. */
  scope?: WorkFilter;
  /** A restriction filters can't express, such as "assigned to me" or "in this milestone". */
  only?: (issue: WorkItem) => boolean;
  view: IssueView;
  onView: (patch: Partial<IssueView>) => void;
  actions: IssueActions;
  onCreate: (preset: WorkData) => void;
  /** Filter fields that make no sense here, e.g. Project inside a project. */
  hide?: FilterKey[];
  extraFilters?: ReactNode;
  extraActive?: number;
  /** Runs with Clear, for state the caller owns (leaving a saved view, a milestone filter). */
  onClear?: () => void;
  /** Sits inside another page's padding instead of filling the workspace. */
  embedded?: boolean;
  /** What to say when there are no tasks at all (before filters). */
  empty?: { title: string; description: string };
}) {
  const [filterOpen, setFilterOpen] = useState(false);
  const [viewOpen, setViewOpen] = useState(false);
  const viewId = useId();
  const [selected, setSelected] = useState<string[]>([]);
  const readOnly = !!actions.disabled;
  const sort = view.sort || (view.layout === "board" ? "manual" : "priority");
  const filter: WorkFilter = { ...scope, ...view.filter };
  const within = (list: WorkItem[]) => (only ? list.filter(only) : list);
  const statusBase = within(filterIssues(items, { ...filter, status: undefined }));
  const issues = within(filterIssues(items, filter)).sort((a, b) =>
    sort === "manual"
      ? byBoardOrder(a, b)
      : sort === "priority"
        ? (a.data.priority || 5) - (b.data.priority || 5)
        : sort === "due"
          ? (a.data.due || "9999").localeCompare(b.data.due || "9999")
          : sort === "title"
            ? a.title.localeCompare(b.title)
            : b.created_at.localeCompare(a.created_at),
  );
  const activeCount = Object.entries(filter).filter(([k, v]) => v && k !== "query" && !hide.includes(k as FilterKey)).length + extraActive;
  const filtersActive = activeCount > 0 || !!filter.query;
  // Only what is on screen can be acted on, so a filter change never bulk-edits hidden tasks.
  const chosen = issues.filter((i) => selected.includes(i.id));
  const hasSelection = chosen.length > 0;
  useEffect(() => {
    if (!hasSelection) return;
    function clear(e: KeyboardEvent) {
      if (e.key === "Escape" && !document.querySelector("dialog[open], :popover-open, .work-context-menu")) setSelected([]);
    }
    window.addEventListener("keydown", clear);
    return () => window.removeEventListener("keydown", clear);
  }, [hasSelection]);

  function updateFilter(patch: WorkFilter) {
    onView({ filter: { ...view.filter, ...patch } });
    setSelected([]);
  }
  function clearFilters() {
    onView({ filter: {} });
    onClear?.();
    setSelected([]);
  }
  function bulk(change: { data?: WorkData; archived?: boolean; deleted?: boolean }) {
    actions.onBulk(chosen, change);
    setSelected([]);
  }
  // A new task starts inside whatever is being looked at: the filtered team and project, plus the group it was added to.
  const create = (preset: WorkData = {}) =>
    onCreate({ ...(filter.team ? { team: filter.team } : {}), ...(filter.project ? { project: filter.project } : {}), ...preset });
  const members = items.filter((i) => assignableMember(i));

  return (
    <div className="work-issue-browser" data-embedded={embedded}>
      <div className="work-status-tabs pill-nav" role="group" aria-label="Filter tasks by status">
        <SlidingPill className="raised-pill" />
        {[{ value: "", label: "All", count: statusBase.length }, ...STATUS_FILTERS.map(([value, label]) => ({ value, label, count: statusCount(statusBase, value) }))].map(({ value, label, count }) => (
          <button
            key={label}
            type="button"
            aria-pressed={(filter.status ?? "").toLowerCase() === value.toLowerCase()}
            onClick={() => updateFilter({ status: value })}
          >
            {label}
            <span>{count}</span>
          </button>
        ))}
      </div>
      <div className="work-toolbar work-issue-toolbar">
        <button
          className="work-control"
          data-active={filterOpen || activeCount > 0}
          aria-expanded={filterOpen}
          onClick={() => setFilterOpen((v) => !v)}
        >
          <Icon name="filter" size={15} />
          Filter
          <span className="work-filter-count">{activeCount || ""}</span>
        </button>
        <label className="work-search-field">
          <Icon name="search" size={15} />
          <input
            className="work-inline-search"
            aria-label="Search tasks"
            placeholder="Search tasks…"
            value={view.filter.query ?? ""}
            onChange={(e) => updateFilter({ query: e.target.value })}
          />
        </label>
        {filtersActive && (
          <button className="work-text-button" onClick={clearFilters}>
            Clear
          </button>
        )}
        <span className="work-toolbar-count">
          {issues.length} {issues.length === 1 ? "task" : "tasks"}
        </span>
        <button type="button" className="work-control work-view-options" aria-label="View options" data-active={viewOpen} aria-expanded={viewOpen} aria-controls={viewId} onClick={() => setViewOpen((open) => !open)}>
          <Icon name="settings" size={15} /> View
        </button>
        <div id={viewId} className="work-toolbar-right work-issue-view-controls" data-open={viewOpen}>
          <PropertyPicker label="Sort by" value={sort} onChange={(sort) => onView({ sort })} icon={<Icon name="filter" size={14} />} display={<>Sort: {SORTS[sort]}</>} options={Object.entries(SORTS).map(([value, label]) => ({ value, label }))} />
          {view.layout === "list" && (
            <PropertyPicker label="Group by" value={view.group} onChange={(group) => onView({ group })} display={<>Group: {GROUPS[view.group] ?? "Status"}</>} options={Object.entries(GROUPS).filter(([value]) => value !== "project" || !hide.includes("project")).map(([value, label]) => ({ value, label: value === "none" ? "No grouping" : label }))} />
          )}
          <div className="work-layout-toggle pill-nav">
            <SlidingPill className="raised-pill" />
            <button aria-label="List layout" aria-pressed={view.layout === "list"} onClick={() => onView({ layout: "list" })}>
              <Icon name="issues" size={16} />
            </button>
            <button aria-label="Board layout" aria-pressed={view.layout === "board"} onClick={() => onView({ layout: "board" })}>
              <Icon name="board" size={16} />
            </button>
          </div>
        </div>
      </div>
      {filterOpen && (
        <div className="work-filter-panel">
          <IssueFilterFields items={items} filter={filter} onChange={updateFilter} hide={hide} />
          {extraFilters}
          <button className="work-text-button" onClick={clearFilters}>
            Clear filters
          </button>
        </div>
      )}
      {hasSelection && (
        <div className="work-bulk">
          <b>{chosen.length} selected</b>
          <select
            className="work-control"
            aria-label="Bulk change status"
            value=""
            disabled={readOnly}
            onChange={(e) => bulk({ data: { status: e.target.value } })}
          >
            <option value="" disabled>
              Change status…
            </option>
            {BULK_STATUSES.map((s) => (
              <option key={s} value={s}>{statusLabel(s)}</option>
            ))}
          </select>
          <PropertyPicker
            label="Assignee"
            value=""
            display="Assign to…"
            disabled={readOnly}
            icon={<Icon name="member" size={15} />}
            onChange={(v) => bulk({ data: { assignee: v === "none" ? "" : v } })}
            options={[{ value: "none", label: "Unassigned" }, ...members.map((m) => ({ value: m.id, label: m.title }))]}
          />
          <button className="work-text-button" disabled={readOnly} onClick={() => bulk({ archived: true })}>
            Archive
          </button>
          <button className="work-text-button danger" disabled={readOnly} onClick={() => bulk({ deleted: true })}>
            Move to trash
          </button>
          <button className="work-text-button" onClick={() => setSelected([])}>
            Clear selection
          </button>
        </div>
      )}
      {!issues.length ? (
        <Empty
          title={filter.status === "blocked" && activeCount === 1 && !filter.query ? "Nothing is blocked" : filtersActive ? "No matching tasks" : empty?.title ?? "No tasks"}
          description={filter.status === "blocked" && activeCount === 1 && !filter.query ? "No one is stuck right now." : filtersActive ? "Try adjusting your filters or search." : empty?.description ?? "Create a task to get started."}
          // Full pages already have New task in their heading; only the embedded list needs its own.
          onCreate={readOnly || filtersActive || !embedded ? undefined : () => create()}
        />
      ) : view.layout === "board" ? (
        <IssueBoard rows={issues} items={items} showProject={!hide.includes("project")} ordered={sort === "manual"} issueActions={actions} onCreate={create} />
      ) : (
        <IssueList
          rows={issues}
          items={items}
          selected={selected}
          onSelect={(id) => setSelected((s) => (s.includes(id) ? s.filter((v) => v !== id) : [...s, id]))}
          onCreate={create}
          issueActions={actions}
          group={view.group}
          showProject={!hide.includes("project")}
        />
      )}
    </div>
  );
}
