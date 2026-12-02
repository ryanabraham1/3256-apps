"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { migrateProgress, resolveStep, tourById, type Tour, type TourProgress } from "@/lib/tours";

// ── Saved state (this browser only) ─────────────────────────────────────────────
// The tour in progress and how far each tour got. Nothing goes to the server:
// tutorials are optional and per device, like the theme.

const ACTIVE_KEY = "3256-tour-active";
const PROGRESS_KEY = "3256-tour-progress";
const CHANGE_EVENT = "tour-change";

export type { TourProgress };
type Active = { id: string; step: number };

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Private mode: the tour still runs, it just isn't remembered. */
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function subscribe(listener: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === ACTIVE_KEY || e.key === PROGRESS_KEY || e.key === null) listener();
  };
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}
// useSyncExternalStore wants the same value back while nothing changed, so compare the raw strings.
function snapshot(key: string) {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

// Saved state may name tutorials that have since been merged into a longer one
// (lib/tours.ts MERGED_TOURS); it's read as today's tutorial and step.
function parseProgress(raw: string): TourProgress {
  try {
    return raw ? migrateProgress(JSON.parse(raw) as TourProgress) : {};
  } catch {
    return {};
  }
}
const readProgress = () => migrateProgress(read<TourProgress>(PROGRESS_KEY, {}));

export function useTourProgress(): TourProgress {
  const raw = useSyncExternalStore(subscribe, () => snapshot(PROGRESS_KEY), () => "");
  return parseProgress(raw);
}

function useActive(): Active | null {
  const raw = useSyncExternalStore(subscribe, () => snapshot(ACTIVE_KEY), () => "");
  try {
    const a = raw ? (JSON.parse(raw) as Active) : null;
    const r = a && typeof a.step === "number" ? resolveStep(a.id, a.step) : undefined;
    return r ? { id: r.tour.id, step: r.step } : null;
  } catch {
    return null;
  }
}

function saveStep(tour: Tour, step: number) {
  const progress = readProgress();
  const was = progress[tour.id];
  write(PROGRESS_KEY, { ...progress, [tour.id]: { step: Math.max(step, was?.step ?? 0), done: was?.done ?? false } });
  write(ACTIVE_KEY, { id: tour.id, step });
}

/**
 * Start (or restart) a tour from its first step, pick up where it was left, or open
 * it at a section (pass that section's first step).
 */
export function useStartTour() {
  const router = useRouter();
  const pathname = usePathname();
  return useCallback(
    (id: string, from = 0) => {
      const tour = tourById(id);
      if (!tour) return;
      const step = Math.max(0, Math.min(from, tour.steps.length - 1));
      saveStep(tour, step);
      if (tour.steps[step].path !== pathname) router.push(tour.steps[step].path);
    },
    [router, pathname],
  );
}

export function resetTourProgress() {
  write(PROGRESS_KEY, null);
  write(ACTIVE_KEY, null);
}

// ── Finding what a step points at ───────────────────────────────────────────────

function visible(el: Element) {
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return false;
  const style = getComputedStyle(el);
  return style.visibility !== "hidden" && style.display !== "none";
}

function findTarget(selectors: string[] | undefined): HTMLElement | null {
  for (const sel of selectors ?? []) {
    let list: NodeListOf<HTMLElement>;
    try {
      list = document.querySelectorAll<HTMLElement>(sel);
    } catch {
      continue;
    }
    for (const el of list) if (!el.closest("[data-tour-ui]") && visible(el)) return el;
  }
  return null;
}

type Box = { top: number; left: number; width: number; height: number };
const PAD = 6;

// ── The runner: mounted once in each layout ─────────────────────────────────────

/**
 * Shows the tour in progress: a highlight around the thing the step is about and a
 * card with Back / Next / End tutorial. Nothing is blocked: the page underneath still
 * works, so people can try what the step says. Esc ends the tour.
 */
export function TourRunner() {
  const active = useActive();
  const pathname = usePathname();
  const router = useRouter();
  const tour = active ? tourById(active.id)! : null;
  const step = tour && active ? tour.steps[Math.min(active.step, tour.steps.length - 1)] : null;
  const here = !!step && step.path === pathname;

  // what the step points at: undefined while looking, null when it isn't on screen
  const [found, setFound] = useState<{ key: string; el: HTMLElement | null } | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [finished, setFinished] = useState<string | null>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const stepKey = active && here ? `${active.id}:${active.step}` : "";

  // look for the target for a moment (pages load data and render in pieces)
  useEffect(() => {
    if (!stepKey || !step) return;
    let tries = 0;
    let scrolled = false;
    const look = () => {
      const el = findTarget(step.target);
      if (el) {
        if (!scrolled) {
          scrolled = true;
          el.scrollIntoView({ block: "center", behavior: "smooth" });
        }
        setFound({ key: stepKey, el });
        return true;
      }
      return false;
    };
    // first look right away (but not inside the effect itself), then a few more times
    const timer = setInterval(() => {
      const hit = look();
      tries += 1;
      if (hit || tries >= 14) {
        clearInterval(timer);
        if (!hit) setFound((f) => (f?.key === stepKey ? f : { key: stepKey, el: null }));
      }
    }, 150);
    const first = setTimeout(() => {
      if (look()) clearInterval(timer);
    }, 0);
    return () => {
      clearInterval(timer);
      clearTimeout(first);
    };
  }, [stepKey, step]);

  const target = found && found.key === stepKey ? found.el : undefined;

  // follow the target as the page scrolls, resizes or shifts
  useEffect(() => {
    if (!target) return;
    const measure = () => {
      if (!target.isConnected) return setBox(null);
      const r = target.getBoundingClientRect();
      setBox({ top: r.top - PAD, left: r.left - PAD, width: r.width + 2 * PAD, height: r.height + 2 * PAD });
    };
    const frame = requestAnimationFrame(measure);
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    const timer = setInterval(measure, 300);
    return () => {
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
      clearInterval(timer);
      cancelAnimationFrame(frame);
    };
  }, [target]);

  const go = useCallback(
    (to: number) => {
      if (!tour) return;
      const next = tour.steps[to];
      saveStep(tour, to);
      if (next.path !== pathname) router.push(next.path);
    },
    [tour, pathname, router],
  );

  const end = useCallback(() => write(ACTIVE_KEY, null), []);

  const finish = useCallback(() => {
    if (!tour) return;
    const progress = readProgress();
    write(PROGRESS_KEY, { ...progress, [tour.id]: { step: tour.steps.length - 1, done: true } });
    write(ACTIVE_KEY, null);
    setFinished(tour.title);
  }, [tour]);

  useEffect(() => {
    if (!finished) return;
    const t = setTimeout(() => setFinished(null), 6000);
    return () => clearTimeout(t);
  }, [finished]);

  useEffect(() => {
    if (!stepKey) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") end();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stepKey, end]);

  // keyboard users land on Next each step
  useEffect(() => {
    if (target !== undefined) nextRef.current?.focus({ preventScroll: true });
  }, [target, stepKey]);

  if (finished) {
    return (
      <div className="tour-toast" role="status" data-tour-ui>
        <span>
          <b>{finished}</b> tutorial done.
        </span>
        <Link href="/learn" onClick={() => setFinished(null)}>
          More tutorials
        </Link>
      </div>
    );
  }

  if (!tour || !active || !step) return null;

  // on another page: a small, out-of-the-way pill to pick it back up
  if (!here) {
    return (
      <div className="tour-paused" role="status" data-tour-ui>
        <span>
          Tutorial paused: <b>{tour.title}</b>
          {step.section && <> · {step.section}</>}
        </span>
        <button type="button" className="btn btn-primary text-sm" onClick={() => go(active.step)}>
          Resume
        </button>
        <button type="button" className="tour-link" onClick={end}>
          End
        </button>
      </div>
    );
  }

  if (target === undefined) return null; // still looking (a fraction of a second)

  const n = Math.min(active.step, tour.steps.length - 1);
  const last = n === tour.steps.length - 1;
  const highlight = target && box;
  return (
    <div data-tour-ui>
      {highlight ? (
        <div className="tour-spotlight" aria-hidden style={{ top: box.top, left: box.left, width: box.width, height: box.height }} />
      ) : (
        <div className="tour-dim" aria-hidden />
      )}
      <section
        className="tour-card"
        role="dialog"
        aria-modal="false"
        aria-labelledby="tour-title"
        data-placement={highlight ? placement(box) : "center"}
        style={highlight ? cardPosition(box) : undefined}
      >
        <p className="eyebrow" style={{ color: "var(--purple-dark)" }}>
          {tour.title} · {n + 1} of {tour.steps.length}
        </p>
        {step.section && (
          <p className="text-sm font-medium" data-tour-section style={{ color: "var(--muted)" }}>
            {step.section}
          </p>
        )}
        <h2 id="tour-title" className="text-lg font-semibold tracking-tight">
          {step.title}
        </h2>
        <p className="text-[15px]">{step.body}</p>
        <div className="tour-dots" aria-hidden>
          {tour.steps.map((_, i) => (
            <span key={i} data-on={i <= n} />
          ))}
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className="tour-link" onClick={end}>
            End tutorial
          </button>
          <button type="button" className="btn btn-ghost text-sm ml-auto" disabled={n === 0} onClick={() => go(n - 1)}>
            Back
          </button>
          <button ref={nextRef} type="button" className="btn btn-primary text-sm" onClick={() => (last ? finish() : go(n + 1))}>
            {last ? "Finish" : "Next"}
          </button>
        </div>
      </section>
    </div>
  );
}

const CARD_W = 360;
const CARD_H = 250; // roughly; enough to choose above or below

type Placement = "below" | "above" | "right" | "left" | "bottom";

function placement(box: Box): Placement {
  if (window.innerWidth < 640) return "bottom";
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(CARD_W, vw - 24);
  if (box.top + box.height + CARD_H + 16 < vh) return "below";
  if (box.top - CARD_H - 16 > 0) return "above";
  // a tall target (a long form or list): beside it, so the card doesn't cover it
  if (box.left + box.width + width + 24 < vw) return "right";
  if (box.left - width - 24 > 0) return "left";
  return "bottom";
}

function cardPosition(box: Box): CSSProperties | undefined {
  const where = placement(box);
  if (where === "bottom") return undefined; // CSS docks it at the bottom
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(CARD_W, vw - 24);
  if (where === "right" || where === "left") {
    const top = Math.max(12, Math.min(box.top, vh - CARD_H - 12));
    return { top, left: where === "right" ? box.left + box.width + 12 : box.left - width - 12, width };
  }
  const left = Math.max(12, Math.min(box.left, vw - width - 12));
  return where === "below" ? { top: box.top + box.height + 12, left, width } : { bottom: vh - box.top + 12, left, width };
}
