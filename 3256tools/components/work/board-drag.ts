"use client";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";

/** Where a dragged card would land: a column, and the card it goes above (null is the end of the column). */
export type BoardTarget = { status: string; before: string | null };

/** A finger has to rest on a card this long to pick it up, so a swipe still scrolls the board. */
const HOLD_MS = 250;
/** How close to an edge the pointer has to be before the board scrolls that way. */
const EDGE = 56;

type Press = {
  id: string;
  card: HTMLElement;
  board: HTMLElement;
  touch: boolean;
  startX: number;
  startY: number;
  x: number;
  y: number;
  moved: boolean;
  ghost: HTMLElement | null;
  target: BoardTarget | null;
  stop: () => void;
};

function verticalScroller(el: HTMLElement): Element {
  for (let at: HTMLElement | null = el; at; at = at.parentElement)
    if (at.scrollHeight > at.clientHeight && /auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
  return document.scrollingElement ?? document.documentElement;
}

/** Scroll speed for a pointer near either end of a span: negative at the start, positive at the end. */
function pull(at: number, start: number, end: number) {
  if (at < start + EDGE) return -Math.min(1, (start + EDGE - at) / EDGE) * 14;
  if (at > end - EDGE) return Math.min(1, (at - end + EDGE) / EDGE) * 14;
  return 0;
}

function targetAt(press: Press): BoardTarget | null {
  const { board, x, y, id } = press;
  const box = board.getBoundingClientRect();
  if (x < box.left - EDGE || x > box.right + EDGE || y < box.top - EDGE) return null;
  let column: HTMLElement | undefined;
  let nearest = Infinity;
  for (const el of board.querySelectorAll<HTMLElement>("[data-column]")) {
    const r = el.getBoundingClientRect();
    const away = Math.max(r.left - x, x - r.right, 0);
    if (away < nearest) [nearest, column] = [away, el];
  }
  if (!column) return null;
  const below = [...column.querySelectorAll<HTMLElement>("[data-card]")].find((el) => {
    const r = el.getBoundingClientRect();
    return el.dataset.card !== id && y < r.top + r.height / 2;
  });
  return { status: column.dataset.column!, before: below?.dataset.card ?? null };
}

/**
 * Dragging for the task board. It follows the pointer itself instead of using the browser's own drag and
 * drop, which is unreliable on touch screens and can't scroll the board or cancel a hold.
 *
 * Spread `board` on the board; columns need `data-column` and cards `data-card`.
 */
export function useBoardDrag(options: {
  disabled: boolean;
  onDrop: (id: string, target: BoardTarget) => void;
  /** A card was held and let go without moving it (a phone's right-click). */
  onHold: (id: string, e: PointerEvent<HTMLElement>["nativeEvent"]) => void;
}) {
  const [dragging, setDragging] = useState<{ id: string; target: BoardTarget | null } | null>(null);
  const press = useRef<Press | null>(null);
  /** The browser sends a click after a drop; it mustn't open the task. */
  const swallowClick = useRef(false);
  const board = useRef<HTMLDivElement>(null);
  /** Where every card was at the last render, so one that moved can glide to its new place. */
  const places = useRef(new Map<string, { x: number; y: number }>());
  useLayoutEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const now = new Map<string, { x: number; y: number }>();
    for (const card of board.current?.querySelectorAll<HTMLElement>("[data-card]") ?? []) {
      const id = card.dataset.card!;
      const at = { x: card.offsetLeft, y: card.offsetTop };
      const was = places.current.get(id);
      now.set(id, at);
      if (!still && was && (was.x !== at.x || was.y !== at.y))
        card.animate([{ transform: `translate(${was.x - at.x}px, ${was.y - at.y}px)` }, { transform: "none" }], { duration: 220, easing: "cubic-bezier(.2, .8, .2, 1)" });
    }
    places.current = now;
  });
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });
  useEffect(() => {
    const el = board.current;
    // Once a card is picked up the finger moves it, not the page. React's own touch listeners can't block scrolling.
    const hold = (e: TouchEvent) => {
      if (press.current?.ghost && e.cancelable) e.preventDefault();
    };
    el?.addEventListener("touchmove", hold, { passive: false });
    return () => {
      el?.removeEventListener("touchmove", hold);
      press.current?.stop();
    };
  }, []);

  function onPointerDownCapture(e: PointerEvent<HTMLDivElement>) {
    swallowClick.current = false;
    const card = (e.target as Element).closest<HTMLElement>("[data-card]");
    if (!card || options.disabled || press.current || e.button !== 0 || e.ctrlKey || !e.isPrimary) return;
    const pointer = e.pointerId;
    const box = card.getBoundingClientRect();
    let frame = 0;
    let timer = 0;
    const p: Press = {
      id: card.dataset.card!, card, board: e.currentTarget, touch: e.pointerType === "touch",
      startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY,
      moved: false, ghost: null, target: null, stop,
    };
    press.current = p;

    function retarget() {
      const next = targetAt(p);
      if (next?.status === p.target?.status && next?.before === p.target?.before) return;
      p.target = next;
      setDragging({ id: p.id, target: next });
    }
    function place() {
      if (p.ghost) p.ghost.style.transform = `translate(${p.x - p.startX}px, ${p.y - p.startY}px)`;
    }
    function lift() {
      const ghost = card!.cloneNode(true) as HTMLElement;
      ghost.removeAttribute("data-card");
      ghost.classList.add("work-card-ghost");
      ghost.setAttribute("aria-hidden", "true");
      Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
      // The top layer keeps it above everything and out of the board's clipping.
      ghost.popover = "manual";
      (card!.closest(".work-shell") ?? document.body).append(ghost);
      ghost.showPopover();
      p.ghost = ghost;
      swallowClick.current = true;
      if (p.touch) navigator.vibrate?.(10);
      setDragging({ id: p.id, target: null });
      place();
      frame = requestAnimationFrame(scroll);
    }
    function scroll() {
      if (p.moved) {
        const across = p.board.getBoundingClientRect();
        p.board.scrollLeft += pull(p.x, Math.max(0, across.left), Math.min(window.innerWidth, across.right));
        const page = verticalScroller(p.board);
        const down = page === document.scrollingElement ? { top: 0, bottom: window.innerHeight } : page.getBoundingClientRect();
        page.scrollTop += pull(p.y, Math.max(0, down.top), Math.min(window.innerHeight, down.bottom));
        retarget();
      }
      frame = requestAnimationFrame(scroll);
    }
    function move(ev: globalThis.PointerEvent) {
      if (ev.pointerId !== pointer) return;
      p.x = ev.clientX;
      p.y = ev.clientY;
      const far = Math.hypot(p.x - p.startX, p.y - p.startY);
      if (!p.ghost) {
        // Moving before the hold is up is a scroll.
        if (p.touch) return far > 8 ? stop() : undefined;
        if (far < 5) return;
        lift();
      }
      if (far >= 5) p.moved = true;
      place();
      if (p.moved) retarget();
    }
    function up(ev: globalThis.PointerEvent) {
      if (ev.pointerId !== pointer) return;
      const { ghost, moved, target } = p;
      if (ghost && moved) {
        // The card glides from where it was let go, not from where it was picked up.
        const at = ghost.getBoundingClientRect();
        const from = p.card.getBoundingClientRect();
        places.current.set(p.id, { x: p.card.offsetLeft + at.left - from.left, y: p.card.offsetTop + at.top - from.top });
      }
      stop();
      if (!ghost) return;
      if (!moved) latest.current.onHold(p.id, ev);
      else if (target) latest.current.onDrop(p.id, target);
    }
    function cancel(ev: globalThis.PointerEvent) {
      if (ev.pointerId === pointer) stop();
    }
    function key(ev: KeyboardEvent) {
      if (ev.key !== "Escape" || !p.ghost) return;
      ev.preventDefault();
      ev.stopPropagation();
      stop();
    }
    function stop() {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      p.ghost?.remove();
      press.current = null;
      setDragging(null);
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
    if (p.touch) timer = window.setTimeout(lift, HOLD_MS);
  }
  function onClickCapture(e: MouseEvent) {
    // A click from the keyboard has no count, and is always meant.
    if (swallowClick.current && e.detail) {
      e.preventDefault();
      e.stopPropagation();
    }
    swallowClick.current = false;
  }
  function onContextMenuCapture(e: MouseEvent) {
    // Android opens the menu partway through a hold, which would end the drag. Letting go without moving opens it instead.
    if (!press.current) return;
    e.preventDefault();
    e.stopPropagation();
  }
  return { dragging, board: { ref: board, onPointerDownCapture, onClickCapture, onContextMenuCapture } };
}
