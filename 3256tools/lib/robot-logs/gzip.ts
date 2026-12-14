/**
 * Team recordings are stored gzipped (Mayhem compacts and compresses uploads; this site's viewer
 * compresses its own), older ones as plain WPILOG. Readers call `unpackLog` before hashing or
 * parsing, so both open the same way. Runs in the browser and in workers.
 */
export const MAX_UNPACKED_BYTES = 512 * 1024 * 1024;

export const isGzip = (bytes: Uint8Array) => bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;

/** The WPILOG inside `buffer`: unchanged when plain, gunzipped (at most 512 MB) when gzipped. */
export async function unpackLog(buffer: ArrayBuffer): Promise<ArrayBuffer> {
  if (!isGzip(new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength)))) return buffer;
  const reader = new Blob([buffer]).stream().pipeThrough(new DecompressionStream("gzip")).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    let step;
    try {
      step = await reader.read();
    } catch {
      throw new Error("The recording is damaged. Download it again.");
    }
    if (step.done) break;
    size += step.value.byteLength;
    if (size > MAX_UNPACKED_BYTES) {
      await reader.cancel();
      throw new Error("This recording is larger than 512 MB once unpacked.");
    }
    chunks.push(step.value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out.buffer;
}

/** Gzip a recording before it is stored. */
export async function packLog(blob: Blob): Promise<Blob> {
  return new Response(blob.stream().pipeThrough(new CompressionStream("gzip"))).blob();
}
