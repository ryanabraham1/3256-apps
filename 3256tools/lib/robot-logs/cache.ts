import type { Analysis, Channel, Recording, Sample } from "@/lib/robot-logs/core/analysis";
import { CORE_VERSION } from "@/lib/robot-logs/core/version";

/** Parsed logs and their default analysis, saved in this browser by the log's SHA-256 so opening the same log
 * again (a library log, or the same file picked twice) skips the download, parse and analysis. Entries made by
 * other parser or analysis code (CORE_VERSION, a hash of the synced core) are ignored and replaced.
 *
 * Samples are stored as typed arrays per channel (about 16 bytes a sample instead of a JS object each), so a
 * thinned full match log is ~30 MB and saving or loading it is a fast structured clone. */

export interface Parsed {
  recording: Recording;
  analysis: Analysis;
}
interface PackedChannel {
  name: string;
  type: string;
  sourceSamples?: number;
  times: Float64Array;
  /** How `values` is stored (said explicitly rather than read off the array's class, which IndexedDB and
   * structured clone may hand back from another realm). */
  kind: "number" | "flag" | "value";
  /** Numbers as a Float64Array, flags as a Uint8Array, anything else (text, mixed) as plain values. */
  values: Float64Array | Uint8Array | Sample["value"][];
}
interface PackedRecording extends Omit<Recording, "channels"> {
  channels: PackedChannel[];
}
export interface CacheEntry {
  hash: string;
  version: string;
  savedAt: number;
  samples: number;
  recording: PackedRecording;
  analysis: Omit<Analysis, "estimatedCurrent"> & { estimatedCurrent?: PackedChannel };
}

/** Kept entries: the most recent few logs, up to about this many samples in all (~200 MB of IndexedDB). */
export const CACHE_LIMITS = { entries: 8, samples: 12_000_000 };

function packChannel(channel: Channel): PackedChannel {
  const { samples } = channel;
  const times = new Float64Array(samples.length);
  for (let i = 0; i < samples.length; i++) times[i] = samples[i].time;
  const kind = samples.length ? typeof samples[0].value : "number";
  let values: PackedChannel["values"], stored: PackedChannel["kind"];
  if (kind === "number" && samples.every((s) => typeof s.value === "number")) {
    values = Float64Array.from(samples, (s) => s.value as number);
    stored = "number";
  } else if (kind === "boolean" && samples.every((s) => typeof s.value === "boolean")) {
    values = Uint8Array.from(samples, (s) => (s.value ? 1 : 0));
    stored = "flag";
  } else {
    values = samples.map((s) => s.value);
    stored = "value";
  }
  const packed: PackedChannel = { name: channel.name, type: channel.type, times, kind: stored, values };
  if (channel.sourceSamples !== undefined) packed.sourceSamples = channel.sourceSamples;
  return packed;
}
function unpackChannel(packed: PackedChannel): Channel {
  const { times, values } = packed;
  const samples: Sample[] = new Array(times.length);
  if (packed.kind === "flag") for (let i = 0; i < times.length; i++) samples[i] = { time: times[i], value: values[i] !== 0 };
  else for (let i = 0; i < times.length; i++) samples[i] = { time: times[i], value: values[i] };
  const channel: Channel = { name: packed.name, type: packed.type, samples };
  if (packed.sourceSamples !== undefined) channel.sourceSamples = packed.sourceSamples;
  return channel;
}

export function packEntry(hash: string, { recording, analysis }: Parsed, savedAt = Date.now()): CacheEntry {
  const channels = recording.channels.map(packChannel);
  const { estimatedCurrent, ...rest } = analysis;
  return {
    hash,
    version: CORE_VERSION,
    savedAt,
    samples: channels.reduce((n, c) => n + c.times.length, 0),
    recording: { ...recording, channels },
    analysis: estimatedCurrent ? { ...rest, estimatedCurrent: packChannel(estimatedCurrent) } : rest,
  };
}
/** The saved parse, or undefined when there is none from this code. */
export function unpackEntry(entry: CacheEntry | undefined): Parsed | undefined {
  if (!entry || entry.version !== CORE_VERSION) return undefined;
  const { estimatedCurrent, ...rest } = entry.analysis;
  return {
    recording: { ...entry.recording, channels: entry.recording.channels.map(unpackChannel) },
    analysis: estimatedCurrent ? { ...rest, estimatedCurrent: unpackChannel(estimatedCurrent) } : rest,
  };
}
/** Hashes to delete so the newest entries fit CACHE_LIMITS (the newest is always kept). Stale versions go first. */
export function evictions(meta: { hash: string; version: string; savedAt: number; samples: number }[]): string[] {
  const drop: string[] = [];
  let entries = 0,
    samples = 0;
  for (const m of [...meta].sort((a, b) => b.savedAt - a.savedAt)) {
    if (m.version !== CORE_VERSION || (entries && (entries + 1 > CACHE_LIMITS.entries || samples + m.samples > CACHE_LIMITS.samples)))
      drop.push(m.hash);
    else {
      entries++;
      samples += m.samples;
    }
  }
  return drop;
}

/* ---------- IndexedDB ---------- */
const DB = "robot-logs-cache",
  ENTRIES = "entries",
  META = "meta";
function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      // Entries are large; meta (hash, version, time, size) is read alone to decide what to evict.
      request.result.createObjectStore(ENTRIES, { keyPath: "hash" });
      request.result.createObjectStore(META, { keyPath: "hash" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function done(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}
function result<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** The saved parse of the log with this SHA-256, if this browser has one from the current code. Never throws:
 * a missing or blocked IndexedDB (private windows) just means no cache. */
export async function readCached(hash: string): Promise<Parsed | undefined> {
  try {
    const db = await open();
    try {
      const entry = await result<CacheEntry | undefined>(db.transaction(ENTRIES).objectStore(ENTRIES).get(hash));
      const parsed = unpackEntry(entry);
      if (parsed) {
        // Touch it so recently opened logs are the last evicted.
        const tx = db.transaction(META, "readwrite");
        tx.objectStore(META).put({ hash, version: entry!.version, savedAt: Date.now(), samples: entry!.samples });
        await done(tx).catch(() => {});
      }
      return parsed;
    } finally {
      db.close();
    }
  } catch {
    return undefined;
  }
}
/** Saves a parse, then trims the cache to CACHE_LIMITS. Failures (quota, private windows) are ignored. */
export async function saveCached(hash: string, parsed: Parsed): Promise<void> {
  try {
    const entry = packEntry(hash, parsed);
    if (entry.samples > CACHE_LIMITS.samples) return;
    const db = await open();
    try {
      let tx = db.transaction([ENTRIES, META], "readwrite");
      tx.objectStore(ENTRIES).put(entry);
      tx.objectStore(META).put({ hash, version: entry.version, savedAt: entry.savedAt, samples: entry.samples });
      await done(tx);
      const meta = await result(db.transaction(META).objectStore(META).getAll());
      const drop = evictions(meta);
      if (!drop.length) return;
      tx = db.transaction([ENTRIES, META], "readwrite");
      for (const h of drop) {
        tx.objectStore(ENTRIES).delete(h);
        tx.objectStore(META).delete(h);
      }
      await done(tx);
    } finally {
      db.close();
    }
  } catch {
    /* No cache this time; the analysis itself is unaffected. */
  }
}
