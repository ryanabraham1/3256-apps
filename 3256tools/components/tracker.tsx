"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { addPart, autoMatchParts, cacheStl, deletePart, importSheet, saveSubsystems, setPartStatus, setPartsStatus, updatePart, updateParts } from "@/app/parts-actions";
import { count, pickAll, pickRows } from "@/lib/pick";
import { makeZip } from "@/lib/zip";
import { BEFORE_CUT, isLengthKind, isStockKind, KIND_LABEL, needed, PART_KINDS, takesStockOnMove, type FabPart, type PartKind } from "@/lib/parts";
import {
  isDone,
  isUrl,
  priorityLabel,
  PRIORITIES,
  readSheet,
  splitPeople,
  STATUS_LABEL,
  STATUS_TONE,
  STATUSES,
  SUGGEST,
  TRACKER_LABEL,
  type JobStatus,
  type Tracker,
} from "@/lib/tracker";
import { timeAgo } from "@/lib/format";
import { Sheet } from "./sheet";
import { Empty } from "./ui";
import { DeletePartSheet, DeletePartsSheet } from "./delete-part-sheet";
import { ErrorText, Field, SubmitButton, useChangedFields, useFabAction } from "./fab-ui";
import { FabablePill, PersonChip } from "./parts-ui";

/** The width of the tracker sheet's first column, the pick boxes. */
const PICK_W = 40;

type Stock = Record<string, { name: string; onHand: string; low: boolean; out: boolean }>;
type FabJob = FabPart;

/** A part's sheet column by the sheet's name. */
function col(j: FabPart, k: string): string {
  switch (k) {
    case "material":
      return j.material_text;
    case "length":
      return j.length_text;
    case "dri":
      return j.assignees.join(", ");
    default:
      return String((j as unknown as Record<string, unknown>)[k] ?? "");
  }
}
type StatusFilter = "open" | "all" | "missing" | "nostock" | JobStatus;

/**
 * Why an uncut stock part can't be cut from what we have: nothing in the
 * stock list matches it, or the stock it matches has none on the rack.
 * Parts already cut (In Progress with some cut, and on) or sent out don't need stock.
 */
function noStock(j: FabPart, stock: Stock): string | null {
  if (!isStockKind(j.kind) || !(BEFORE_CUT.includes(j.status) || (j.status === "in_progress" && j.cut_qty === 0))) return null;
  if (!j.material_id) return "No matching stock in the stock list";
  const s = stock[j.material_id];
  if (!s) return "No matching stock in the stock list";
  return s.out ? `None on the rack (${s.name})` : null;
}
const NO_SUBSYSTEM = "No subsystem";
const JUST_ADDED = "__just_added__";

/** The columns a laptop-width sheet keeps; the rest are in Edit or behind "All columns". */
const COMPACT_COLUMNS = ["pick", "status", "part", "pri", "bot", "sub", "qty", "mat", "dims", "len", "machine", "fabdri"];
/** 3D print has no stock columns, so it keeps Material and the designer instead. */
const COMPACT_PRINT_COLUMNS = ["pick", "status", "part", "pri", "bot", "sub", "qty", "mat", "designer"];

/** What a part still needs before someone can make it (form field → label). Finished parts need nothing. */
function missing(j: FabPart): { field: string; label: string }[] {
  if (isDone(j.status)) return [];
  const out: { field: string; label: string }[] = [];
  if (!j.quantity) out.push({ field: "quantity", label: "Qty" });
  if (!j.material_text.trim()) out.push({ field: "material", label: "Material" });
  // machine and drawing file are often left blank on the team sheet, so they're not required
  if (j.kind !== "print") {
    if (isStockKind(j.kind) && !j.stock_dims.trim()) out.push({ field: "stock_dims", label: "Stock dims" });
    if (isLengthKind(j.kind) && !j.length_text.trim()) out.push({ field: "length", label: "Length" });
  }
  return out;
}
const lacks = (j: FabPart, field: string) => missing(j).some((m) => m.field === field);

/** What an in-place edit of a form field looks like on the part, so it shows before the server answers. */
function optimistic(field: string, v: string): Partial<FabPart> {
  switch (field) {
    case "priority": {
      const n = v.replace("#", "") ? Number(v.replace("#", "")) : null;
      return n === null || (Number.isInteger(n) && n >= 0 && n <= 4) ? { priority: n } : {};
    }
    case "dri":
      return { assignees: splitPeople(v) };
    case "quantity":
    case "done_qty":
    case "spare_qty": {
      const n = Number(v);
      return v && Number.isFinite(n) ? { [field]: Math.max(0, Math.round(n)) } : {};
    }
    case "status":
      return { status: v as JobStatus, status_changed_at: new Date().toISOString() };
    case "material":
      return { material_text: v };
    case "length":
      return { length_text: v };
    default:
      return { [field]: v };
  }
}

/**
 * In-place edits: `save` shows the change at once and saves in the background
 * (nothing greys out or waits); a refused save puts the value back and the
 * cell shows why. `errors` / `notes` are keyed `id:field` / part id.
 */
type Saver = { save: (part: FabPart, field: string, value: string) => void; errors: Record<string, string>; notes: Record<string, string> };
const SaveContext = createContext<Saver | null>(null);
const omit = <T,>(o: Record<string, T>, k: string) => Object.fromEntries(Object.entries(o).filter(([x]) => x !== k));
const useSave = () => useContext(SaveContext)!;

const byOrder = (list: string[]) => (a: string, b: string) => {
  const i = list.findIndex((x) => x.toLowerCase() === a.toLowerCase());
  const j = list.findIndex((x) => x.toLowerCase() === b.toLowerCase());
  return (i < 0 ? 99 : i) - (j < 0 ? 99 : j) || a.localeCompare(b);
};

/** Distinct non-empty values, with the sheet's list first. */
function options(base: string[], jobs: FabJob[], key: string): string[] {
  const seen = new Map<string, string>();
  for (const v of [...base, ...jobs.map((j) => col(j, key).trim())]) if (v && !seen.has(v.toLowerCase())) seen.set(v.toLowerCase(), v);
  return [...seen.values()];
}

/**
 * Scrolling down over the sheet moves the page first, until the sheet sits right under the top bar,
 * and only then scrolls the rows, so the header row and pinned columns are always on screen (like a frozen sheet).
 */
function pageScrollsFirst(box: HTMLDivElement) {
  const onWheel = (e: WheelEvent) => {
    if (e.ctrlKey || e.deltaY <= 0 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    const bar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--app-header-height")) || 56;
    const gap = box.getBoundingClientRect().top - bar - 8;
    const room = document.documentElement.scrollHeight - window.innerHeight - window.scrollY;
    if (gap <= 1 || room <= 1) return;
    e.preventDefault();
    const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? window.innerHeight : 1);
    window.scrollBy(0, Math.min(dy, gap));
  };
  box.addEventListener("wheel", onWheel, { passive: false });
  return () => box.removeEventListener("wheel", onWheel);
}

