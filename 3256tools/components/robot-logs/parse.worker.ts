import { parseWPILog } from "@/lib/robot-logs/core/wpilog";
import { analyze } from "@/lib/robot-logs/core/analysis";
import { unpackLog } from "@/lib/robot-logs/gzip";
import { readCached, saveCached } from "@/lib/robot-logs/cache";

/** Two requests: `{ id, lookup }` answers from this browser's saved analyses only (`{ id, miss: true }` when
 * there is none), so a library log that was opened before isn't downloaded again; `{ id, buffer, name }` reads a
 * file, reusing the saved analysis when the file's hash has one. */
self.onmessage = async (
  event: MessageEvent<
    | { id: number; lookup: string }
    | {
        id: number;
        buffer: ArrayBuffer;
        name: string;
        expectedHash?: string;
      }
  >,
) => {
  const { id } = event.data;
  try {
    if ("lookup" in event.data) {
      const hash = event.data.lookup;
      const cached = await readCached(hash);
      self.postMessage(cached ? { id, hash, cached: true, ...cached } : { id, miss: true });
      return;
    }
    const { name, expectedHash } = event.data;
    // Library copies are stored gzipped; the id is the hash of the WPILOG inside.
    const buffer = await unpackLog(event.data.buffer);
    const digest = await crypto.subtle.digest("SHA-256", buffer);
    const hash = [...new Uint8Array(digest)]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    if (expectedHash && hash !== expectedHash)
      throw new Error(
        "The recording checksum does not match. Download it again before trusting the analysis.",
      );
    const cached = await readCached(hash);
    if (cached) {
      // Same log, maybe under another file name: show the name it was opened with.
      self.postMessage({ id, hash, cached: true, analysis: cached.analysis, recording: { ...cached.recording, name } });
      return;
    }
    const recording = parseWPILog(buffer, name);
    const analysis = analyze(recording);
    self.postMessage({ id, hash, recording, analysis });
    await saveCached(hash, { recording, analysis });
  } catch (error) {
    self.postMessage({
      id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
