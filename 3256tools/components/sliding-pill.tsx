"use client";
import { useLayoutEffect, useRef } from "react";

type Box = { left: number; top: number; width: number; height: number };
/** Where a named pill last was. Work and the other tools have separate layouts, so the header is rebuilt between them; this lets the pill slide across that too. */
const last = new Map<string, Box>();

const PENDING = "a:has(> .link-pending[data-on])";
const PICKED = 'a[aria-current], button[aria-pressed="true"]';

/**
 * The highlight behind the picked tab of a nav or button group, which slides to the next one. Put it
 * first inside a `.pill-nav`. It follows a tapped link while its page loads (LinkPending), then the
 * picked one. Until it has measured them the tabs draw their own highlight, so nothing flashes on load.
 * Give it an `id` to keep sliding after the nav is rebuilt.
 */
export function SlidingPill({ id, className }: { id?: string; className: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const pill = ref.current!;
    const nav = pill.parentElement!;
    const place = (at: Box) => {
      pill.style.width = `${at.width}px`;
      pill.style.height = `${at.height}px`;
      pill.style.transform = `translate(${at.left}px, ${at.top}px)`;
    };
    const settle = () => {
      const tab = nav.querySelector<HTMLElement>(PENDING) ?? nav.querySelector<HTMLElement>(PICKED);
      const shown = !!tab?.offsetWidth;
      nav.toggleAttribute("data-pill", shown);
      if (!shown) return pill.removeAttribute("data-slide");
      const from = id ? last.get(id) : undefined;
      const placed = !!pill.style.width;
      if (from && !placed) {
        place(from);
        void pill.offsetWidth; // Start the slide from there.
      }
      pill.toggleAttribute("data-slide", placed || !!from);
      const to = { left: tab.offsetLeft, top: tab.offsetTop, width: tab.offsetWidth, height: tab.offsetHeight };
      place(to);
      if (id) last.set(id, to);
    };
    settle();
    const changed = new MutationObserver(settle);
    changed.observe(nav, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-current", "aria-pressed", "data-on"] });
    const resized = new ResizeObserver(settle);
    resized.observe(nav);
    for (const tab of nav.querySelectorAll("a, button")) resized.observe(tab);
    return () => {
      changed.disconnect();
      resized.disconnect();
    };
  }, [id]);
  return <span ref={ref} aria-hidden className={`sliding-pill ${className}`} />;
}
