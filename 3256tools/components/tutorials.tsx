"use client";

import { TOUR_AREAS, TOURS, tourSections } from "@/lib/tours";
import { resetTourProgress, useStartTour, useTourProgress } from "./tour";

/** A long tutorial (with sections) or an area with several tutorials takes a full row. */
function isWide(area: string) {
  const tours = TOURS.filter((t) => t.area === area);
  return tours.length > 1 || tours.some((t) => tourSections(t).length > 0);
}

/** /learn: every tutorial by area, with how far you got on this device. */
export function TutorialList() {
  const progress = useTourProgress();
  const start = useStartTour();
  const done = TOURS.filter((t) => progress[t.id]?.done).length;
  return (
    // Areas with a single short tutorial sit side by side; a long tutorial (with sections) or a
    // multi-tutorial area takes a full row.
    <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
      <p className="text-[15px] max-w-2xl col-span-full" style={{ color: "var(--muted)" }}>
        Short walkthroughs that point at the real buttons on each page. They&apos;re optional, nothing changes while you take one, and you can stop any
        time. Progress is saved on this device.
        {done > 0 && (
          <>
            {" "}
            <span style={{ color: "var(--ink)" }}>
              {done} of {TOURS.length} done.
            </span>
          </>
        )}
      </p>
      {TOUR_AREAS.map((area, i) => {
        const tours = TOURS.filter((t) => t.area === area);
        if (!tours.length) return null;
        const headingId = `area-${area.toLowerCase().replace(/[^a-z]+/g, "-")}`;
        const wide = isWide(area);
        // Lone cards sit side by side, three to a row from 1024px. With two columns, the last card of an odd run
        // takes the whole row so no cell is left empty.
        let runStart = i;
        while (runStart > 0 && !isWide(TOUR_AREAS[runStart - 1])) runStart--;
        let runEnd = i;
        while (runEnd < TOUR_AREAS.length - 1 && !isWide(TOUR_AREAS[runEnd + 1])) runEnd++;
        const fillsRow = !wide && i === runEnd && (runEnd - runStart + 1) % 2 === 1;
        // The area name isn't printed twice when its only tutorial has the same name. A lone card
        // in the side-by-side grid shows a different area name inside the card, so the cards line up.
        const repeat = tours.length === 1 && tours[0].title === area;
        const inCard = !wide && !repeat;
        return (
          <section key={area} aria-labelledby={headingId} className={`flex flex-col ${wide ? "col-span-full" : fillsRow ? "sm:col-span-2 lg:col-span-1" : ""}`}>
            <h2 id={headingId} className={repeat || inCard ? "sr-only" : "eyebrow mb-2"} style={{ color: "var(--muted)" }}>
              {area}
            </h2>
            <div className={`grid gap-3 flex-1 ${wide ? "sm:grid-cols-2 lg:grid-cols-3" : ""}`}>
              {tours.map((t) => {
                const p = progress[t.id];
                const steps = t.steps.length;
                const sections = tourSections(t);
                const status = p?.done ? "Done ✓" : p ? `Stopped at step ${Math.min(p.step, steps - 1) + 1} of ${steps}` : `${steps} steps`;
                return (
                  <article
                    key={t.id}
                    className={`card p-4 flex flex-col gap-2${sections.length ? " col-span-full" : ""}`}
                    aria-labelledby={`tour-${t.id}`}
                  >
                    {inCard && (
                      <p className="eyebrow -mb-1" aria-hidden style={{ color: "var(--purple-dark)" }}>
                        {area}
                      </p>
                    )}
                    <h3 id={`tour-${t.id}`} className="text-lg font-semibold tracking-tight">
                      {t.title}
                    </h3>
                    <p className="text-sm flex-1">{t.blurb}</p>
                    {sections.length > 0 && (
                      // a longer tutorial's contents: start it at any section
                      <nav aria-label={`${t.title} sections`}>
                        <ol className="grid lg:grid-cols-2 lg:gap-x-8">
                          {sections.map((s, i) => {
                            const seen = !!p && (p.done || p.step >= s.step + s.steps - 1);
                            return (
                              <li key={s.title}>
                                <button
                                  type="button"
                                  className="w-full flex items-baseline gap-2 text-left text-sm py-1.5 rounded group"
                                  style={{ minHeight: 36 }}
                                  aria-label={`Start at ${s.title}: ${t.title}`}
                                  onClick={() => start(t.id, s.step)}
                                >
                                  <span className="tabular-nums" style={{ color: "var(--muted)" }}>
                                    {i + 1}.
                                  </span>
                                  <span className="flex flex-col">
                                    <span className="font-medium group-hover:underline" style={{ color: "var(--ink)" }}>
                                      {s.title}
                                    </span>
                                    {s.blurb && <span style={{ color: "var(--muted)" }}>{s.blurb}</span>}
                                  </span>
                                  <span className="ml-auto shrink-0" style={{ color: seen ? "var(--good)" : "var(--muted)" }}>
                                    {seen ? "✓ " : ""}
                                    {s.steps} steps
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                        </ol>
                      </nav>
                    )}
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm" style={{ color: p?.done ? "var(--good)" : "var(--muted)" }}>
                        {status}
                      </span>
                      <span className="ml-auto flex gap-2">
                        {p && !p.done && p.step > 0 && (
                          <button type="button" className="btn btn-ghost text-sm" onClick={() => start(t.id)}>
                            Start over
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-primary text-sm"
                          aria-label={`${p && !p.done && p.step > 0 ? "Resume" : p?.done ? "Take again" : "Start"}: ${t.title}`}
                          onClick={() => start(t.id, p && !p.done ? p.step : 0)}
                        >
                          {p && !p.done && p.step > 0 ? "Resume" : p?.done ? "Take again" : "Start"} <span aria-hidden>→</span>
                        </button>
                      </span>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        );
      })}
      {Object.keys(progress).length > 0 && (
        <button type="button" className="tour-link justify-self-start col-span-full" onClick={resetTourProgress}>
          Clear my tutorial progress
        </button>
      )}
    </div>
  );
}
