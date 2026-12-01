"use client";

import { TOUR_AREAS, TOURS } from "@/lib/tours";
import { resetTourProgress, useStartTour, useTourProgress } from "./tour";

/** /learn: every tutorial by area, with how far you got on this device. */
export function TutorialList() {
  const progress = useTourProgress();
  const start = useStartTour();
  const done = TOURS.filter((t) => progress[t.id]?.done).length;
  return (
    <div className="flex flex-col gap-6">
      <p className="text-[15px] max-w-2xl" style={{ color: "var(--muted)" }}>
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
      {TOUR_AREAS.map((area) => {
        const tours = TOURS.filter((t) => t.area === area);
        if (!tours.length) return null;
        const headingId = `area-${area.toLowerCase().replace(/[^a-z]+/g, "-")}`;
        return (
          <section key={area} aria-labelledby={headingId}>
            <h2 id={headingId} className="eyebrow mb-2" style={{ color: "var(--muted)" }}>
              {area}
            </h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {tours.map((t) => {
                const p = progress[t.id];
                const steps = t.steps.length;
                const status = p?.done ? "Done ✓" : p ? `Stopped at step ${Math.min(p.step, steps - 1) + 1} of ${steps}` : `${steps} steps`;
                return (
                  <article key={t.id} className="card p-4 flex flex-col gap-2" aria-labelledby={`tour-${t.id}`}>
                    <h3 id={`tour-${t.id}`} className="text-lg font-semibold tracking-tight">
                      {t.title}
                    </h3>
                    <p className="text-sm flex-1">{t.blurb}</p>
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
        <button type="button" className="tour-link self-start" onClick={resetTourProgress}>
          Clear my tutorial progress
        </button>
      )}
    </div>
  );
}
