"use client";
import { useLayoutEffect, useRef } from "react";

/** Where each nav's pill last was. Work and the other tools have separate layouts, so the header is rebuilt between them; this lets the pill slide across that too. */
const last = new Map<string, { left: number; width: number }>();

/**
 * The highlight behind the picked tab of a nav, which slides to the next one. Put it first inside a
 * `.pill-nav`. It follows the tapped tab while its page loads (LinkPending), then the current one.
 * Until it has measured the tabs they draw their own highlight, so nothing flashes on load.
 */
export function SlidingPill({ id, className }: { id: string; className: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const pill = ref.current!;
    const nav = pill.parentElement!;
    const place = (at: { left: number; width: number }) => {
      pill.style.width = `${at.width}px`;
      pill.style.transform = `translateX(${at.left}px)`;
    };
    const settle = () => {
      const tab = nav.querySelector<HTMLElement>("a:has(> .link-pending[data-on])") ?? nav.querySelector<HTMLElement>("a[aria-current]");
      nav.toggleAttribute("data-pill", !!tab?.offsetWidth);
      if (!tab?.offsetWidth) return;
      const from = last.get(id);
      const to = { left: tab.offsetLeft, width: tab.offsetWidth };
      if (from && !pill.style.width) {
        place(from);
        void pill.offsetWidth; // Start the slide from there.
      }
      pill.toggleAttribute("data-slide", !!from);
      place(to);
      last.set(id, to);
    };
    settle();
    const changed = new MutationObserver(settle);
    changed.observe(nav, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-current", "data-on"] });
    const resized = new ResizeObserver(settle);
    resized.observe(nav);
    for (const tab of nav.querySelectorAll("a")) resized.observe(tab);
    return () => {
      changed.disconnect();
      resized.disconnect();
    };
  }, [id]);
  return <span ref={ref} aria-hidden className={`sliding-pill ${className}`} />;
}