function TrackerScroll({ children, className, sheetScroll = false, label, overflowLabel, controls }: {
  children: React.ReactNode;
  /** Shown on the same row as the scroll hint, at its right. */
  controls?: React.ReactNode;
  className: string;
  sheetScroll?: boolean;
  label: string;
  overflowLabel: string;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const hint = useId();
  const [hasOverflow, setHasOverflow] = useState(false);

  useEffect(() => {
    const box = scroll.current;
    if (!box) return;
    const measure = () => setHasOverflow(box.clientWidth > 0 && box.scrollWidth > box.clientWidth + 1);
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    if (box.firstElementChild) observer.observe(box.firstElementChild);
    measure();
    const detachWheel = sheetScroll ? pageScrollsFirst(box) : undefined;
    return () => {
      observer.disconnect();
      detachWheel?.();
    };
  }, [sheetScroll]);

  return (
    <>
      {controls ? (
        <div className="flex items-center justify-between gap-3 mb-1">
          {hasOverflow ? <p id={hint} className="text-xs text-[var(--muted)]"><span aria-hidden>↔ </span>{overflowLabel}</p> : <span />}
          {controls}
        </div>
      ) : (
        hasOverflow && <p id={hint} className="mb-1 text-xs text-[var(--muted)]"><span aria-hidden>↔ </span>{overflowLabel}</p>
      )}
      <div
        ref={scroll}
        className={className}
        role="region"
        aria-label={label}
        aria-describedby={hasOverflow ? hint : undefined}
        tabIndex={hasOverflow ? 0 : undefined}
      >
        {children}
      </div>
    </>
  );
}

const WIDE = "(min-width: 48rem)";
const subscribeWide = (onChange: () => void) => {
  const media = window.matchMedia(WIDE);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
};
/** Whether the screen fits the sheet (Tailwind's `md`); null in the server's HTML, which carries both layouts. */
const useWide = () => useSyncExternalStore<boolean | null>(subscribeWide, () => window.matchMedia(WIDE).matches, () => null);

export function TrackerTable({
  tracker,
  parts: serverJobs,
  stock,
  copies,
  person,
  members,
  subsystems: teamSubsystems,
  stls = {},
}: {
  tracker: Tracker;
  parts: FabPart[];
  stock: Stock;
  copies: Record<string, number>;
  person: string;
  /** Everyone who has joined the workspace. */
  members: string[];
  /** The team's subsystem list, in order. */
  subsystems: string[];
  /** 3D-print tracker: each part's saved STL. */
  stls?: Record<string, { id: string; name: string }>;
}) {
  const print = tracker === "print";
  // Only the layout this screen shows is built: the other one is as big again.
  const wide = useWide();
  const showCards = wide !== true;
  const showSheet = wide !== false;
  const destination = print ? "machining" : "print";
  const [status, setStatus] = useState<StatusFilter>("open");
  const [bot, setBot] = useState("");
  const [subsystem, setSubsystem] = useState("");
  const [editingSubsystems, setEditingSubsystems] = useState(false);
  const [machine, setMachine] = useState("");
  const [q, setQ] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const filtersId = useId();
  const toolsId = useId();
  // The sheet shows its main columns, stock material, size and length included, like the team sheet.
  // "All columns" brings back the full sheet.
  const [allColumns, setAllColumns] = useState(false);
  const compactSheet = !allColumns;
  const toolsButton = useRef<HTMLButtonElement>(null);
  // A click or tap outside the button and its panel closes "Import & more", like any menu.
  useEffect(() => {
    if (!toolsOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (toolsButton.current?.contains(target) || document.getElementById(toolsId)?.contains(target)) return;
      if ((target as Element).closest?.("[role=dialog]")) return;
      setToolsOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [toolsOpen, toolsId]);
  /** Escape closes "Import & more" and puts focus back on its button. */
  const closeToolsOnEscape = (e: React.KeyboardEvent) => {
    if (e.key !== "Escape" || !toolsOpen) return;
    e.stopPropagation();
    setToolsOpen(false);
    toolsButton.current?.focus();
  };
  const [edit, setEdit] = useState<FabJob | "new" | null>(null);
  const [deleting, setDeleting] = useState<FabJob | null>(null);
  const [moving, setMoving] = useState<FabJob | null>(null);
  const [moved, setMoved] = useState<{ name: string; to: Tracker | "cots" } | null>(null);
  const [importing, setImporting] = useState(false);
  // rows picked to change together (and, on 3D prints, for "Download selected"); the anchor is the last row clicked, for shift-click
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  // 3D prints: STLs saved since the page loaded
  const [gotStl, setGotStl] = useState<Record<string, { id: string; name: string }>>({});
  const stlOf = (id: string) => gotStl[id] ?? stls[id];

  // edits waiting on (or just back from) the server, laid over the server's rows
  const [over, setOver] = useState<Record<string, Partial<FabPart>>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const latest = useRef<Record<string, number>>({});
  // part id → the fields of saves that have finished, dropped once fresh rows arrive
  const settled = useRef(new Map<string, string[]>());
  const seq = useRef(0);
  // rows edited in place stay where they were (same group, order and filter) until the view changes
  const view = [status, bot, subsystem, machine, q].join("\u0000");
  const [stay, setStay] = useState<{ view: string; rows: Map<string, FabPart> }>({ view, rows: new Map() });
  const stayed = stay.view === view ? stay.rows : null;
  // parts added from a group's blank row: shown at the bottom of that group, in the order typed, until the view changes
  const [fresh, setFresh] = useState<{ view: string; ids: string[] }>({ view, ids: [] });
  const freshIds = useMemo(() => (fresh.view === view ? fresh.ids : []), [fresh, view]);
  const [adding, setAdding] = useState<{ key: number; name: string; group: string; id?: string }[]>([]);
  // a new part's placeholder goes once its real row is here
  const pending = useMemo(() => {
    const have = new Set(serverJobs.map((j) => j.id));
    return adding.filter((x) => !x.id || !have.has(x.id));
  }, [adding, serverJobs]);
  const [addErrors, setAddErrors] = useState<Record<string, string>>({});
  const [importText, setImportText] = useState<string | null>(null);
  // the subsystem the top add bar puts new parts into (the filter's, else the one picked, else the first group)
  const [addInto, setAddInto] = useState("");
  // what the top add bar fills in on each new part; kept between adds, like copying a row down in the sheet
  const [draft, setDraft] = useState({ quantity: "1", material: "", stock_dims: "", machine: "" });
  // parts added from the top bar, shown right under it (in the order typed) so you can finish filling them in
  const [justAdded, setJustAdded] = useState<string[]>([]);

  const jobs = useMemo(() => {
    if (!Object.keys(over).length) return serverJobs;
    return serverJobs.map((j) => (over[j.id] ? { ...j, ...over[j.id] } : j));
  }, [serverJobs, over]);

  // fresh server rows replace edits that have saved
  useEffect(() => {
    if (!settled.current.size) return;
    const done = [...settled.current];
    settled.current.clear();
    setOver((o) => done.reduce((next, [id, keys]) => drop(next, id, keys), o));
  }, [serverJobs]);

  function drop(o: Record<string, Partial<FabPart>>, id: string, keys: string[]) {
    if (!o[id]) return o;
    const rest = { ...o[id] };
    for (const k of keys) delete rest[k as keyof FabPart];
    return Object.keys(rest).length ? { ...o, [id]: rest } : omit(o, id);
  }

  const saver: Saver = {
    errors,
    notes,
    save(part, field, value) {
      const key = `${part.id}:${field}`;
      const n = ++seq.current;
      latest.current[key] = n;
      const patch = optimistic(field, value);
      const keys = Object.keys(patch);
      // an earlier save of this field that finished mustn't clear this one
      const was = settled.current.get(part.id);
      if (was) settled.current.set(part.id, was.filter((k) => !keys.includes(k)));
      setOver((o) => ({ ...o, [part.id]: { ...o[part.id], ...patch } }));
      setErrors((x) => omit(x, key));
      if (field === "status") setNotes((x) => omit(x, part.id));
      setStay((s) => {
        const rows = new Map(s.view === view ? s.rows : []);
        if (!rows.has(part.id)) rows.set(part.id, part);
        return { view, rows };
      });
      const fd = new FormData();
      fd.set("id", part.id);
      fd.set(field, value);
      if (field === "status") fd.set("by", person);
      (field === "status" ? setPartStatus : updatePart)(fd)
        .catch((e) => ({ ok: false as const, error: e instanceof Error ? e.message : "Couldn't save — check your connection" }))
        .then((r) => {
          if (latest.current[key] !== n) return; // a newer edit of this cell is on its way
          if (r.ok) {
            if (field === "status" && r.data) setNotes((x) => ({ ...x, [part.id]: r.data! }));
            settled.current.set(part.id, [...(settled.current.get(part.id) ?? []), ...keys]);
            return;
          }
          // refused: put it back
          setErrors((x) => ({ ...x, [key]: r.error }));
          setOver((o) => drop(o, part.id, keys));
        });
    },
  };

  /**
   * The bulk bar: one field, the same value, on every picked part. Shows at
   * once like a cell edit; the server changes them one at a time through the
   * same path as a single edit (so status changes take stock exactly as they
   * would one by one). Parts it refuses go back and say why.
   */
  async function saveMany(parts: FabPart[], field: string, value: string): Promise<{ error?: string; note?: string }> {
    if (!parts.length) return {};
    const n = ++seq.current;
    const patch = optimistic(field, value);
    const keys = Object.keys(patch);
    const ids = parts.map((p) => p.id);
    for (const id of ids) {
      latest.current[`${id}:${field}`] = n;
      const was = settled.current.get(id);
      if (was) settled.current.set(id, was.filter((k) => !keys.includes(k)));
    }
    setOver((o) => ids.reduce((next, id) => ({ ...next, [id]: { ...next[id], ...patch } }), o));
    setErrors((x) => Object.fromEntries(Object.entries(x).filter(([k]) => !ids.some((id) => k === `${id}:${field}`))));
    if (field === "status") setNotes((x) => Object.fromEntries(Object.entries(x).filter(([k]) => !ids.includes(k))));
    setStay((s) => {
      const rows = new Map(s.view === view ? s.rows : []);
      for (const p of parts) if (!rows.has(p.id)) rows.set(p.id, p);
      return { view, rows };
    });
    const fd = new FormData();
    fd.set("ids", ids.join(","));
    fd.set(field, value);
    if (field === "status") fd.set("by", person);
    const r = await (field === "status" ? setPartsStatus : updateParts)(fd).catch((e) => ({ ok: false as const, error: e instanceof Error ? e.message : "Couldn't save — check your connection" }));
    // a newer edit of these cells is on its way: leave them to it
    const mine = ids.filter((id) => latest.current[`${id}:${field}`] === n);
    if (!r.ok) {
      setOver((o) => mine.reduce((next, id) => drop(next, id, keys), o));
      return { error: r.error };
    }
    const { notes: said, failed } = r.data ?? { notes: {}, failed: {} };
    for (const id of mine) if (!failed[id]) settled.current.set(id, [...(settled.current.get(id) ?? []), ...keys]);
    const bad = mine.filter((id) => failed[id]);
    if (bad.length) {
      setOver((o) => bad.reduce((next, id) => drop(next, id, keys), o));
      setErrors((x) => ({ ...x, ...Object.fromEntries(bad.map((id) => [`${id}:${field}`, failed[id]])) }));
    }
    if (field === "status") setNotes((x) => ({ ...x, ...Object.fromEntries(mine.filter((id) => said[id]).map((id) => [id, said[id]])) }));
    const okCount = ids.length - Object.keys(failed).length;
    return {
      note: `Changed ${count(okCount, "part")}`,
      error: bad.length ? `${count(bad.length, "part")} didn't change: ${bad.slice(0, 3).map((id) => `${parts.find((p) => p.id === id)?.name}: ${failed[id]}`).join("; ")}${bad.length > 3 ? "…" : ""}` : undefined,
    };
  }

  /** Click a row's checkbox: flip it, or with shift held, the whole run from the last row clicked. */
  function pick(id: string, shift: boolean) {
    // read the anchor now: React runs the updater later, after the anchor has moved to this row
    const from = anchor.current;
    anchor.current = id;
    setPicked((p) => pickRows(p, shownIds, from, id, shift));
  }

  function forgetAddedPart(id: string) {
    setAdding((items) => items.filter((item) => item.id !== id));
    setJustAdded((ids) => ids.filter((addedId) => addedId !== id));
    setFresh((f) => ({ ...f, ids: f.ids.filter((addedId) => addedId !== id) }));
  }

  const machineKey = print ? "material" : "machine";
  const bots = useMemo(() => options([], jobs, "bot").sort(byOrder(SUGGEST.bot)), [jobs]);
  const subsystems = useMemo(() => options([], jobs, "subsystem").sort(byOrder(teamSubsystems)), [jobs, teamSubsystems]);
  const machines = useMemo(() => options([], jobs, machineKey).sort(byOrder(print ? SUGGEST.filament : SUGGEST.machine)), [jobs, machineKey, print]);

  // counts ignore the status filter so the chips say what each one would show
  const base = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return jobs.filter(
      (j) =>
        !!stayed?.has(j.id) ||
        freshIds.includes(j.id) ||
        ((!bot || j.bot.toLowerCase() === bot.toLowerCase()) &&
        (!subsystem || j.subsystem.toLowerCase() === subsystem.toLowerCase()) &&
        (!machine || col(j, machineKey).toLowerCase() === machine.toLowerCase()) &&
        (!needle || [j.name, j.notes, j.material_text, j.file, j.assignees.join(" "), j.designer, j.part_number].some((v) => v.toLowerCase().includes(needle)))),
    );
  }, [jobs, bot, subsystem, machine, machineKey, q, stayed, freshIds]);
  const need = (j: FabPart) => needed(j, j.design_id ? (copies[j.design_id] ?? 1) : 1);
  const lists = {
    bot: options(SUGGEST.bot, jobs, "bot"),
    // only the team list (a cell still shows its own value); edit it with "Subsystems"
    subsystem: teamSubsystems,
    material: options(print ? SUGGEST.filament : SUGGEST.material, jobs, "material"),
    stock_dims: options(SUGGEST.stock_dims, jobs, "stock_dims"),
    machine: options(SUGGEST.machine, jobs, "machine"),
    tapped: options(SUGGEST.tapped, jobs, "tapped"),
    people: [...new Set([...members, ...jobs.map((j) => j.designer), person].map((p) => p.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
  };

  const counts = useMemo(() => {
    const c = new Map<StatusFilter, number>([
      ["open", 0],
      ["all", base.length],
    ]);
    for (const j of base) {
      c.set(j.status, (c.get(j.status) ?? 0) + 1);
      if (missing(j).length) c.set("missing", (c.get("missing") ?? 0) + 1);
      if (!print && noStock(j, stock)) c.set("nostock", (c.get("nostock") ?? 0) + 1);
      if (!isDone(j.status)) c.set("open", c.get("open")! + 1);
    }
    return c;
  }, [base, stock, print]);

  const groups = useMemo(() => {
    // a row edited in place is placed by how it was before the edit
    const at = (j: FabJob) => stayed?.get(j.id) ?? j;
    const shown = base.filter((j) => !justAdded.includes(j.id) && (stayed?.has(j.id) || freshIds.includes(j.id) || (status === "all" ? true : status === "open" ? !isDone(j.status) : status === "missing" ? missing(j).length > 0 : status === "nostock" ? !!noStock(j, stock) : j.status === status)));
    const order = STATUSES[tracker];
    shown.sort((x, y) => {
      const fx = freshIds.indexOf(x.id);
      const fy = freshIds.indexOf(y.id);
      if (fx >= 0 || fy >= 0) return fx < 0 ? -1 : fy < 0 ? 1 : fx - fy;
      const a = at(x);
      const b = at(y);
      return (
        Number(isDone(a.status)) - Number(isDone(b.status)) ||
        (a.priority ?? 9) - (b.priority ?? 9) ||
        order.indexOf(a.status) - order.indexOf(b.status) ||
        a.bot.localeCompare(b.bot) ||
        a.name.localeCompare(b.name, undefined, { numeric: true })
      );
    });
    const map = new Map<string, FabJob[]>();
    for (const j of shown) {
      const k = at(j).subsystem.trim() || NO_SUBSYSTEM;
      map.set(k, [...(map.get(k) ?? []), j]);
    }
    // a subsystem filter with nothing in it yet still gets a row to add into
    if (subsystem && !map.size) map.set(subsystem, []);
    return [...map.entries()].sort(([a], [b]) => byOrder(teamSubsystems)(a, b));
  }, [base, status, tracker, stayed, freshIds, subsystem, justAdded, teamSubsystems, stock]);

  const addTo = subsystem || addInto || groups[0]?.[0] || teamSubsystems[0] || NO_SUBSYSTEM;
  const shownIds = groups.flatMap(([, rows]) => rows.map((j) => j.id));

  /** The sheet's columns, in its order. The pick boxes, Status and Part stay put while the rest scrolls. */
  const allCols: { key: string; label: React.ReactNode; w: number; pin?: number; render: (j: FabPart) => React.ReactNode }[] = [
    {
      key: "pick",
      label: (
        <span className="flex justify-center">
          <input
            type="checkbox"
            className="pick-box"
            checked={shownIds.length > 0 && shownIds.every((id) => picked.has(id))}
            onChange={(e) => {
              setPicked((p) => pickAll(p, shownIds, e.target.checked));
              anchor.current = null;
            }}
            aria-label="Pick every part shown"
            title="Pick every part shown. Shift-click a row's box to pick everything from the last one you clicked."
          />
        </span>
      ),
      w: PICK_W,
      pin: 0,
      render: (j) => (
        <span className="flex justify-center">
          <PickBox name={j.name} checked={picked.has(j.id)} onPick={(shift) => pick(j.id, shift)} />
        </span>
      ),
    },
    { key: "status", label: "Status", w: 150, pin: PICK_W, render: (j) => <StatusSelect job={j} need={need(j)} /> },
    {
      key: "part",
      label: "Part # / name",
      w: compactSheet ? 270 : 300,
      pin: PICK_W + 150,
      render: (j) => (
        <span className="flex items-center gap-1 min-w-0 px-1">
          <span className="flex flex-wrap items-center gap-x-1 min-w-0 flex-1">
            <span className="flex items-center gap-1 min-w-0">
              <Link prefetch={false} href={`/tracker/${j.id}`} className="font-medium hover:underline truncate" title={j.name}>
                {j.name}
              </Link>
              <button type="button" className="btn btn-ghost tracker-edit" onClick={() => setEdit(j)} aria-label={`Edit ${j.name}`}>
                Edit
              </button>
            </span>
            <NeedsPill job={j} />
            {j.cut_qty > 0 && isStockKind(j.kind) && j.cut_qty < need(j) && (
              <span className="chip shrink-0" title="Cut so far">
                {j.cut_qty}/{need(j)}
              </span>
            )}
          </span>
          {/* Their own space at the end of the cell, shown on row hover or keyboard focus, so they never cover the badges. */}
          <span className="tracker-row-actions">
            <button type="button" className="tracker-row-action" style={{ color: "var(--purple-dark)" }} aria-label={`Move ${j.name}`} title="Move" onClick={() => setMoving(j)}>
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12h14M13 6l6 6-6 6" /></svg>
            </button>
            <button type="button" className="tracker-row-action" style={{ color: "var(--bad)" }} aria-label={`Delete ${j.name}`} title="Delete" onClick={() => setDeleting(j)}>
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
            </button>
          </span>
        </span>
      ),
    },
    { key: "pri", label: "Priority", w: 72, render: (j) => <DropCell part={j} field="priority" value={j.priority === null ? "" : `#${j.priority}`} choices={PRIORITIES.map((p) => `#${p}`)} save={(v) => v.replace("#", "")} strict /> },
    { key: "bot", label: "Bot", w: 140, render: (j) => <DropCell part={j} field="bot" value={j.bot} choices={lists.bot} /> },
    { key: "sub", label: "Subsystem", w: 140, render: (j) => <DropCell part={j} field="subsystem" value={j.subsystem} choices={lists.subsystem} /> },
    { key: "qty", label: "Qty", w: 56, render: (j) => <Cell part={j} field="quantity" value={String(j.quantity)} numeric missing={lacks(j, "quantity")} /> },
    { key: "spare", label: "Spare", w: 60, render: (j) => <Cell part={j} field="spare_qty" value={j.spare_qty ? String(j.spare_qty) : ""} numeric /> },
    ...(print
      ? [
          { key: "mat", label: "Material", w: 170, render: (j: FabPart) => <DropCell part={j} field="material" value={j.material_text} choices={lists.material} missing={lacks(j, "material")} /> },
          { key: "infill", label: "Infill", w: 80, render: (j: FabPart) => <Cell part={j} field="infill" value={j.infill} /> },
        ]
      : [
          {
            key: "kind",
            label: "Kind",
            w: 120,
            render: (j: FabPart) => <DropCell part={j} field="kind" value={j.kind} choices={PART_KINDS.filter((k) => k !== "print")} labels={KIND_LABEL} strict required />,
          },
          {
            key: "mat",
            label: "Stock Material/Type",
            w: compactSheet ? 200 : 250,
            render: (j: FabPart) => (
              <span className="block">
                <DropCell part={j} field="material" value={j.material_text} choices={lists.material} missing={lacks(j, "material")} />
                <StockNote job={j} stock={stock} />
              </span>
            ),
          },
          { key: "dims", label: "Stock Dimensions", w: compactSheet ? 130 : 160, render: (j: FabPart) => <DropCell part={j} field="stock_dims" value={j.stock_dims} choices={lists.stock_dims} missing={lacks(j, "stock_dims")} /> },
          { key: "len", label: "Length", w: compactSheet ? 80 : 90, render: (j: FabPart) => <Cell part={j} field="length" value={j.length_text} missing={lacks(j, "length")} /> },
          {
            key: "fab",
            label: "Fab-able?",
            w: 120,
            render: (j: FabPart) => (j.kind === "plate" ? <FabablePill part={j} /> : null),
          },
          { key: "tap", label: "Tapped?", w: 100, render: (j: FabPart) => <DropCell part={j} field="tapped" value={j.tapped} choices={lists.tapped} /> },
          { key: "machine", label: "Machine", w: compactSheet ? 140 : 160, render: (j: FabPart) => <DropCell part={j} field="machine" value={j.machine} choices={lists.machine} /> },
        ]),
    { key: "designer", label: "Design DRI", w: 120, render: (j) => <PersonCell part={j} field="designer" value={j.designer} members={members} label="Design DRI" /> },
    ...(print
      ? []
      : [
          {
            key: "fabdri",
            label: "Fab DRI",
            w: 120,
            render: (j: FabPart) => <PersonCell part={j} field="dri" value={j.assignees.join(", ")} members={members} label="Fabrication DRI" />,
          },
        ]),
    {
      key: "file",
      label: print ? "STL File" : "Drawing/CAM File",
      w: 190,
      render: (j) => (
        <span className="flex items-center gap-1">
          <Cell part={j} field="file" value={j.file} />
          {isUrl(j.file) && (
            <a href={j.file} target="_blank" rel="noreferrer" className="text-xs shrink-0 px-1" style={{ color: "var(--purple)" }} aria-label="Open file link">
              ↗
            </a>
          )}
          {print && stlOf(j.id) && (
            <a href={`/api/parts/files/${stlOf(j.id)!.id}`} className="chip text-xs shrink-0" title={`Saved STL: ${stlOf(j.id)!.name}`} aria-label={`Download the STL for ${j.name}`}>
              STL ↓
            </a>
          )}
        </span>
      ),
    },
    { key: "notes", label: "Notes", w: 260, render: (j) => <Cell part={j} field="notes" value={j.notes} /> },
  ];
  // The columns left out of the compact sheet are all in the part editor.
  const cols = allColumns ? allCols : allCols.filter((c) => (print ? COMPACT_PRINT_COLUMNS : COMPACT_COLUMNS).includes(c.key));


  /** Add parts by name into a group: they show at once, saved in the background, with the group's bot and subsystem. */
  function addNames(group: string, rows: FabJob[], names: string[], extra: Record<string, string> = {}, place = group) {
    const fields = { tracker, subsystem: group === NO_SUBSYSTEM ? "" : group, bot: bot || rows.at(-1)?.bot || "", ...(print ? { kind: "print" } : {}), ...extra };
    setAddErrors((x) => omit(x, place));
    for (const name of names) {
      const key = ++seq.current;
      // drop placeholders whose real rows already came in
      setAdding((a) => [...a.filter((x) => !x.id || !serverJobs.some((j) => j.id === x.id)), { key, name, group: place }]);
      const fd = new FormData();
      for (const [k, v] of Object.entries({ ...fields, name })) fd.set(k, v);
      addPart(fd)
        .catch((e) => ({ ok: false as const, error: e instanceof Error ? e.message : "Couldn't save — check your connection" }))
        .then((r) => {
          if (!r.ok) {
            setAdding((a) => a.filter((x) => x.key !== key));
            setAddErrors((x) => ({ ...x, [place]: `Couldn't add ${name}: ${r.error}` }));
            return;
          }
          const id = r.data!;
          setAdding((a) => a.map((x) => (x.key === key ? { ...x, id } : x)));
          if (place === JUST_ADDED) setJustAdded((x) => [...x, id]);
          else setFresh((f) => ({ view, ids: [...(f.view === view ? f.ids : []), id] }));
        });
    }
  }

  /** A group on phones: its cards, then a blank row that adds to it. */
  function phoneRows(name: string, rows: FabJob[], addLabel: string, onAdd: (names: string[]) => void) {
    return (
      <ul className="md:hidden flex flex-col gap-2">
        {rows.map((j) => (
          <li key={j.id} className="card p-3">
            <JobCard
              job={j}
              print={print}
              stock={stock}
              need={need(j)}
              picked={picked.has(j.id)}
              onPick={(shift) => pick(j.id, shift)}
              onOpen={() => setEdit(j)}
              onMove={() => setMoving(j)}
              onDelete={() => setDeleting(j)}
            />
          </li>
        ))}
        {pending
          .filter((x) => x.group === name)
          .map((x) => (
            <li key={x.key} className="card p-3 text-sm">
              <span className="font-medium">{x.name}</span> <span style={{ color: "var(--muted)" }}>· adding…</span>
            </li>
          ))}
        <li className="card p-1">
          <QuickAdd className="cell cell-add" placeholder={addLabel} onAdd={onAdd} onSheet={setImportText} />
        </li>
        {addErrors[name] && <ErrorText error={addErrors[name]} />}
      </ul>
    );
  }

  /** A group on desktop: a divider row (when titled), its rows, then a blank row that adds to it. */
  function deskRows(name: string, title: string | null, rows: FabJob[], addLabel: string, onAdd: (names: string[]) => void) {
    return [
      title && (
        <tr key={`h-${name}`} className="group-row">
          <td colSpan={cols.length}>
            <span className="eyebrow inline-flex items-center gap-2 px-2" style={{ position: "sticky", left: 0, color: "var(--muted)" }}>
              {title} <span className="mono">{rows.length}</span>
            </span>
          </td>
        </tr>
      ),
      ...rows.map((j) => (
        <tr key={j.id} className="border-t" style={{ borderColor: "var(--line)", opacity: isDone(j.status) ? 0.6 : 1 }}>
          {cols.map((c) => (
            <td key={c.key} className={`px-1 py-1 ${c.pin !== undefined ? "pin" : ""}`} style={c.pin !== undefined ? { left: c.pin } : undefined}>
              {c.render(j)}
            </td>
          ))}
        </tr>
      )),
      ...pending
        .filter((x) => x.group === name)
        .map((x) => (
          <tr key={x.key} className="border-t" style={{ borderColor: "var(--line)" }}>
            <td className="pin px-1 py-1" style={{ left: 0 }} />
            <td className="pin px-1 py-1" style={{ left: PICK_W }} />
            <td className="pin px-1 py-1" style={{ left: PICK_W + 150 }}>
              <span className="block px-1 font-medium truncate">{x.name}</span>
            </td>
            <td colSpan={cols.length - 3} className="px-2 py-1 text-xs" style={{ color: "var(--muted)" }}>
              adding…
            </td>
          </tr>
        )),
      <tr key={`add-${name}`} className="border-t" style={{ borderColor: "var(--line)" }}>
        <td className="pin px-1 py-1" style={{ left: 0 }} />
        <td className="pin px-1 py-1" style={{ left: PICK_W }} />
        <td className="pin px-1 py-1" style={{ left: PICK_W + 150 }}>
          <QuickAdd className="cell cell-add" placeholder={addLabel} onAdd={onAdd} onSheet={setImportText} />
        </td>
        <td colSpan={cols.length - 3} className="px-2 py-1">
          {addErrors[name] && <ErrorText error={addErrors[name]} />}
        </td>
      </tr>,
    ];
  }

  /** The sheet on desktop: one table that scrolls inside itself, with the header row and the pick, Status and Part columns frozen. */
  function deskTable(body: React.ReactNode, scroll: boolean, controls?: React.ReactNode) {
    return (
      <div className="hidden md:block" data-tour="tracker-table">
        <TrackerScroll sheetScroll={scroll} className={`card overflow-auto ${scroll ? "sheet-scroll" : ""}`} label="Parts table" overflowLabel="Scroll sideways for more columns" controls={controls}>
          <table className="sheet-table text-sm" style={{ tableLayout: "fixed", width: "max-content", minWidth: "100%" }}>
            <colgroup>
              {cols.map((c) => (
                <col key={c.key} style={{ width: c.w }} />
              ))}
            </colgroup>
            <thead>
              <tr className="text-left eyebrow" style={{ color: "var(--muted)" }}>
                {cols.map((c) => (
                  <th key={c.key} className={`px-2 py-2 font-medium whitespace-nowrap ${c.pin !== undefined ? "pin" : ""}`} style={c.pin !== undefined ? { left: c.pin } : undefined}>
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>{body}</tbody>
          </table>
        </TrackerScroll>
      </div>
    );
  }

  const justRows = justAdded.map((id) => jobs.find((j) => j.id === id)).filter((j): j is FabJob => !!j);
  const addFromBar = (names: string[]) => {
    const extra = Object.fromEntries(Object.entries(draft).filter(([k, v]) => v.trim() && (!print || k === "quantity" || k === "material")));
    addNames(addTo, groups.find(([g]) => g === addTo)?.[1] ?? [], names, extra, JUST_ADDED);
  };

  const total = jobs.length;
  const done = jobs.filter((j) => isDone(j.status)).length;
  const pickedParts = jobs.filter((j) => picked.has(j.id));
  const filtered = bot || subsystem || machine || q;

  return (
    <SaveContext.Provider value={saver}>
      {/* the sheet's dropdown lists, for every editable cell (and the edit form) */}
      {Object.entries(lists).map(([k, opts]) => (
        <datalist key={k} id={`tr-${k}`}>
          {opts.map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
      ))}

      {/* progress + actions */}
      {/* One compact row on a computer so the parts table starts high on the page. */}
      <div className="card px-3 py-2.5 sm:px-4 mb-3 flex items-center gap-3 sm:gap-4">
        <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-4">
          <div className="flex items-baseline gap-x-2 flex-wrap sm:flex-nowrap sm:shrink-0">
            <span className="display text-xl sm:text-2xl whitespace-nowrap">
              {done} of {total}
            </span>
            <span className="text-xs sm:text-sm whitespace-nowrap" style={{ color: "var(--muted)" }}>
              parts finished{total ? ` · ${Math.round((done / total) * 100)}%` : ""}
            </span>
          </div>
          <div className="h-1.5 sm:h-2 sm:flex-1 rounded-full mt-1.5 sm:mt-0 overflow-hidden" style={{ background: "var(--neutral-soft)" }}>
            <div className="h-full rounded-full" style={{ width: `${total ? (done / total) * 100 : 0}%`, background: "var(--good)" }} />
          </div>
        </div>
        <button type="button" className="btn btn-primary text-sm shrink-0 whitespace-nowrap px-3 sm:px-5" onClick={() => setEdit("new")}>
          Add part <span aria-hidden>→</span>
        </button>
      </div>

      {moved && (
        <p className="mb-3 text-sm" role="status">
          Moved <strong>{moved.name}</strong> to{" "}
          {moved.to === "cots" ? (
            <Link className="underline" href="/tracker/bom">COTS</Link>
          ) : (
            <Link className="underline" href={moved.to === "print" ? "/tracker/print" : "/tracker"}>{TRACKER_LABEL[moved.to]}</Link>
          )}
          .
        </p>
      )}

      {/* status chips */}
      <div className="mb-3" data-tour="tracker-status">
        <TrackerScroll className="overflow-x-auto no-scrollbar" label="Tracker status filters" overflowLabel="Scroll sideways for more statuses">
          {/* Chips wrap onto more rows rather than hiding off the edge of a phone. */}
          <div className="flex flex-wrap gap-2">
            {(["open", "all", "missing", ...(print ? [] : ["nostock"]), ...STATUSES[tracker]] as StatusFilter[]).map((s) => {
              const n = counts.get(s) ?? 0;
              if (s !== "open" && s !== "all" && !n && status !== s) return null;
              return (
                <button key={s} type="button" className="tile tile-chip text-sm" data-selected={status === s} aria-pressed={status === s} onClick={() => setStatus(s)}>
                  {s === "open" ? "Still to make" : s === "all" ? "All" : s === "missing" ? "Needs info" : s === "nostock" ? "Out of stock" : STATUS_LABEL[s]}{" "}
                  <span className="font-semibold" style={{ color: s === "missing" ? "var(--warn)" : s === "nostock" ? "var(--bad)" : "var(--muted)" }}>{n}</span>
                </button>
              );
            })}
          </div>
        </TrackerScroll>
      </div>

      {status === "in_progress" && (() => {
        const going = base.filter((j) => j.status === "in_progress");
        const made = going.reduce((s, j) => s + Math.min(j.done_qty, need(j)), 0);
        const total = going.reduce((s, j) => s + need(j), 0);
        return total > 0 ? (
          <div className="card p-3 mb-3 flex items-center gap-3 text-sm">
            <span>
              <b className="mono">{made}</b> of <b className="mono">{total}</b> made across {going.length} part{going.length === 1 ? "" : "s"} in progress
            </span>
            <span className="flex-1 h-2 rounded-full overflow-hidden" style={{ background: "var(--paper)", minWidth: 80 }}>
              <span className="block h-full" style={{ width: `${(made / total) * 100}%`, background: "var(--purple)" }} />
            </span>
            <span className="mono" style={{ color: "var(--muted)" }}>
              {Math.round((made / total) * 100)}%
            </span>
          </div>
        ) : null;
      })()}

      <div className="flex flex-wrap items-center gap-2 mb-3" data-tour="tracker-filters">
        <input className="input flex-1 min-w-0 max-[419px]:basis-full sm:basis-52" placeholder="Search parts…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the tracker" />
        <button type="button" className="btn btn-ghost px-2 text-sm max-[419px]:flex-1 sm:hidden" aria-controls={filtersId} aria-expanded={filtersOpen} onClick={() => setFiltersOpen((open) => !open)}>
          Filters{bot || subsystem || machine ? ` (${[bot, subsystem, machine].filter(Boolean).length})` : ""}
        </button>
        {/* On a phone the open filters drop to their own row under the buttons. */}
        <div id={filtersId} className={`${filtersOpen ? "grid" : "hidden"} max-sm:order-last w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-none`}>
          <FilterSelect label="Bot" value={bot} onChange={setBot} options={bots} />
          <FilterSelect label="Subsystem" value={subsystem} onChange={setSubsystem} options={subsystems} />
          <FilterSelect label={print ? "Material" : "Machine"} value={machine} onChange={setMachine} options={machines} />
        </div>
        {/* Phones: this opens the add row and the sheet actions. Computers keep the add row out and open only the actions. */}
        <button
          ref={toolsButton}
          type="button"
          className="btn btn-ghost px-2 text-sm max-[419px]:flex-1 sm:px-3 gap-1.5"
          style={toolsOpen ? { background: "var(--purple-soft)", borderColor: "var(--purple)", color: "var(--purple-dark)" } : undefined}
          data-tour="tracker-tools"
          aria-controls={toolsId}
          aria-expanded={toolsOpen}
          onClick={() => setToolsOpen((open) => !open)}
          onKeyDown={closeToolsOnEscape}
        >
          Import &amp; more
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={`transition-transform ${toolsOpen ? "rotate-180" : ""}`}>
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
      </div>

      {/* Add parts like typing a row into the sheet. Phones open all of this from Tools; computers only the sheet actions. */}
      <div id={toolsId} className={`${toolsOpen ? "block" : "hidden"} sm:block card p-2 mb-4`} onKeyDown={closeToolsOnEscape}>
        {/* The STL actions on 3D print work on the picked parts, so they stay out on a computer. */}
        {/* Phones: two buttons to a row so every label stays on one line. */}
        <div className={`${toolsOpen || (print && total > 0) ? "flex max-sm:grid max-sm:grid-cols-2 max-sm:[&>*:last-child:nth-child(odd)]:col-span-2 max-sm:[&_button]:whitespace-nowrap" : "hidden"} flex-wrap gap-2 mb-2`} data-tour="tracker-actions">
          {!print && <AutoMatchButton />}
          {/* Nothing to save or download until there are parts. */}
          {print && total > 0 && (
            <StlTools
              parts={jobs.filter((j) => j.status !== "not_needed")}
              picked={pickedParts}
              stlOf={stlOf}
              need={need}
              onSaved={(id, f) => setGotStl((g) => ({ ...g, [id]: f }))}
              onClear={() => {
                setPicked(new Set());
                anchor.current = null;
              }}
            />
          )}
          {toolsOpen && (
            <>
              <button type="button" className="btn btn-ghost text-sm flex-1 sm:flex-none" aria-expanded={editingSubsystems} onClick={() => setEditingSubsystems((v) => !v)}>
                Subsystems
              </button>
              <button type="button" className="btn btn-ghost text-sm flex-1 sm:flex-none" onClick={() => setImporting(true)}>
                Import from sheet
              </button>
            </>
          )}
        </div>
        <div
          data-tour="tracker-add"
          className={`grid grid-cols-2 gap-2 sm:grid-cols-4 ${print ? "lg:grid-cols-[minmax(0,2fr)_5rem_repeat(2,minmax(0,1fr))]" : "lg:grid-cols-[minmax(0,2fr)_5rem_repeat(4,minmax(0,1fr))]"}`}
        >
          <QuickAdd className="input col-span-2 sm:col-span-3 lg:col-span-1" placeholder="+ Part name, or paste a list" onAdd={addFromBar} onSheet={setImportText} />
          <input
            className="input mono"
            type="number"
            min={0}
            inputMode="numeric"
            value={draft.quantity}
            onChange={(e) => setDraft((d) => ({ ...d, quantity: e.target.value }))}
            aria-label="Qty for new parts"
            title="Qty"
          />
          <BarSelect label="Material" value={draft.material} options={lists.material} onChange={(v) => setDraft((d) => ({ ...d, material: v }))} />
          {!print && (
            <>
              <BarSelect label="Stock dims" value={draft.stock_dims} options={lists.stock_dims} onChange={(v) => setDraft((d) => ({ ...d, stock_dims: v }))} />
              <BarSelect label="Machine" value={draft.machine} options={lists.machine} onChange={(v) => setDraft((d) => ({ ...d, machine: v }))} />
            </>
          )}
          <select className="input min-w-0" value={addTo} onChange={(e) => setAddInto(e.target.value)} aria-label="Subsystem for new parts">
            {[...new Set([...lists.subsystem, ...groups.map(([g]) => g)])].map((s) => (
              <option key={s} value={s}>
                {s === NO_SUBSYSTEM ? "No subsystem" : `Into ${s}`}
              </option>
            ))}
            {!lists.subsystem.includes(NO_SUBSYSTEM) && !groups.some(([g]) => g === NO_SUBSYSTEM) && <option value={NO_SUBSYSTEM}>No subsystem</option>}
          </select>
        </div>
        {addErrors[JUST_ADDED] && !justRows.length && <ErrorText error={addErrors[JUST_ADDED]} />}
      </div>
      {editingSubsystems && (
        <SubsystemEditor
          list={teamSubsystems}
          parts={jobs}
          onClose={() => setEditingSubsystems(false)}
          onRenamed={(from, to) => setSubsystem((s) => (s.toLowerCase() === from.toLowerCase() ? to : s))}
        />
      )}

      {(justRows.length > 0 || pending.some((x) => x.group === JUST_ADDED)) && (
        <section className="mb-6">
          <h2 className="eyebrow mb-2 flex items-center gap-2" style={{ color: "var(--purple)" }}>
            Just added <span className="mono">{justRows.length}</span>
            <span className="normal-case tracking-normal font-normal" style={{ color: "var(--muted)" }}>
              · fill in what&apos;s outlined
            </span>
            <button type="button" className="ml-auto btn btn-ghost text-xs py-1" onClick={() => setJustAdded([])}>
              Done, put them in the list
            </button>
          </h2>
          {showCards && phoneRows(JUST_ADDED, justRows, "+ Another part (same as the bar above)", addFromBar)}
          {showSheet && deskTable(deskRows(JUST_ADDED, null, justRows, "+ Another part (same as the bar above)", addFromBar), false)}
        </section>
      )}

      {total === 0 ? (
        <Empty>
          Nothing on the {print ? "3D printing" : "machining"} tracker yet. Copy the rows (with the header) out of the team sheet and{" "}
          <button type="button" className="underline" style={{ color: "var(--purple)" }} onClick={() => setImporting(true)}>
            import them from the sheet
          </button>
          , add parts one at a time, or{" "}
          <Link href="/tracker/designs" className="underline" style={{ color: "var(--purple)" }}>
            load them from Onshape
          </Link>
          .
        </Empty>
      ) : groups.length === 0 ? (
        <Empty>
          Nothing matches.{" "}
          {(filtered || status !== "all") && (
            <button
              type="button"
              className="underline"
              onClick={() => {
                setBot("");
                setSubsystem("");
                setMachine("");
                setQ("");
                setStatus("all");
              }}
            >
              Clear filters
            </button>
          )}
        </Empty>
      ) : (
        <>
          {showCards && <div className="md:hidden flex flex-col gap-4">
            {groups.map(([name, rows]) => (
              <section key={name}>
                <h2 className="eyebrow mb-2 flex items-center gap-2" style={{ color: "var(--muted)" }}>
                  {name} <span className="mono">{rows.length}</span>
                </h2>
                {phoneRows(name, rows, `+ Add a part to ${name}`, (names) => addNames(name, rows, names))}
              </section>
            ))}
          </div>}
          {showSheet && deskTable(
            groups.flatMap(([name, rows]) => deskRows(name, name, rows, `+ Add a part to ${name}`, (names) => addNames(name, rows, names))),
            true,
            <button type="button" className="tile tile-chip text-sm shrink-0" data-selected={allColumns} aria-pressed={allColumns} onClick={() => setAllColumns((v) => !v)}>
              All columns
            </button>,
          )}
        </>
      )}

      {pickedParts.length > 0 && (
        <BulkBar
          tracker={tracker}
          parts={pickedParts}
          hidden={pickedParts.filter((j) => !shownIds.includes(j.id) && !justAdded.includes(j.id)).length}
          lists={lists}
          onSave={(field, value) => saveMany(pickedParts, field, value)}
          onDelete={() => setBulkDeleting(true)}
          onClear={() => {
            setPicked(new Set());
            anchor.current = null;
          }}
        />
      )}
      {bulkDeleting && (
        <DeletePartsSheet
          parts={pickedParts}
          onClose={() => setBulkDeleting(false)}
          onDeleted={(ids) => {
            for (const id of ids) forgetAddedPart(id);
            setPicked((p) => new Set([...p].filter((id) => !ids.includes(id))));
            anchor.current = null;
          }}
        />
      )}

      <Sheet open={edit !== null} onClose={() => setEdit(null)} eyebrow={TRACKER_LABEL[tracker]} title={edit === "new" ? "Add part" : "Edit part"}>
        {edit !== null && (
          <JobForm
            key={edit === "new" ? "new" : edit.id}
            tracker={tracker}
            job={edit === "new" ? null : edit}
            stock={stock}
            person={person}
            defaults={{ bot, subsystem, designer: person }}
            onDone={() => setEdit(null)}
            onDeleted={forgetAddedPart}
          />
        )}
      </Sheet>
      {moving && (
        <MovePartSheet
          job={moving}
          destination={destination}
          person={person}
          onClose={() => setMoving(null)}
          onMoved={(to) => {
            forgetAddedPart(moving.id);
            setMoved({ name: moving.name, to });
            setMoving(null);
          }}
        />
      )}
      {deleting && (
        <DeletePartSheet
          part={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => forgetAddedPart(deleting.id)}
        />
      )}
      <Sheet
        open={importing || importText !== null}
        onClose={() => {
          setImporting(false);
          setImportText(null);
        }}
        eyebrow={TRACKER_LABEL[tracker]}
        title="Import from sheet"
      >
        {(importing || importText !== null) && (
          <ImportForm
            tracker={tracker}
            initial={importText ?? ""}
            onDone={() => {
              setImporting(false);
              setImportText(null);
            }}
          />
        )}
      </Sheet>
    </SaveContext.Provider>
  );
}

/** Re-match every part to the rack stock that fits it (parts with stock picked by hand are kept). */
function AutoMatchButton() {
  const [note, setNote] = useState<string | null>(null);
  const a = useFabAction(autoMatchParts, (r) => {
    if (!r) return;
    setNote(
      `${r.changed ? `Updated ${r.changed} ${r.changed === 1 ? "part" : "parts"}` : "Already up to date"} · ${r.matched}/${r.checked} matched${r.unmatched ? `, ${r.unmatched} have nothing on the rack that fits` : ""}${r.skipped ? ` · ${r.skipped} skipped (hand-picked or already cut)` : ""}`,
    );
  });
  return (
    <div className="flex flex-col gap-1 flex-1 sm:flex-none">
      <button
        type="button"
        className="btn btn-ghost text-sm"
        disabled={a.pending}
        title="Match every part to the stock on the rack. Parts whose stock you picked by hand are left alone."
        onClick={() => {
          setNote(null);
          a.call({});
        }}
      >
        {a.pending ? "Matching…" : "Auto-match stock"}
      </button>
      {note && (
        <span className="text-xs max-w-[260px]" role="status" style={{ color: "var(--muted)" }}>
          {note}
        </span>
      )}
      <ErrorText error={a.error} />
    </div>
  );
}

/**
 * The blank row under a group: type a part name and press Enter to add it,
 * then fill its other cells in place. Pasting a list of names adds each one;
 * pasting rows copied from the team sheet opens Import with them.
 */
/**
 * 3D prints: save every part's STL from Onshape (parts that already have one
 * are skipped, so Onshape is asked once per part, ever), and download the
 * picked parts' STLs as one zip, named with how many to print.
 */
function StlTools({
  parts,
  picked,
  stlOf,
  need,
  onSaved,
  onClear,
}: {
  parts: FabPart[];
  picked: FabPart[];
  stlOf: (id: string) => { id: string; name: string } | undefined;
  need: (j: FabPart) => number;
  onSaved: (id: string, f: { id: string; name: string }) => void;
  onClear: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const missing = parts.filter((j) => j.source && !stlOf(j.id));
  // saves made during a run, before the tracker's own state catches up
  const savedNow = useRef(new Map<string, { id: string; name: string }>());

  /** Save STLs for these parts, two at a time; stops on the first Onshape limit. */
  async function fetchAll(list: FabPart[], label: (done: number) => string): Promise<{ saved: number; failed: string[]; stopped: string | null }> {
    let saved = 0;
    const failed: string[] = [];
    let stopped: string | null = null;
    let done = 0;
    let next = 0;
    const worker = async () => {
      while (next < list.length && !stopped) {
        const j = list[next++];
        const fd = new FormData();
        fd.set("part_id", j.id);
        const r = await cacheStl(fd).catch((e) => ({ ok: false as const, error: e instanceof Error ? e.message : "Couldn't reach the server" }));
        if (r.ok) {
          const f = { id: r.data!.id, name: r.data!.name };
          savedNow.current.set(j.id, f);
          onSaved(j.id, f);
          saved++;
        }
        else if (/\(402\)|\(429\)|API keys|Connect your Onshape/.test(r.error)) stopped = r.error;
        else failed.push(`${j.name}: ${r.error}`);
        setBusy(label(++done));
      }
    };
    setBusy(label(0));
    await Promise.all([worker(), worker()]);
    return { saved, failed, stopped };
  }

  async function importAll() {
    setError(null);
    setNote(null);
    const list = missing;
    const { saved, failed, stopped } = await fetchAll(list, (n) => `Getting STLs ${n}/${list.length}…`);
    setBusy(null);
    setNote(`Saved ${saved} STL${saved === 1 ? "" : "s"}`);
    if (stopped) setError(`Saved ${saved}, then stopped: ${stopped}`);
    else if (failed.length) setError(`Saved ${saved}; ${failed.length} couldn't be fetched — ${failed.slice(0, 3).join("; ")}${failed.length > 3 ? "…" : ""}`);
  }

  async function downloadPicked() {
    setError(null);
    setNote(null);
    // anything picked without a saved STL gets one first (once)
    const fetchFirst = picked.filter((j) => !stlOf(j.id) && j.source);
    const res = fetchFirst.length ? await fetchAll(fetchFirst, (n) => `Getting STLs ${n}/${fetchFirst.length}…`) : { saved: 0, failed: [], stopped: null };
    if (res.stopped) {
      setBusy(null);
      setError(`Stopped: ${res.stopped}`);
      return;
    }
    const files: { name: string; data: Uint8Array }[] = [];
    const without: string[] = [];
    let n = 0;
    const ready = picked.map((j) => ({ j, f: stlOf(j.id) ?? savedNow.current.get(j.id) }));
    for (const { j, f } of ready) {
      setBusy(`Downloading ${++n}/${ready.length}…`);
      if (!f) {
        without.push(j.name);
        continue;
      }
      try {
        const r = await fetch(`/api/parts/files/${f.id}`);
        if (!r.ok) throw new Error(String(r.status));
        const count = need(j);
        files.push({ name: `${safeFile(j.name)}${count > 1 ? ` x${count}` : ""}.stl`, data: new Uint8Array(await r.arrayBuffer()) });
      } catch {
        without.push(j.name);
      }
    }
    setBusy(null);
    if (files.length) {
      const a = document.createElement("a");
      // one part: the STL itself; more: a zip
      a.href = URL.createObjectURL(files.length === 1 ? new Blob([files[0].data as BlobPart], { type: "model/stl" }) : new Blob([makeZip(files)], { type: "application/zip" }));
      a.download = files.length === 1 ? files[0].name : `stls-${files.length}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }
    if (without.length) setError(`No STL for ${without.length}: ${without.slice(0, 4).join(", ")}${without.length > 4 ? "…" : ""} — upload one on the part`);
    else setNote(`Downloaded ${files.length} STL${files.length === 1 ? "" : "s"}`);
  }

  return (
    <>
      <button
        type="button"
        className="btn btn-ghost text-sm flex-1 sm:flex-none"
        disabled={!!busy || !missing.length}
        onClick={importAll}
        title={missing.length ? `Save the STL of ${missing.length} part${missing.length === 1 ? "" : "s"} from Onshape. Parts that already have one aren't fetched again.` : "Every Onshape part has its STL saved"}
      >
        {busy?.startsWith("Getting") ? busy : missing.length ? `Get STLs from Onshape (${missing.length})` : "STLs all saved"}
      </button>
      <button type="button" className="btn btn-ghost text-sm flex-1 sm:flex-none" disabled={!!busy || !picked.length} onClick={downloadPicked}>
        {busy?.startsWith("Downloading") ? busy : `Download selected${picked.length ? ` (${picked.length})` : ""}`}
      </button>
      {picked.length > 0 && !busy && (
        <button type="button" className="text-sm underline" onClick={onClear}>
          clear
        </button>
      )}
      {(note || error) && (
        <span className="w-full text-sm" role="status" style={{ color: error ? "var(--bad)" : "var(--muted)" }}>
          {error ?? note}
        </span>
      )}
    </>
  );
}

const safeFile = (s: string) => s.replace(/[\\/:*?"<>|]+/g, "-").trim() || "part";

function QuickAdd({ className, placeholder, onAdd, onSheet }: { className: string; placeholder: string; onAdd: (names: string[]) => void; onSheet: (text: string) => void }) {
  const [v, setV] = useState("");
  return (
    <input
      className={className}
      placeholder={placeholder}
      aria-label="Add a part: type its name and press Enter"
      title="Type a name and press Enter. Paste a list of names to add them all."
      value={v}
      onChange={(e) => setV(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && v.trim()) {
          e.preventDefault();
          onAdd([v.trim()]);
          setV("");
        }
        if (e.key === "Escape") {
          setV("");
          e.currentTarget.blur();
        }
      }}
      onPaste={(e) => {
        const text = e.clipboardData.getData("text");
        if (!text.trim().includes("\n")) return;
        e.preventDefault();
        if (text.includes("\t")) return onSheet(text);
        const names = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        if (names.length) onAdd(names);
      }}
    />
  );
}

/**
 * A spreadsheet cell: reads like text, edits in place, saves when you leave
 * it (Enter saves, Esc puts it back).
 */
function Cell({ part, field, value, list, numeric, missing }: { part: FabPart; field: string; value: string; list?: string; numeric?: boolean; missing?: boolean }) {
  const { save, errors } = useSave();
  const error = errors[`${part.id}:${field}`];
  return (
    <input
      key={value}
      defaultValue={value}
      list={list}
      inputMode={numeric ? "numeric" : undefined}
      aria-label={`${field.replace("_", " ")} for ${part.name}`}
      className={`cell ${numeric ? "mono text-right" : ""}`}
      placeholder={missing ? "needed" : undefined}
      data-missing={missing}
      data-error={!!error}
      title={error ?? (value || undefined)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          e.currentTarget.value = value;
          e.currentTarget.blur();
        }
      }}
      onBlur={(e) => {
        const v = e.currentTarget.value.trim();
        if (v !== value.trim()) save(part, field, v);
      }}
    />
  );
}

/**
 * A searchable people dropdown: the workspace's members first, then type to
 * filter. Enter picks the highlighted one (or whatever was typed), Esc closes.
 */
function PersonCell({ part, field, value, members, label }: { part: FabPart; field: string; value: string; members: string[]; label: string }) {
  const { save, errors } = useSave();
  const error = errors[`${part.id}:${field}`];
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number; width: number } | null>(null);
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const needle = q.trim().toLowerCase();
  const shown = members.filter((m) => !needle || m.toLowerCase().includes(needle));
  const typed = q.trim() && !members.some((m) => m.toLowerCase() === needle) ? q.trim() : "";
  const opts = [...shown, ...(typed ? [typed] : [])];

  function open() {
    const r = btn.current!.getBoundingClientRect();
    setAt({ left: r.left, top: r.bottom + 4, width: Math.max(r.width, 220) });
    setQ("");
    setHi(Math.max(0, members.findIndex((m) => m.toLowerCase() === value.toLowerCase())));
  }
  function pick(v: string) {
    setAt(null);
    if (v !== value) save(part, field, v);
    btn.current?.focus();
  }

  useEffect(() => {
    if (!at) return;
    const close = (e: Event) => {
      if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setAt(null);
    };
    document.addEventListener("mousedown", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [at]);

  return (
    <>
      <button
        ref={btn}
        type="button"
        className="cell text-left"
        data-error={!!error}
        style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}
        title={error ?? (value || undefined)}
        aria-label={`${label} for ${part.name}`}
        aria-haspopup="listbox"
        aria-expanded={!!at}
        onClick={() => (at ? setAt(null) : open())}
      >
        {value && <PersonChip name={value} size={18} />}
        <span className="truncate">{value}</span>
      </button>
      {at &&
        createPortal(
          <div
            ref={pop}
            className="fade-in"
            style={{
              position: "fixed",
              left: Math.min(at.left, window.innerWidth - at.width - 8),
              top: at.top,
              width: at.width,
              zIndex: 60,
              background: "var(--surface)",
              border: "1px solid var(--line)",
              borderRadius: 10,
              boxShadow: "var(--shadow-md)",
              padding: 6,
            }}
          >
            <input
              autoFocus
              className="input text-sm"
              placeholder="Search people…"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setHi(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setHi((h) => Math.min(h + 1, opts.length - 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setHi((h) => Math.max(h - 1, 0));
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  if (opts[hi]) pick(opts[hi]);
                } else if (e.key === "Escape") {
                  setAt(null);
                  btn.current?.focus();
                }
              }}
            />
            <div role="listbox" className="mt-1 flex flex-col overflow-y-auto" style={{ maxHeight: 260 }}>
              {opts.map((m, i) => (
                <button
                  key={m}
                  type="button"
                  role="option"
                  aria-selected={m === value}
                  className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-left"
                  style={{ background: i === hi ? "var(--paper)" : undefined, fontWeight: m === value ? 600 : undefined }}
                  onMouseEnter={() => setHi(i)}
                  onClick={() => pick(m)}
                >
                  <PersonChip name={m} size={20} />
                  <span className="truncate">{m === typed ? `Use “${m}”` : m}</span>
                </button>
              ))}
              {!opts.length && (
                <span className="px-2 py-1.5 text-sm" style={{ color: "var(--muted)" }}>
                  No one joined matches
                </span>
              )}
              {value && (
                <button type="button" className="mt-1 px-2 py-1.5 text-sm text-left rounded-md" style={{ color: "var(--muted)", borderTop: "1px solid var(--line)" }} onClick={() => pick("")}>
                  Clear
                </button>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

/**
 * A dropdown cell like the sheet's: its list of choices, the current value
 * even when it's not on the list, and (unless `strict`) "Other…" to type one.
 */
const OTHER = "__other__";

/**
 * A row's dropdowns hold only their current choice until someone goes to use one (points at it,
 * presses it or tabs to it). All their choices, on every row, were over half the elements on the page. (Status keeps all of its: they set its width.)
 */
function useChoicesWhenUsed() {
  const [used, setUsed] = useState(false);
  const use = () => setUsed(true);
  return { used, watch: { onPointerEnter: use, onPointerDown: use, onFocus: use } };
}

function DropCell({
  part,
  field,
  value,
  choices,
  labels,
  strict,
  required,
  missing,
  save = (v) => v,
}: {
  part: FabPart;
  field: string;
  value: string;
  choices: string[];
  labels?: Record<string, string>;
  strict?: boolean;
  /** no blank choice */
  required?: boolean;
  /** needed before the part can be made */
  missing?: boolean;
  save?: (v: string) => string;
}) {
  const { save: saveField, errors } = useSave();
  const error = errors[`${part.id}:${field}`];
  const [typing, setTyping] = useState(false);
  const { used, watch } = useChoicesWhenUsed();
  const shown = value;
  const opts = !used ? [shown].filter(Boolean) : shown && !choices.some((c) => c.toLowerCase() === shown.toLowerCase()) ? [shown, ...choices] : choices;
  if (typing) {
    return (
      <input
        autoFocus
        defaultValue={value}
        className="cell"
        aria-label={`${field} for ${part.name}`}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") setTyping(false);
        }}
        onBlur={(e) => {
          const v = e.currentTarget.value.trim();
          setTyping(false);
          if (v !== value) saveField(part, field, save(v));
        }}
      />
    );
  }
  return (
    <select
      key={value}
      {...watch}
      defaultValue={shown}
      aria-label={`${field} for ${part.name}`}
      className="cell"
      data-empty={!shown}
      data-missing={missing}
      data-error={!!error}
      title={error ?? ((labels?.[shown] ?? shown) || undefined)}
      style={{ color: field === "priority" && shown === "#0" ? "var(--bad)" : undefined }}
      onChange={(e) => {
        const v = e.target.value;
        if (v === OTHER) {
          e.target.value = shown;
          setTyping(true);
          return;
        }
        saveField(part, field, save(v));
      }}
    >
      {(!required || !shown) && <option value="">{missing ? "needed" : "—"}</option>}
      {opts.map((o) => (
        <option key={o} value={o}>
          {labels?.[o] ?? o}
        </option>
      ))}
      {!strict && <option value={OTHER}>Other…</option>}
    </select>
  );
}

/** A pick on the add bar: blank until chosen, "Other…" to type one. */
function BarSelect({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (v: string) => void }) {
  const [typing, setTyping] = useState(false);
  if (typing)
    return (
      <input
        autoFocus
        className="input min-w-0"
        placeholder={label}
        defaultValue={value}
        aria-label={`${label} for new parts`}
        onBlur={(e) => {
          onChange(e.currentTarget.value.trim());
          setTyping(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
        }}
      />
    );
  const opts = value && !options.includes(value) ? [value, ...options] : options;
  return (
    <select
      className="input min-w-0"
      value={value}
      onChange={(e) => (e.target.value === OTHER ? setTyping(true) : onChange(e.target.value))}
      aria-label={`${label} for new parts`}
      style={{ color: value ? undefined : "var(--muted)" }}
    >
      <option value="">{label}</option>
      {opts.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
      <option value={OTHER}>Other…</option>
    </select>
  );
}

/**
 * The team's subsystem list: add, rename, reorder, remove. Renaming moves the
 * parts filed under the old name; removing only takes it off the list.
 */
function SubsystemEditor({
  list,
  parts,
  onClose,
  onRenamed,
}: {
  list: string[];
  parts: FabPart[];
  onClose: () => void;
  onRenamed: (from: string, to: string) => void;
}) {
  const seq = useRef(list.length);
  const row = (name: string, original = "") => ({ key: ++seq.current, name, original });
  const [rows, setRows] = useState(() => list.map((n, i) => ({ key: i, name: n, original: n })));
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const count = (name: string) => parts.filter((p) => p.subsystem.trim().toLowerCase() === name.trim().toLowerCase()).length;
  const listed = (name: string) => rows.some((r) => r.name.trim().toLowerCase() === name.trim().toLowerCase());
  const unlisted = options([], parts, "subsystem").filter((n) => !listed(n) && !rows.some((r) => r.original.toLowerCase() === n.toLowerCase()));

  function add(name: string) {
    const v = name.trim();
    if (!v || listed(v)) return;
    setRows((r) => [...r, row(v)]);
  }
  function move(i: number, by: number) {
    setRows((r) => {
      const j = i + by;
      if (j < 0 || j >= r.length) return r;
      const next = [...r];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  }
  async function save() {
    setError(null);
    setPending(true);
    const renames = rows.filter((r) => r.original && r.name.trim() && r.name.trim() !== r.original).map((r) => [r.original, r.name.trim()] as [string, string]);
    const res = await saveSubsystems(
      rows.map((r) => r.name),
      renames,
    ).catch((e) => ({ ok: false as const, error: e instanceof Error ? e.message : "Couldn't save — check your connection" }));
    setPending(false);
    if (!res.ok) return setError(res.error);
    for (const [from, to] of renames) onRenamed(from, to);
    onClose();
  }

  return (
    <div className="card p-4 mb-4">
      <div className="flex items-baseline gap-2 mb-1">
        <h2 className="font-semibold">Subsystems</h2>
        <button type="button" className="ml-auto text-sm hover:underline" style={{ color: "var(--muted)" }} onClick={onClose}>
          Cancel
        </button>
      </div>
      <p className="text-sm mb-3" style={{ color: "var(--muted)" }}>
        The list every Subsystem dropdown offers, in this order. Onshape assemblies add their own name when imported. Renaming moves the parts filed under the old name; removing one leaves its parts as they are.
      </p>
      <ul className="flex flex-col gap-1.5 mb-3">
        {rows.map((r, i) => {
          const n = r.original ? count(r.original) : 0;
          return (
            <li key={r.key} className="flex items-center gap-1.5">
              <input
                className="input flex-1 min-w-0"
                value={r.name}
                aria-label={`Subsystem ${i + 1}`}
                onChange={(e) => setRows((rs) => rs.map((x) => (x.key === r.key ? { ...x, name: e.target.value } : x)))}
              />
              <span className="mono text-xs w-16 text-right shrink-0" style={{ color: "var(--muted)" }} title="Parts on this tracker">
                {n ? `${n} part${n === 1 ? "" : "s"}` : ""}
              </span>
              <button type="button" className="btn btn-ghost text-xs px-2 py-1" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${r.name} up`}>
                ↑
              </button>
              <button type="button" className="btn btn-ghost text-xs px-2 py-1" disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${r.name} down`}>
                ↓
              </button>
              <button
                type="button"
                className="btn btn-ghost text-xs px-2 py-1"
                style={{ color: "var(--bad)" }}
                onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                aria-label={`Remove ${r.name}`}
              >
                Remove
              </button>
            </li>
          );
        })}
      </ul>
      <form
        className="flex gap-2 mb-3"
        onSubmit={(e) => {
          e.preventDefault();
          add(draft);
          setDraft("");
        }}
      >
        <input className="input flex-1 min-w-0" placeholder="+ New subsystem, then Enter" value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="New subsystem" />
        <button type="submit" className="btn btn-ghost text-sm" disabled={!draft.trim() || listed(draft)}>
          Add
        </button>
      </form>
      {unlisted.length > 0 && (
        <p className="text-sm mb-3 flex flex-wrap items-center gap-1.5" style={{ color: "var(--muted)" }}>
          Parts also use:
          {unlisted.map((n) => (
            <button key={n} type="button" className="chip hover:underline" onClick={() => add(n)} title={`Add ${n} to the list`}>
              + {n} <span className="mono">{count(n)}</span>
            </button>
          ))}
        </p>
      )}
      <div className="flex items-center gap-3">
        <button type="button" className="btn btn-primary text-sm" disabled={pending} onClick={save}>
          {pending ? "Saving…" : "Save list"}
        </button>
        <ErrorText error={error} />
      </div>
    </div>
  );
}

function FilterSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: string[] }) {
  return (
    <select className="input sm:w-auto sm:max-w-64" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} style={{ color: value ? undefined : "var(--muted)" }}>
      <option value="">All {label.toLowerCase()}s</option>
      {options.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
    </select>
  );
}

/**
 * Status as a pill you can change in place. Moving a stock part to Needs
 * Deburring / Finished takes its uncut stock off the rack; the note says what.
 */
/**
 * How many of an in-progress part are made: drag the slider. The count shows
 * as you drag and saves when you let go.
 */
function ProgressSlider({ job, need }: { job: FabJob; need: number }) {
  const { save, errors } = useSave();
  const error = errors[`${job.id}:done_qty`];
  const max = Math.max(1, need);
  const [drag, setDrag] = useState<number | null>(null);
  const v = Math.min(max, drag ?? job.done_qty);
  const commit = () => {
    if (drag !== null && drag !== job.done_qty) save(job, "done_qty", String(drag));
    setDrag(null);
  };
  return (
    <span className="flex items-center gap-1.5 text-xs" title={error ?? `${v} of ${need} made`}>
      <input
        type="range"
        min={0}
        max={max}
        step={1}
        value={v}
        onChange={(e) => setDrag(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
        className="w-20"
        style={{ accentColor: "var(--purple)" }}
        aria-label={`How many of ${job.name} are made`}
      />
      <span className="mono shrink-0" style={{ color: error ? "var(--bad)" : v >= need ? "var(--good)" : "var(--muted)" }}>
        {v}/{need}
      </span>
    </span>
  );
}

function StatusSelect({ job, need }: { job: FabJob; need: number }) {
  const { save, errors, notes } = useSave();
  const error = errors[`${job.id}:status`];
  const note = notes[job.id];
  const tone = STATUS_TONE[job.status];
  const list = STATUSES[job.kind === "print" ? "print" : "machining"];
  const opts = list.includes(job.status) ? list : [job.status, ...list];
  return (
    <span className="inline-flex flex-col gap-0.5">
      <select
        className={`pill pill-${tone} cursor-pointer`}
        style={{ appearance: "auto", border: 0 }}
        value={job.status}
        onChange={(e) => save(job, "status", e.target.value)}
        aria-label={`Status of ${job.name}`}
        title={`Since ${timeAgo(job.status_changed_at)}`}
      >
        {opts.map((s) => (
          <option key={s} value={s}>
            {STATUS_LABEL[s]}
          </option>
        ))}
      </select>
      {job.status === "in_progress" && <ProgressSlider job={job} need={need} />}
      {error && (
        <span className="text-xs" style={{ color: "var(--bad)" }}>
          {error}
        </span>
      )}
      {note && (
        <span className="text-xs max-w-[200px]" style={{ color: /^Took/.test(note) ? "var(--good)" : "var(--warn)" }} role="status">
          {note}
        </span>
      )}
    </span>
  );
}

/** "Needs 3" on a part that can't be made yet; hover says what. */
function NeedsPill({ job }: { job: FabJob }) {
  const m = missing(job);
  if (!m.length) return null;
  return (
    <span className="pill pill-warn shrink-0 text-xs" title={`Still needs: ${m.map((x) => x.label).join(", ")}`}>
      Needs {m.length}
    </span>
  );
}

function JobCard({
  job: j,
  print,
  stock,
  need,
  picked,
  onPick,
  onOpen,
  onMove,
  onDelete,
}: {
  job: FabJob;
  print: boolean;
  stock: Stock;
  need: number;
  picked: boolean;
  onPick: (shift: boolean) => void;
  onOpen: () => void;
  onMove: () => void;
  onDelete: () => void;
}) {
  const details = print
    ? [j.material_text, j.infill && `${j.infill} infill`, j.designer && `Design ${j.designer}`]
    : [
        KIND_LABEL[j.kind],
        j.material_text,
        j.stock_dims,
        j.length_text && `L ${j.length_text}`,
        j.tapped && `tap: ${j.tapped}`,
        j.machine,
        j.designer && `Design ${j.designer}`,
        j.assignees.length > 0 && `Fab ${j.assignees.join(", ")}`,
      ];
  return (
    <div className="tracker-job-card flex flex-col gap-2" style={{ opacity: isDone(j.status) ? 0.65 : 1 }}>
      <div className="flex items-start gap-2">
        <div className="flex items-center justify-between gap-2 max-sm:w-full">
          <label className="tracker-pick pt-0.5">
            <PickBox name={j.name} checked={picked} onPick={onPick} />
          </label>
          <button type="button" className="btn btn-ghost" aria-label={`Edit ${j.name}`} onClick={onOpen}>
            Edit
          </button>
        </div>
        <button type="button" className="min-w-0 flex-1 text-left" onClick={onOpen}>
          <span className="font-medium break-words">
            {j.priority !== null && (
              <span className="mono mr-1.5" style={{ color: j.priority === 0 ? "var(--bad)" : "var(--muted)" }}>
                {priorityLabel(j.priority)}
              </span>
            )}
            {j.name}
          </span>
          <span className="block text-xs mt-0.5" style={{ color: "var(--muted)" }}>
            {j.bot || "No bot"} · {j.quantity}
            {j.spare_qty > 0 && ` + ${j.spare_qty} spare`}
            {j.cut_qty > 0 && isStockKind(j.kind) && j.cut_qty < need && ` · cut ${j.cut_qty}/${need}`}
          </span>
        </button>
        <StatusSelect job={j} need={need} />
      </div>
      <button type="button" className="flex flex-wrap gap-1.5 text-left" onClick={onOpen}>
        {details.filter(Boolean).map((d, i) => (
          <span key={i} className="chip">
            {d}
          </span>
        ))}
      </button>
      {!print && j.kind === "plate" && (
        <span>
          <FabablePill part={j} />
        </span>
      )}
      {!print && <StockNote job={j} stock={stock} />}
      {missing(j).length > 0 && (
        <button type="button" className="tracker-needs text-xs text-left font-medium" style={{ color: "var(--warn)" }} onClick={onOpen}>
          Still needs: {missing(j).map((x) => x.label).join(", ")} →
        </button>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs min-w-0">
        <FileCell file={j.file} />
        <Link prefetch={false} href={`/tracker/${j.id}`} className="ml-auto underline shrink-0" style={{ color: "var(--purple)" }}>
          Files &amp; checks →
        </Link>
        <span className="flex gap-1.5 shrink-0">
          <button type="button" className="btn btn-ghost text-xs px-3" aria-label={`Move ${j.name}`} onClick={onMove}>
            Move
          </button>
          <button type="button" className="btn btn-ghost text-xs px-3" style={{ color: "var(--bad)" }} aria-label={`Delete ${j.name}`} onClick={onDelete}>
            Delete
          </button>
        </span>
      </div>
      {j.notes && (
        <p className="text-xs" style={{ color: "var(--muted)" }}>
          {j.notes}
        </p>
      )}
    </div>
  );
}

/** A row's pick box. Shift-click picks the run from the last box clicked (React fires a checkbox's change on its click, so the click's keys come with it). */
function PickBox({ name, checked, onPick }: { name: string; checked: boolean; onPick: (shift: boolean) => void }) {
  return (
    <input
      type="checkbox"
      className="shrink-0 pick-box"
      checked={checked}
      onChange={(e) => onPick("shiftKey" in e.nativeEvent && (e.nativeEvent as MouseEvent).shiftKey)}
      aria-label={`Pick ${name}`}
    />
  );
}

const CLEAR = "__clear__";

/**
 * What to do with the picked parts: set one field on all of them (status,
 * priority, bot, subsystem, machine or material, Fab DRI), or delete them.
 * A status that takes uncut stock off the rack asks first.
 */
function BulkBar({
  tracker,
  parts,
  hidden,
  lists,
  onSave,
  onDelete,
  onClear,
}: {
  tracker: Tracker;
  parts: FabPart[];
  /** picked parts the filters hide */
  hidden: number;
  lists: Record<"bot" | "subsystem" | "material" | "machine" | "people", string[]>;
  onSave: (field: string, value: string) => Promise<{ error?: string; note?: string }>;
  onDelete: () => void;
  onClear: () => void;
}) {
  const print = tracker === "print";
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ error?: string; note?: string }>({});
  const [confirm, setConfirm] = useState<JobStatus | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const actionsId = useId();
  const stockParts = confirm ? parts.filter((j) => takesStockOnMove(j, confirm)) : [];

  async function set(field: string, value: string) {
    setConfirm(null);
    setBusy(true);
    setSaid({});
    setSaid(await onSave(field, value === CLEAR ? "" : value));
    setBusy(false);
  }

  function status(v: string) {
    const to = v as JobStatus;
    if (parts.some((j) => takesStockOnMove(j, to))) setConfirm(to);
    else set("status", to);
  }

  const pickers: { field: string; label: string; options: { value: string; label: string }[]; onPick?: (v: string) => void }[] = [
    { field: "status", label: "Status", options: STATUSES[tracker].map((s) => ({ value: s, label: STATUS_LABEL[s] })), onPick: status },
    { field: "priority", label: "Priority", options: [...PRIORITIES.map((p) => ({ value: String(p), label: `#${p}` })), { value: CLEAR, label: "No priority" }] },
    { field: "subsystem", label: "Subsystem", options: [...lists.subsystem.map((v) => ({ value: v, label: v })), { value: CLEAR, label: "No subsystem" }] },
    { field: "bot", label: "Bot", options: [...lists.bot.map((v) => ({ value: v, label: v })), { value: CLEAR, label: "No bot" }] },
    print
      ? { field: "material", label: "Material", options: lists.material.map((v) => ({ value: v, label: v })) }
      : { field: "machine", label: "Machine", options: [...lists.machine.map((v) => ({ value: v, label: v })), { value: CLEAR, label: "No machine" }] },
    ...(print ? [] : [{ field: "dri", label: "Fab DRI", options: [...lists.people.map((v) => ({ value: v, label: v })), { value: CLEAR, label: "Nobody" }] }]),
  ];

  return (
    <div className="bulk-bar card p-2 sm:p-3 mt-3 flex flex-col gap-2 text-sm" role="region" aria-label="Change the picked parts" style={{ background: "var(--purple-soft)" }}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">
          {count(parts.length, "part")} picked
          {hidden > 0 && (
            <span className="font-normal" style={{ color: "var(--muted)" }}>
              {" "}
              ({hidden} hidden by filters)
            </span>
          )}
        </span>
        <button type="button" className="btn btn-ghost px-2 text-sm sm:hidden" aria-controls={actionsId} aria-expanded={actionsOpen} onClick={() => setActionsOpen((open) => !open)}>
          Actions
        </button>
        <div id={actionsId} className={`${actionsOpen ? "flex" : "hidden"} order-last w-full max-h-[32dvh] flex-wrap items-center gap-2 overflow-y-auto sm:contents`}>
          {pickers.map((p) => (
            <select
              key={p.field}
              className="input py-1 text-sm w-auto max-w-[11rem]"
              value=""
              disabled={busy}
              onChange={(e) => e.target.value && (p.onPick ?? ((v: string) => set(p.field, v)))(e.target.value)}
              aria-label={`Set ${p.label} on the picked parts`}
            >
              <option value="">{p.label}…</option>
              {p.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          ))}
          <button type="button" className="btn btn-danger text-sm" disabled={busy} onClick={onDelete}>
            Delete…
          </button>
        </div>
        <button type="button" className="min-h-11 px-2 text-sm underline ml-auto" onClick={onClear}>
          Clear
        </button>
      </div>
      {confirm && (
        <div className="flex flex-wrap items-center gap-2" role="alert">
          <span>
            Moving {count(parts.length, "part")} to <b>{STATUS_LABEL[confirm]}</b> takes the uncut stock for {count(stockParts.length, "part")} off the rack, the same as moving each one.
          </span>
          <button type="button" className="btn btn-primary text-sm" onClick={() => set("status", confirm)}>
            Move them
          </button>
          <button type="button" className="text-sm underline" onClick={() => setConfirm(null)}>
            cancel
          </button>
        </div>
      )}
      {busy && <span style={{ color: "var(--muted)" }}>Saving…</span>}
      {!busy && said.note && !said.error && (
        <span role="status" style={{ color: "var(--muted)" }}>
          {said.note}
        </span>
      )}
      <ErrorText error={said.error ?? null} />
    </div>
  );
}

function StockNote({ job, stock }: { job: FabJob; stock: Stock }) {
  const s = job.material_id ? stock[job.material_id] : undefined;
  const short = noStock(job, stock);
  if (!s)
    return short ? (
      <span className="block text-xs mt-0.5" style={{ color: "var(--bad)" }}>
        No matching stock
      </span>
    ) : null;
  return (
    <a href={`/stock/${job.material_id}`} className="block text-xs mt-0.5 underline" style={{ color: short ? "var(--bad)" : s.low ? "var(--warn)" : "var(--good)" }} onClick={(e) => e.stopPropagation()}>
      {s.onHand}
    </a>
  );
}

function FileCell({ file }: { file: string }) {
  if (!file.trim()) return null;
  if (isUrl(file)) {
    const host = file.includes("drive.google") ? "Drive" : file.includes("onshape") ? "Onshape" : "Link";
    return (
      <a href={file} target="_blank" rel="noreferrer" className="chip underline">
        {host} ↗
      </a>
    );
  }
  return (
    <span className="mono text-xs break-all" style={{ color: "var(--muted)" }} title={file}>
      {file}
    </span>
  );
}

function TextField({ name, label, value, list, placeholder, autoFocus }: { name: string; label: string; value: string; list?: string; placeholder?: string; autoFocus?: boolean }) {
  return (
    <Field label={label}>
      <input name={name} className="input" defaultValue={value} list={list} placeholder={placeholder} autoComplete="off" data-autofocus={autoFocus || undefined} />
    </Field>
  );
}

/** Move a part to the other tracker, or to the COTS BOM when it turns out we buy it. */
function MovePartSheet({
  job,
  destination,
  person,
  onClose,
  onMoved,
}: {
  job: FabJob;
  destination: Tracker;
  person: string;
  onClose: () => void;
  onMoved: (to: Tracker | "cots") => void;
}) {
  const [to, setTo] = useState<Tracker | "cots">(destination);
  const machining = to === "machining";
  const move = useFabAction(
    (fd) => updatePart(fd).catch(() => ({ ok: false, error: "Couldn't move the part. Check your connection and try again." })),
    () => onMoved(to),
  );
  const cancel = () => {
    if (!move.pending) onClose();
  };
  const where = to === "cots" ? "COTS BOM" : `${TRACKER_LABEL[to]} tracker`;
  return (
    <Sheet open onClose={cancel} title={`Move ${job.name}`}>
      <form className="flex flex-col gap-3" onSubmit={move.submit}>
        <input type="hidden" name="id" value={job.id} />
        <input type="hidden" name="by" value={person} />
        <div className="flex gap-2" role="radiogroup" aria-label="Move to">
          {([destination, "cots"] as const).map((d) => (
            <button key={d} type="button" role="radio" aria-checked={to === d} className="tile tile-chip text-sm flex-1" data-selected={to === d} onClick={() => setTo(d)}>
              {d === "cots" ? "COTS (we buy it)" : TRACKER_LABEL[d]}
            </button>
          ))}
        </div>
        <p className="text-sm break-words">
          <strong>{job.name}</strong> will move to the {where} with its files and history.
        </p>
        {to === "cots" ? (
          <>
            <input type="hidden" name="kind" value="cots" />
            <input type="hidden" name="cots_status" value="needed" />
            <p className="text-sm">It&apos;ll show as <strong>Need to buy</strong> and leave the tracker.</p>
          </>
        ) : machining ? (
          <Field label="Machining type">
            <select name="kind" className="input" defaultValue="" required>
              <option value="" disabled>Select a type</option>
              {PART_KINDS.filter((k) => k !== "print").map((k) => (
                <option key={k} value={k}>{KIND_LABEL[k]}</option>
              ))}
            </select>
          </Field>
        ) : <input type="hidden" name="kind" value="print" />}
        {to !== "cots" && !STATUSES[to].includes(job.status) && (
          <p className="text-sm">Status will change to <strong>Not started</strong>.</p>
        )}
        <ErrorText error={move.error} />
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn btn-ghost" disabled={move.pending} onClick={cancel}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={move.pending}>{move.pending ? "Moving…" : "Move part"}</button>
        </div>
      </form>
    </Sheet>
  );
}

function JobForm({
  tracker,
  job,
  stock,
  person,
  defaults,
  onDone,
  onDeleted,
}: {
  tracker: Tracker;
  job: FabJob | null;
  stock: Stock;
  person: string;
  defaults: { bot: string; subsystem: string; designer: string };
  onDone: () => void;
  onDeleted: (id: string) => void;
}) {
  const [note, setNote] = useState<string | null>(null);
  const { formRef, changed } = useChangedFields();
  const a = useFabAction((fd: FormData) => (job ? updatePart(changed(fd)) : addPart(fd)), (n) => {
    // a status change that took stock says so before closing
    if (job && typeof n === "string" && n) setNote(n);
    else onDone();
  });
  const del = useFabAction(deletePart, () => {
    if (job) onDeleted(job.id);
    onDone();
  });
  const [kind, setKind] = useState<PartKind | "">(job?.kind ?? "");
  const [confirm, setConfirm] = useState(false);
  const print = tracker === "print";
  const j = job;
  const v = (k: string) => (j ? col(j, k) : "");
  const stockList = Object.entries(stock).sort(([, x], [, y]) => x.name.localeCompare(y.name));

  return (
    <div className="flex flex-col gap-5">
      <form ref={formRef} onSubmit={a.submit} className="flex flex-col gap-3">
        {j && <input type="hidden" name="id" value={j.id} />}
        <input type="hidden" name="tracker" value={tracker} />
        <input type="hidden" name="by" value={person} />
        <TextField name="name" label="Part # / name" value={v("name")} placeholder="0201_Mounting_Plate" autoFocus={!job} />
        <div className="grid grid-cols-2 gap-2">
          <Field label="Status">
            <select name="status" className="input" defaultValue={j?.status ?? "not_started"}>
              {(j && !STATUSES[tracker].includes(j.status) ? [j.status, ...STATUSES[tracker]] : STATUSES[tracker]).map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Priority">
            <select name="priority" className="input" defaultValue={j?.priority ?? ""}>
              <option value="">—</option>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  #{p}
                  {p === 0 ? " (urgent)" : ""}
                </option>
              ))}
            </select>
          </Field>
          <TextField name="bot" label="Bot" value={j ? v("bot") : defaults.bot} list="tr-bot" />
          <TextField name="subsystem" label="Subsystem" value={j ? v("subsystem") : defaults.subsystem} list="tr-subsystem" />
          <Field label="Qty">
            <input name="quantity" type="number" min="0" inputMode="numeric" className="input mono" defaultValue={j?.quantity ?? 1} />
          </Field>
          <Field label="Spare qty">
            <input name="spare_qty" type="number" min="0" inputMode="numeric" className="input mono" defaultValue={j?.spare_qty ?? 0} />
          </Field>
        </div>
        {print ? (
          <div className="grid grid-cols-2 gap-2">
            <TextField name="material" label="Material" value={v("material")} list="tr-material" />
            <TextField name="infill" label="Infill" value={v("infill")} placeholder="40%" />
            <TextField name="designer" label="Design DRI" value={j ? v("designer") : defaults.designer} list="tr-people" />
          </div>
        ) : (
          <>
            <Field label="Kind" hint="How it's made — picks its board, DFM checks and stock. Blank = from the material.">
              <select name="kind" className="input" value={kind} onChange={(e) => setKind(e.target.value as PartKind | "")}>
                {!j && <option value="">From the material</option>}
                {PART_KINDS.filter((k) => k !== "print").map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABEL[k]}
                  </option>
                ))}
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <TextField name="material" label="Stock material / type" value={v("material")} list="tr-material" />
              <TextField name="stock_dims" label="Stock dimensions" value={v("stock_dims")} list="tr-stock_dims" />
              <TextField name="length" label="Length" value={v("length")} placeholder='18.5"' />
              <TextField name="tapped" label="Tapped?" value={v("tapped")} list="tr-tapped" />
              <TextField name="machine" label="Machine" value={v("machine")} list="tr-machine" />
              <TextField name="designer" label="Design DRI" value={j ? v("designer") : defaults.designer} list="tr-people" />
              <TextField name="dri" label="Fab DRI" value={v("dri")} list="tr-people" />
              </div>
            <Field label="Cut from (on the rack)" hint="Matched from the material and dims automatically; pick one to lock it. Stock is taken off the rack with the cut plan's Mark cut, or when the part goes to Needs deburring / Finished.">
              <select name="material_id" className="input" defaultValue={j?.material_locked ? (j.material_id ?? "") : "auto"}>
                <option value="auto">Auto{j?.material_id && !j.material_locked && stock[j.material_id] ? ` (${stock[j.material_id].name})` : ""}</option>
                <option value="">None</option>
                {stockList.map(([id, s]) => (
                  <option key={id} value={id}>
                    {s.name} — {s.onHand}
                  </option>
                ))}
              </select>
            </Field>
          </>
        )}
        <TextField name="file" label={print ? "STL file" : "Drawing / CAM file (STEP)"} value={v("file")} placeholder="File name or a Drive / Onshape link" />
        <Field label="Notes">
          <textarea name="notes" className="input" rows={2} defaultValue={v("notes")} />
        </Field>
        {print && <input type="hidden" name="kind" value="print" />}
        <ErrorText error={a.error} />
        {note ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm" style={{ color: /^Took/.test(note) ? "var(--good)" : "var(--warn)" }} role="status">
              Saved. {note}
            </p>
            <button type="button" className="btn btn-primary py-3" onClick={onDone}>
              Done <span aria-hidden>→</span>
            </button>
          </div>
        ) : (
          <SubmitButton pending={a.pending} label={j ? "Save" : "Add to tracker"} />
        )}
        {j && (
          <Link prefetch={false} href={`/tracker/${j.id}`} className="btn btn-ghost">
            Files, DFM checks &amp; history <span aria-hidden>→</span>
          </Link>
        )}
      </form>
      {j && (
        <div className="pt-4 border-t flex flex-col gap-2" style={{ borderColor: "var(--line)" }}>
          <p className="text-xs" style={{ color: "var(--muted)" }}>
            {STATUS_LABEL[j.status]} since {timeAgo(j.status_changed_at)} · added {timeAgo(j.created_at)}
          </p>
          <ErrorText error={del.error} />
          {confirm ? (
            <div className="flex gap-2">
              <button type="button" className="btn btn-ghost flex-1" onClick={() => setConfirm(false)}>
                Keep it
              </button>
              <button type="button" className="btn btn-danger flex-1" disabled={del.pending} onClick={() => del.call({ id: j.id })}>
                {del.pending ? "Deleting…" : "Delete for good"}
              </button>
            </div>
          ) : (
            <button type="button" className="btn btn-danger" onClick={() => setConfirm(true)}>
              Delete part
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function ImportForm({ tracker, initial, onDone }: { tracker: Tracker; initial: string; onDone: () => void }) {
  const [text, setText] = useState(initial);
  const [result, setResult] = useState<{ added: number; updated: number } | null>(null);
  const a = useFabAction(importSheet, (r) => {
    if (r) setResult(r);
  });
  const read = useMemo(() => (text.trim() ? readSheet(text) : null), [text]);

  if (result) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm">
          Added <b>{result.added}</b> and updated <b>{result.updated}</b> {result.added + result.updated === 1 ? "part" : "parts"}.
        </p>
        <button type="button" className="btn btn-primary py-3" onClick={onDone}>
          Done <span aria-hidden>→</span>
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={a.submit} className="flex flex-col gap-3">
      <input type="hidden" name="tracker" value={tracker} />
      <p className="text-sm" style={{ color: "var(--muted)" }}>
        In the {tracker === "print" ? "3D Printing" : "Machining"} Tracker tab, select from the header row (Status, Bot, …) down to the last part, copy, and paste here. A CSV
        export works too. Parts already here (same bot and name, including ones synced from Onshape) are updated, not doubled.
      </p>
      <textarea
        name="text"
        data-autofocus
        aria-label="Rows from the team sheet"
        className="input mono text-xs"
        rows={7}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={"Status\tBot\tSubsystem\tPart #_Name\tPriority\tQty\t…"}
        spellCheck={false}
      />
      {read?.error && <p className="text-sm" style={{ color: "var(--warn)" }}>{read.error}</p>}
      {read && !read.error && (
        <div className="card p-3 text-sm flex flex-col gap-1" style={{ background: "var(--paper)" }}>
          <p>
            <b>{read.rows.length}</b> parts found{read.skipped ? ` · ${read.skipped} blank / section rows skipped` : ""}
          </p>
          <p className="text-xs" style={{ color: "var(--muted)" }}>
            Columns: {read.columns.join(", ")}
          </p>
          <ul className="text-xs mt-1 flex flex-col gap-0.5">
            {read.rows.slice(0, 4).map((r, i) => (
              <li key={i} className="truncate">
                <span className={`pill pill-${STATUS_TONE[r.status]} mr-1`}>{STATUS_LABEL[r.status]}</span>
                {r.name} {r.bot && <span style={{ color: "var(--muted)" }}>· {r.bot}</span>}
              </li>
            ))}
            {read.rows.length > 4 && <li style={{ color: "var(--muted)" }}>…and {read.rows.length - 4} more</li>}
          </ul>
        </div>
      )}
      <ErrorText error={a.error} />
      <button type="submit" className="btn btn-primary py-3" disabled={a.pending || !read || !!read.error || !read.rows.length}>
        {a.pending ? "Importing…" : read?.rows.length ? `Import ${read.rows.length} parts` : "Import"} <span aria-hidden>→</span>
      </button>
    </form>
  );
}
