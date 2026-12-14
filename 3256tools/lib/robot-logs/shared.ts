import type { Analysis, Channel, CurrentUse, Recording, Sample } from "@/lib/robot-logs/core/analysis";
import { CORE_VERSION } from "@/lib/robot-logs/core/version";

/** A library log's analysis, shared with the whole team through Supabase (`robot_log_analyses`) so a teammate
 * opening the log sees its health, power numbers and battery graph without downloading or parsing the log.
 * Only "Load full log" (other signals, the field view, the signal mapping) and Studio download the log itself.
 *
 * It is a few tens of KB: the default analysis, the current breakdown, the signal names, and the battery voltage
 * and total current graphs reduced to each slice's lowest and highest value (sags and spikes stay). Saved per
 * SHARED_VERSION: a different parser, analysis or summary format makes it stale and the next full open replaces
 * it. Analyses with a custom signal mapping stay in the browser that made them. */

/** Bump SUMMARY_FORMAT when the shape below changes. */
const SUMMARY_FORMAT = 1;
export const SHARED_VERSION = `${CORE_VERSION}.${SUMMARY_FORMAT}`;
/** Largest summary the API accepts. */
export const MAX_SUMMARY_BYTES = 512 * 1024;
/** Slices per graph; each keeps its lowest and highest sample. */
const SLICES = 400;

export interface PlotChannel {
  name: string;
  type: string;
  /** Times and values, rounded to the millisecond / 4 significant digits. */
  t: number[];
  v: number[];
}
export interface SharedSummary {
  version: string;
  name: string;
  duration: number;
  warnings: string[];
  /** Every signal in the log, for the signal list (no samples). */
  signals: { name: string; type: string }[];
  analysis: Omit<Analysis, "estimatedCurrent">;
  estimatedCurrent?: PlotChannel;
  breakdown: CurrentUse[];
  /** Battery voltage and total current, reduced. */
  plots: PlotChannel[];
}

const round = (n: number, digits: number) => Number(n.toFixed(digits));
const sig = (n: number) => (n === 0 ? 0 : Number(n.toPrecision(4)));

/** A graph's samples reduced to each slice's lowest and highest numeric value, in time order. */
export function reduceChannel(channel: Channel, duration: number, slices = SLICES): PlotChannel {
  const t: number[] = [],
    v: number[] = [];
  const width = Math.max(duration, 1e-9) / slices;
  let slice = -1,
    low: Sample | undefined,
    high: Sample | undefined;
  const flush = () => {
    if (!low || !high) return;
    for (const s of low === high ? [low] : low.time <= high.time ? [low, high] : [high, low]) {
      t.push(round(s.time, 3));
      v.push(sig(s.value as number));
    }
  };
  for (const s of channel.samples) {
    if (typeof s.value !== "number" || !Number.isFinite(s.value)) continue;
    const at = Math.min(slices - 1, Math.floor(s.time / width));
    if (at !== slice) {
      flush();
      slice = at;
      low = high = s;
    } else {
      if (s.value < (low!.value as number)) low = s;
      if (s.value > (high!.value as number)) high = s;
    }
  }
  flush();
  return { name: channel.name, type: channel.type, t, v };
}
const expand = (p: PlotChannel): Channel => ({
  name: p.name,
  type: p.type,
  samples: p.t.map((time, i) => ({ time, value: p.v[i] })),
});

export function buildSummary(recording: Recording, analysis: Analysis, breakdown: CurrentUse[]): SharedSummary {
  const { estimatedCurrent, ...rest } = analysis;
  const byName = new Map(recording.channels.map((c) => [c.name, c]));
  const plots = [...new Set([analysis.mapping.voltage, analysis.mapping.current])]
    .map((name) => byName.get(name ?? ""))
    .filter((c): c is Channel => !!c)
    .map((c) => reduceChannel(c, recording.duration));
  return {
    version: SHARED_VERSION,
    name: recording.name,
    duration: recording.duration,
    warnings: recording.warnings,
    signals: recording.channels.map((c) => ({ name: c.name, type: c.type })),
    analysis: rest,
    ...(estimatedCurrent ? { estimatedCurrent: reduceChannel(estimatedCurrent, recording.duration) } : {}),
    breakdown,
    plots,
  };
}

/** The recording and analysis the viewer shows from a summary: every signal is listed, and only the graphed
 * ones carry (reduced) samples. */
export function fromSummary(summary: SharedSummary): { recording: Recording; analysis: Analysis } {
  const plotted = new Map(summary.plots.map((p) => [p.name, expand(p)]));
  return {
    recording: {
      name: summary.name,
      duration: summary.duration,
      warnings: summary.warnings,
      channels: summary.signals.map((s) => plotted.get(s.name) ?? { name: s.name, type: s.type, samples: [] }),
    },
    analysis: summary.estimatedCurrent ? { ...summary.analysis, estimatedCurrent: expand(summary.estimatedCurrent) } : summary.analysis,
  };
}

/** The library-list numbers, kept in their own columns so the list reads them without the summary. */
export function verdictOf(summary: Pick<SharedSummary, "analysis" | "duration">) {
  return {
    errors: summary.analysis.findings.filter((f) => f.severity === "error").length,
    warnings: summary.analysis.findings.filter((f) => f.severity === "warning").length,
    minVoltage: summary.analysis.power.minVoltage,
    duration: summary.duration,
  };
}

const isNumbers = (a: unknown): a is number[] => Array.isArray(a) && a.every((n) => typeof n === "number" && Number.isFinite(n));
const isPlot = (p: unknown): p is PlotChannel => {
  const q = p as PlotChannel;
  return !!q && typeof q.name === "string" && typeof q.type === "string" && isNumbers(q.t) && isNumbers(q.v) && q.t.length === q.v.length;
};
/** Shape check for a summary sent to the API (size is checked before parsing). */
export function validSummary(value: unknown): value is SharedSummary {
  const s = value as SharedSummary;
  return (
    !!s &&
    typeof s === "object" &&
    s.version === SHARED_VERSION &&
    typeof s.name === "string" &&
    typeof s.duration === "number" &&
    Number.isFinite(s.duration) &&
    s.duration >= 0 &&
    Array.isArray(s.warnings) &&
    s.warnings.every((w) => typeof w === "string") &&
    Array.isArray(s.signals) &&
    s.signals.every((c) => !!c && typeof c.name === "string" && typeof c.type === "string") &&
    !!s.analysis &&
    Array.isArray(s.analysis.findings) &&
    s.analysis.findings.every((f) => !!f && (f.severity === "error" || f.severity === "warning") && typeof f.title === "string" && typeof f.start === "number" && typeof f.end === "number") &&
    Array.isArray(s.analysis.coverage) &&
    !!s.analysis.mapping &&
    typeof s.analysis.mapping === "object" &&
    !!s.analysis.power &&
    typeof s.analysis.power === "object" &&
    (s.estimatedCurrent === undefined || isPlot(s.estimatedCurrent)) &&
    Array.isArray(s.breakdown) &&
    s.breakdown.every((b) => !!b && typeof b.channel === "string" && typeof b.mAh === "number" && typeof b.peak === "number") &&
    Array.isArray(s.plots) &&
    s.plots.every(isPlot)
  );
}
